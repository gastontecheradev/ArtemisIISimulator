/**
 * Descent under parachutes (stage 3 of the entry plan): the parachutes' drag areas by reefing stage
 * and time, their loads against the strength of their lines, and the capsule's attitude hanging
 * from them. Pure functions of the descent state; the sequence itself (mortars, cuts, splashdown)
 * is driven by advance.ts.
 */
import { airDensity, airVelocity } from './atmosphere';
import { Ephemeris } from './bodies';
import {
  CHUTES,
  EARTH_ROTATION_IN_PLANE,
  HANG_ANGLE_DROGUE,
  HANG_ANGLE_MAIN,
  MAIN_DEPLOY_ALTITUDE,
  REEF_CUTTERS,
  R_EARTH,
  SPLASH_MAX_SPEED,
  SPLASH_MAX_SPEED_TWO_MAINS,
} from './constants';
import { cmAero } from './entry';
import { ShipState } from './integrator';
import { Vec3, add, cross, dot, length, normalize, rotateZ, scale, sub } from './math/vec3';
import { CM_AERO_AREA, G0 } from './vehicle';

export type ChuteKind = keyof typeof CHUTES;
export type ChuteStatus = 'open' | 'cut' | 'broken';

export interface Chute {
  readonly id: string;
  readonly kind: ChuteKind;
  /** MET of the mortar: the reefing cutters count from here. */
  readonly deployedAt: number;
  readonly status: ChuteStatus;
  /** MET at which it was cut or broke (null while open). */
  readonly endedAt: number | null;
}

/** The capsule's descent, from the forward bay cover mortars on. */
export interface DescentState {
  /** MET of the FBC parachute mortars. */
  readonly mortarT: number;
  /** FBC jettison, drogue deploy and drogue cut with main deploy (null until they happen). */
  readonly fbcT: number | null;
  readonly drogueT: number | null;
  readonly mainT: number | null;
  readonly chutes: readonly Chute[];
  /**
   * Afloat (after splashdown): the capsule's position relative to Earth's center, rotated back to
   * MET 0 (km). It then turns with the Earth, as the rocket on the pad.
   */
  readonly fixed: Vec3 | null;
  /**
   * When the uprighting bags start to inflate (MET): set at splashdown to BAGS_START later, or earlier
   * by the Riser Cut / Upright Deploy switch afloat. null before splashdown.
   */
  readonly bagsAt: number | null;
}

/** Start of each reefing stage, in seconds from the mortar. */
const STAGE_START = [0, REEF_CUTTERS[0], REEF_CUTTERS[1]] as const;

/** Drag area behind the capsule (m²) of one parachute at instant t: reefing stages joined by fill ramps. */
export function chuteArea(c: Chute, t: number): number {
  if (c.status !== 'open' || t < c.deployedAt) return 0;
  const spec = CHUTES[c.kind];
  const tau = t - c.deployedAt;
  let k = 0;
  while (k < 2 && tau >= STAGE_START[k + 1]) k++;
  const from = k === 0 ? 0 : spec.stages[k - 1];
  const f = Math.min(1, (tau - STAGE_START[k]) / spec.ramps[k]);
  return from + (spec.stages[k] - from) * f;
}

/** Instants (MET) where a parachute's drag area changes slope: the segments are split there. */
export function chuteBreaks(c: Chute): number[] {
  if (c.status !== 'open') return [];
  const spec = CHUTES[c.kind];
  const out: number[] = [];
  for (let k = 0; k < 3; k++) {
    if (k > 0) out.push(c.deployedAt + STAGE_START[k]);
    out.push(c.deployedAt + STAGE_START[k] + spec.ramps[k]);
  }
  return out;
}

/** Total drag area of the open parachutes (m²). */
export const totalChuteArea = (chutes: readonly Chute[], t: number): number =>
  chutes.reduce((acc, c) => acc + chuteArea(c, t), 0);

/** Load on a parachute (N) at dynamic pressure q (Pa): its drag. */
export const chuteLoad = (c: Chute, t: number, q: number): number => q * chuteArea(c, t);

