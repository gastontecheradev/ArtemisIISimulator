import { airDensity, machNumber } from './atmosphere';
import { EARTH_ROTATION_IN_PLANE, R_EARTH } from './constants';
import { Vec3, cross, dot, length, normalize, scale, sub } from './math/vec3';
import { CM_AERO_AREA, CM_CD_BY_MACH, CM_LD_BY_FMV, CM_TRIM_ALPHA_BY_FMV, G0 } from './vehicle';

/**
 * Crew module entry physics after E13: aerodynamics at trim, lift with bank angle, stagnation
 * heating and the sensed load, plus the NASA‑STD‑3001 acceleration curves. Pure functions;
 * the data (with their sources) live in vehicle.ts and constants.ts.
 */

const DEG = Math.PI / 180;

/** Piecewise-linear interpolation, clamped at both ends. */
export function interpolate(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i];
    if (x <= x1) {
      const [x0, y0] = table[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}

/** [AERO‑H] FMV limits: Mach below 8.8 kft/s, speed in kft/s above 9.8 kft/s, a linear blend between. */
const FMV_MACH_BELOW = 8.8 * 0.3048; // km/s
const FMV_SPEED_ABOVE = 9.8 * 0.3048; // km/s

/** The aerodynamic database's independent variable (FMV): Mach when slow, speed in kft/s when fast. */
export function fmv(mach: number, airSpeed: number): number {
  const kfts = airSpeed / 0.3048;
  if (airSpeed <= FMV_MACH_BELOW) return mach;
  if (airSpeed >= FMV_SPEED_ABOVE) return kfts;
  const w = (airSpeed - FMV_MACH_BELOW) / (FMV_SPEED_ABOVE - FMV_MACH_BELOW);
  return (1 - w) * mach + w * kfts;
}

export interface CmAero {
  readonly mach: number;
  readonly fmv: number;
  /** Drag coefficient at trim (on 19.87 m²). */
  readonly cd: number;
  /** Lift-to-drag ratio at trim. */
  readonly ld: number;
  /** Trim angle of attack (radians; π = heat shield square to the flow). */
  readonly alpha: number;
}

/** Crew module aerodynamics at trim for an altitude (km) and a speed relative to the air (km/s). */
export function cmAero(altitude: number, airSpeed: number): CmAero {
  const mach = machNumber(altitude, airSpeed);
  const f = fmv(mach, airSpeed);
  return {
    mach,
    fmv: f,
    cd: interpolate(CM_CD_BY_MACH, mach),
    ld: interpolate(CM_LD_BY_FMV, f),
    alpha: interpolate(CM_TRIM_ALPHA_BY_FMV, f) * DEG,
  };
}

/** Sutton–Graves constant in SI units (Sutton & Graves, NASA TR R‑376, 1971). */
export const SUTTON_GRAVES_K = 1.7415e-4;
/** Heat shield nose radius (m). ASSUMPTION, the same as thermal.ts. */
export const CM_NOSE_RADIUS = 6.0;

/** Stagnation-point convective heat flux (W/m²) for a density (kg/m³), a speed (m/s) and a nose radius (m). */
export const suttonGraves = (rho: number, speed: number, noseRadius: number): number =>
  SUTTON_GRAVES_K * Math.sqrt(rho / noseRadius) * speed * speed * speed;

/** Heat flux at the capsule's stagnation point (W/cm²) for an altitude (km) and an air-relative speed (km/s). */
export const cmHeatFlux = (altitude: number, airSpeed: number): number =>
  suttonGraves(airDensity(altitude), airSpeed * 1000, CM_NOSE_RADIUS) / 1e4;

/**
 * Air-relative velocity of a position relative to Earth's center, in a frame that moves with
 * Earth's center but does not rotate (the same rotating atmosphere as `airVelocity`).
 */
export const airRelative = (rRel: Vec3, vRel: Vec3): Vec3 => ({
  x: vRel.x + EARTH_ROTATION_IN_PLANE * rRel.y,
  y: vRel.y - EARTH_ROTATION_IN_PLANE * rRel.x,
  z: vRel.z,
});

export interface LiftFrame {
  /** Unit air-relative velocity. */
  readonly v: Vec3;
  /** Lift-up direction: the local vertical's component perpendicular to the velocity. */
  readonly up: Vec3;
  /** v × up: lift to that side for a positive bank. */
  readonly side: Vec3;
}

/** Frame of the lift: the bank angle rotates the lift from `up` toward `side`, about the velocity. */
export function liftFrame(rRel: Vec3, vAir: Vec3): LiftFrame {
  const v = normalize(vAir);
  const rh = normalize(rRel);
  let up = sub(rh, scale(v, dot(rh, v)));
  if (length(up) < 1e-9) up = cross(v, { x: 0, y: 0, z: 1 });
  up = normalize(up);
  return { v, up, side: cross(v, up) };
}

/** Lift direction for a bank angle σ (radians): cos σ · up + sin σ · side. */
export const liftDirection = (f: LiftFrame, bank: number): Vec3 => ({
  x: Math.cos(bank) * f.up.x + Math.sin(bank) * f.side.x,
  y: Math.cos(bank) * f.up.y + Math.sin(bank) * f.side.y,
  z: Math.cos(bank) * f.up.z + Math.sin(bank) * f.side.z,
});

export interface EntryForces {
  readonly aero: CmAero;
  /** Dynamic pressure (Pa). */
  readonly q: number;
  /** Drag and lift accelerations (m/s²). */
  readonly drag: number;
  readonly lift: number;
  /** Sensed load along the capsule's axis (g): the X axis of NASA‑STD‑3001. */
  readonly gx: number;
  /** Stagnation heat flux (W/cm²). */
  readonly heatFlux: number;
}

/** Aerodynamic loads on the capsule at trim for a state relative to Earth and a mass (kg). */
export function entryForces(rRel: Vec3, vAir: Vec3, mass: number): EntryForces {
  const altitude = length(rRel) - R_EARTH;
  const speed = length(vAir);
  const rho = airDensity(altitude);
  const aero = cmAero(Math.max(0, altitude), speed);
  const vMs = speed * 1000;
  const q = 0.5 * rho * vMs * vMs;
  const drag = (q * aero.cd * CM_AERO_AREA) / mass;
  const lift = aero.ld * drag;
  return { aero, q, drag, lift, gx: sensedAxialG(drag, aero), heatFlux: suttonGraves(rho, vMs, CM_NOSE_RADIUS) / 1e4 };
}

/**
 * Load along the capsule's axis (g). The resultant aerodynamic force is atan(L/D) away from the
 * flow and the axis is π − α away, on the same side: the axis sees the resultant times the cosine
 * of the difference.
 */
export function sensedAxialG(drag: number, aero: CmAero): number {
  const total = drag * Math.sqrt(1 + aero.ld * aero.ld);
  return (total * Math.cos(Math.PI - aero.alpha - Math.atan(aero.ld))) / G0;
}

/**
 * Capsule axis (+X, the nose: the heat shield faces the opposite way) at trim: π − α away from
 * the backward flow, tilted toward the lift.
 */
export function trimAxis(f: LiftFrame, bank: number, alpha: number): Vec3 {
  const theta = Math.PI - alpha;
  const l = liftDirection(f, bank);
  return normalize({
    x: -Math.cos(theta) * f.v.x + Math.sin(theta) * l.x,
    y: -Math.cos(theta) * f.v.y + Math.sin(theta) * l.y,
    z: -Math.cos(theta) * f.v.z + Math.sin(theta) * l.z,
  });
}

// ---------- NASA‑STD‑3001 sustained acceleration ----------

type Curve = readonly (readonly [number, number])[];

/**
 * How long (s) a load level (g) may be sustained according to a curve of [duration, g] points,
 * interpolated in the logarithm of the duration. Below the curve's lowest level there is no limit.
 */
export function allowedDuration(curve: Curve, g: number): number {
  const last = curve[curve.length - 1];
  if (g <= last[1]) return Infinity;
  if (g >= curve[0][1]) return curve[0][0];
  for (let i = 1; i < curve.length; i++) {
    const [d1, g1] = curve[i];
    const [d0, g0] = curve[i - 1];
    if (g >= g1) {
      const u = (g - g0) / (g1 - g0);
      return Math.exp(Math.log(d0) + u * (Math.log(d1) - Math.log(d0)));
    }
  }
  return Infinity;
}

/**
 * Whether a load history sampled every `dt` seconds exceeds the curve: for each level, the
 * longest uninterrupted time at or above it against the time the curve allows.
 */
export function exceedsCurve(samples: readonly number[], dt: number, curve: Curve): boolean {
  let peak = 0;
  for (const g of samples) peak = Math.max(peak, g);
  const floor = curve[curve.length - 1][1];
  for (let level = floor + 0.05; level <= peak; level += 0.05) {
    const allowed = allowedDuration(curve, level);
    let run = 0;
    for (const g of samples) {
      run = g >= level ? run + 1 : 0;
      if (run * dt > allowed) return true;
    }
  }
  return false;
}