/** Whether a load (N) breaks a parachute of that kind: more than all its lines hold ([CPF]). */
export const breaksChute = (kind: ChuteKind, load: number): boolean => load > CHUTES[kind].strength;

/** New parachutes of a kind, deployed at t (ids DROGUE-1, MAIN-1, …). */
export const deployChutes = (kind: ChuteKind, t: number): Chute[] =>
  Array.from({ length: CHUTES[kind].count }, (_, i) => ({ id: `${kind}-${i + 1}`, kind, deployedAt: t, status: 'open', endedAt: null }));

/** Mass (kg) of the parachutes of a list. */
export const chutesMass = (chutes: readonly Chute[]): number => chutes.reduce((acc, c) => acc + CHUTES[c.kind].mass, 0);

/**
 * Fastest splashdown that still counts as one (D11): 20 mph ([CPF]) under the full set of mains, and
 * the CPAS requirement of 33 ft/s ([ROD11]) when exactly two mains are open.
 */
export function splashLimit(chutes: readonly Chute[]): number {
  const mains = chutes.filter((c) => c.kind === 'MAIN' && c.status === 'open').length;
  return mains === CHUTES.MAIN.count - 1 ? SPLASH_MAX_SPEED_TWO_MAINS : SPLASH_MAX_SPEED;
}

/** Kind of the parachutes the capsule hangs from (mains over drogues), or null. */
export function hangingFrom(chutes: readonly Chute[]): ChuteKind | null {
  if (chutes.some((c) => c.kind === 'MAIN' && c.status === 'open')) return 'MAIN';
  if (chutes.some((c) => c.kind === 'DROGUE' && c.status === 'open')) return 'DROGUE';
  return null;
}

export const hangAngle = (kind: ChuteKind): number => (kind === 'MAIN' ? HANG_ANGLE_MAIN : HANG_ANGLE_DROGUE);

/**
 * Capsule axes hanging from its parachutes: the risers pull against the air-relative velocity, and
 * the axis (+X, toward the parachutes at the top) is tilted `angle` from them toward `heading` (a
 * horizontal direction), so the low edge of the heat shield leads along it. +Y completes a frame
 * with +X and the local up. `heading` falls back to `prev` (horizontal part of the current axis) or
 * to any horizontal direction.
 */
export function hangAxes(up: Vec3, vAir: Vec3, angle: number, heading: Vec3 | null, prev: Vec3): { x: Vec3; y: Vec3 } {
  const speed = length(vAir);
  const riser = speed > 1e-9 ? scale(vAir, -1 / speed) : up;
  const horizontal = (v: Vec3): Vec3 | null => {
    const h = sub(v, scale(up, dot(v, up)));
    return length(h) > 1e-6 ? normalize(h) : null;
  };
  const any = horizontal({ x: 1, y: 0, z: 0 }) ?? horizontal({ x: 0, y: 1, z: 0 }) ?? { x: 0, y: 0, z: 1 };
  const h = (heading && horizontal(heading)) ?? horizontal(prev) ?? any;
  // Tilt toward the heading, in the plane of the riser and the heading.
  const across = sub(h, scale(riser, dot(h, riser)));
  const t = length(across) > 1e-6 ? normalize(across) : any;
  const x = normalize(add(scale(riser, Math.cos(angle)), scale(t, Math.sin(angle))));
  let y = cross(up, t);
  if (length(y) < 1e-6) y = cross(x, any);
  y = normalize(sub(y, scale(x, dot(y, x))));
  return { x, y };
}

/** Earth-fixed point on the water under a position relative to Earth's center at t (rotated back to MET 0, km). */
export const earthFixedPoint = (rRel: Vec3, t: number): Vec3 =>
  scale(normalize(rotateZ(rRel, -EARTH_ROTATION_IN_PLANE * t)), R_EARTH);

/** Afloat: the capsule at its Earth-fixed point, moving with the Earth's surface (as the rocket on the pad). */
export function afloatState(fixed: Vec3, t: number, eph: Ephemeris): ShipState {
  const earth = eph.earth(t);
  const r = add(earth.r, rotateZ(fixed, EARTH_ROTATION_IN_PLANE * t));
  return { r, v: airVelocity(r, earth) };
}

export interface FallInput {
  /** MET and altitude (km) where the fall starts. */
  readonly t: number;
  readonly altitude: number;
  /** Downward and eastward air-relative speeds (km/s). */
  readonly vDown: number;
  readonly vEast: number;
  readonly mass: number;
  /** Parachutes (open or still to come: a deploy in the future adds no area until then). */
  readonly chutes: readonly Chute[];
  /** The automatic main deploy at MAIN_DEPLOY_ALTITUDE is still to come (it cuts the drogues). */
  readonly mainsPending: boolean;
}

export interface FallPrediction {
  /** MET of the main deploy (null if it does not happen in the fall). */
  readonly mainsT: number | null;
  /** MET and speed (km/s) at the surface. */
  readonly surfaceT: number;
  readonly speed: number;
  /** Ground distance flown to the east (km). */
  readonly drift: number;
}

/** Integration step of the fall prediction (s). */
const FALL_STEP = 0.05;
/** Longest fall predicted (s). */
const FALL_MAX = 1800;

/**
 * Fall of the capsule under parachutes to the surface, for the panel (the next steps of the descent,
 * the splashdown time, speed and point): a point mass on a flat Earth in still air, with gravity and
 * drag along the velocity, of the parachutes (their reefing stages and fill ramps) plus the capsule's
 * subsonic drag. The physics itself is the integrator's; this is its forecast. `onSample` gets the MET,
 * the altitude (km) and the eastward distance flown (km) about every second.
 */
export function predictFall(input: FallInput, onSample?: (t: number, altitude: number, east: number) => void): FallPrediction {
  let chutes = input.chutes.filter((c) => c.status === 'open');
  let mass = input.mass;
  let pending = input.mainsPending;
  let mainsT: number | null = null;
  let t = input.t;
  let h = input.altitude * 1000; // m
  let x = 0; // m east
  let vh = -input.vDown * 1000; // m/s, up positive
  let vx = input.vEast * 1000;
  const capsule = cmAero(0, 0.05).cd * CM_AERO_AREA;
  const accel = (tt: number, hh: number, ax: number, av: number): [number, number] => {
    const k = (0.5 * airDensity(Math.max(0, hh) / 1000) * (totalChuteArea(chutes, tt) + capsule)) / mass;
    const v = Math.hypot(ax, av);
    return [-k * v * ax, -G0 - k * v * av];
  };
  let nextSample = t;
  while (h > 0 && t - input.t < FALL_MAX) {
    if (pending && h <= MAIN_DEPLOY_ALTITUDE * 1000) {
      pending = false;
      mainsT = t;
      const drogues = chutes.filter((c) => c.kind === 'DROGUE');
      mass -= chutesMass(drogues);
      chutes = [...chutes.filter((c) => c.kind !== 'DROGUE'), ...deployChutes('MAIN', t)];
    }
    if (onSample && t >= nextSample) {
      onSample(t, h / 1000, x / 1000);
      nextSample = t + 1;
    }
    // Midpoint step.
    const [a1x, a1v] = accel(t, h, vx, vh);
    const mx = vx + 0.5 * FALL_STEP * a1x;
    const mv = vh + 0.5 * FALL_STEP * a1v;
    const [a2x, a2v] = accel(t + 0.5 * FALL_STEP, h + 0.5 * FALL_STEP * vh, mx, mv);
    const hNext = h + FALL_STEP * mv;
    const xNext = x + FALL_STEP * mx;
    const vxNext = vx + FALL_STEP * a2x;
    const vhNext = vh + FALL_STEP * a2v;
    if (hNext <= 0) {
      const u = h / Math.max(1e-9, h - hNext);
      t += u * FALL_STEP;
      x += u * (xNext - x);
      vx += u * (vxNext - vx);
      vh += u * (vhNext - vh);
      h = 0;
      break;
    }
    t += FALL_STEP;
    h = hNext;
    x = xNext;
    vx = vxNext;
    vh = vhNext;
  }
  onSample?.(t, h / 1000, x / 1000);
  return { mainsT, surfaceT: t, speed: Math.hypot(vx, vh) / 1000, drift: x / 1000 };
}
