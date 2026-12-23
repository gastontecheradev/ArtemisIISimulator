import * as THREE from 'three';
import { airDensity, airVelocity } from '../sim/atmosphere';
import { BodyState } from '../sim/bodies';
import { R_EARTH } from '../sim/constants';
import { cmHeatFlux, suttonGraves } from '../sim/entry';
import { Vec3, add, cross, dot, length, normalize, rotateZ, scale, sub } from '../sim/math/vec3';
import { SimState, ephemerisOf } from '../sim/state';
import { SPLIT_FRAGMENT, SPLIT_PARS_FRAGMENT, SPLIT_PARS_VERTEX, SPLIT_VERTEX, SplitMode, setSplit, splitUniforms } from './depthSplit';
import { hash3 } from './pad';
import { CM_OUTLINE } from './vehicle';
import { KM_TO_SCENE } from './worldToScene';

/*
 * The entry's plasma in 3D (stage 5 of the entry plan, D10): the glowing shock layer that wraps the
 * heat shield, its shoulder and the back shell, the wake of plasma in strands behind the capsule,
 * sparks and debris off the shoulder, the char the heat leaves on the capsule (render/vehicle.ts,
 * `setHeat`) and the service module, which enters steeper and burns up.
 *
 * Everything is a pure function of the state: the stagnation heat flux (from the altitude and the
 * speed relative to the air, `cmHeatFlux` in sim/entry.ts), the heat absorbed (`entry.heat`), the
 * velocity relative to the air (the wake goes where the air carries it) and the attitude. The
 * sparks and the debris live in fixed time slots, each with its own seed (like the launch cloud,
 * padCloud.ts), so what is drawn at a MET does not depend on how the frames cut the time. Nothing
 * here touches the physics: no heating, no plasma.
 *
 * Colors: the four of the palette sampled on the illustration on the cover of NASA's EFT‑1 press kit
 * (docs/reference/entry/plasma.jpg; NASA published no photo of the plasma from outside), with a
 * ~3,000 K black body under exposure as the control (docs/plan-entrada-amerizaje.md, §2). Between
 * them the plasma goes from the rim (cool) to the glow and the core (hot); the drawing only dims
 * them (a mix with black: the alpha) and sums the layers, as light does, hiding part of what is
 * behind (GLOW_OCCLUSION) so the pale colors do not wash out over the day-side Earth.
 * Shapes, sizes, rates and lives are drawing choices, listed below, most of them from the illustration.
 */

const M_TO_SCENE = KM_TO_SCENE / 1000;
const DIAMETER = 2 * CM_OUTLINE.radius;

// ---------- Intensity, char and color ----------

/** Below this stagnation heat flux (W/cm²) nothing glows (at EI it is ~1.2). Drawing choice. */
export const PLASMA_FLUX_MIN = 2;
/** Heat flux (W/cm²) of full intensity: about the nominal peak (101 W/cm² at EI + 90 s, session 61). Drawing choice. */
export const PLASMA_FLUX_FULL = 100;
/** A steeper entry heats more than the nominal: brighter, up to this. */
export const PLASMA_INTENSITY_MAX = 1.5;
/** Heat absorbed (J/cm²) at which the char is full: about the nominal at the stagnation point (16.8 kJ/cm², session 61). */
export const CHAR_FULL_HEAT = 16800;
/** Visible length of the wake at full heating, in capsule diameters (the illustration shows ~5). */
export const TRAIL_DIAMETERS = 5;
/** Speed relative to the air (km/s) of the full wake: about the nominal at EI (10.58 km/s). */
const TRAIL_SPEED = 10.6;

/** Intensity of the plasma (0 to PLASMA_INTENSITY_MAX) for a stagnation heat flux (W/cm²). */
export const plasmaIntensity = (flux: number): number =>
  Math.min(PLASMA_INTENSITY_MAX, Math.max(0, (flux - PLASMA_FLUX_MIN) / (PLASMA_FLUX_FULL - PLASMA_FLUX_MIN)));

/** Char of the heat shield and the back shell (0–1) for the heat absorbed (J/cm²): fast at first, as an ablator darkens. */
export const charOf = (heat: number): number => Math.pow(Math.min(1, Math.max(0, heat / CHAR_FULL_HEAT)), 0.6);

export type Rgb = readonly [number, number, number];

export interface PlasmaRamp {
  readonly core: Rgb;
  readonly glow: Rgb;
  readonly rim: Rgb;
}

/** sRGB 0–1 components of a #rrggbb color. */
export function hexRgb(hex: string): Rgb {
  const n = parseInt(hex.trim().replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Where the glow sits on the ramp: rim at heat 0, glow here, core at 1. */
const RAMP_GLOW_AT = 0.5;
const lerpRgb = (a: Rgb, b: Rgb, f: number): Rgb => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

/**
 * Color (sRGB 0–1) of the plasma at a "heat" h: the intensity times how hot that place of the
 * plasma is (1 by the shield and its shoulder, less outwards and downstream). The rim at 0, the glow
 * at RAMP_GLOW_AT and the core from 1 up: the hotter, the more of the plasma is core.
 */
export function plasmaColor(h: number, ramp: PlasmaRamp): Rgb {
  const x = Math.min(1, Math.max(0, h));
  return x < RAMP_GLOW_AT ? lerpRgb(ramp.rim, ramp.glow, x / RAMP_GLOW_AT) : lerpRgb(ramp.glow, ramp.core, (x - RAMP_GLOW_AT) / (1 - RAMP_GLOW_AT));
}

/** How bright (the alpha of the glow, 0–1) the plasma is at a heat h: zero without heat. Drawing choice. */
const BRIGHT_GAIN = 1;
const BRIGHT_POW = 0.8;
export const plasmaBrightness = (h: number): number => Math.pow(Math.min(1, Math.max(0, h * BRIGHT_GAIN)), BRIGHT_POW);

/**
 * How much the glow hides what is behind it, as a fraction of its own alpha. Purely additive, the
 * pale palette colors summed over the day-side Earth wash out to a bluish white (first capture); with
 * part of the background hidden the plasma keeps its yellow, as in the reference illustration, where
 * it is far brighter than the Earth behind it. Drawing choice.
 */
const GLOW_OCCLUSION = 0.6;
/** Blending for the glow: premultiplied color added, the background dimmed by alpha × GLOW_OCCLUSION. */
const GLOW_BLEND = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;
/** The glow's fragment output for that blending. */
const GLOW_OUT_GLSL = /* glsl */ `
vec4 glowOut(vec3 c, float a) {
  return vec4(c * a, a * ${GLOW_OCCLUSION.toFixed(3)});
}
`;

/** The same ramp and brightness in GLSL (colors as sRGB uniforms: the output is sRGB, so no conversion). */
const RAMP_GLSL = /* glsl */ `${GLOW_OUT_GLSL}
uniform vec3 uRim;
uniform vec3 uGlow;
uniform vec3 uCore;
vec3 plasmaRamp(float h) {
  float x = clamp(h, 0.0, 1.0);
  return x < ${RAMP_GLOW_AT.toFixed(3)} ? mix(uRim, uGlow, x / ${RAMP_GLOW_AT.toFixed(3)}) : mix(uGlow, uCore, (x - ${RAMP_GLOW_AT.toFixed(3)}) / ${(1 - RAMP_GLOW_AT).toFixed(3)});
}
float plasmaBright(float h) {
  return pow(clamp(h * ${BRIGHT_GAIN.toFixed(3)}, 0.0, 1.0), ${BRIGHT_POW.toFixed(3)});
}
`;

// ---------- What is drawn (pure) ----------

/** What the plasma needs from the state. */
export interface PlasmaInput {
  /** MET (s): the sparks' slots and the strands' shimmer. */
  readonly t: number;
  /** Altitude (km). */
  readonly altitude: number;
  /** Velocity relative to the air (km/s, inertial axes). */
  readonly vAir: Vec3;
  /** The capsule's +X axis (its nose: the heat shield faces −X). */
  readonly axis: Vec3;
  /** Heat absorbed at the stagnation point (J/cm²). */
  readonly heat: number;
}

/** The plasma's input for a state: only with the capsule alone (after E13); `axis` defaults to the attitude. */
export function plasmaInput(s: SimState, axis: Vec3 = s.attitude.dir): PlasmaInput | null {
  if (!s.vehicle.cmSeparated) return null;
  const earth = ephemerisOf(s).earth(s.t);
  return {
    t: s.t,
    altitude: length(sub(s.ship.r, earth.r)) - R_EARTH,
    vAir: sub(s.ship.v, airVelocity(s.ship.r, earth)),
    axis,
    heat: s.entry?.heat ?? 0,
  };
}

/** A strand of the wake: a polyline of points (m from the capsule's center, inertial axes). */
export interface Strand {
  readonly points: readonly Vec3[];
  /** Full width (m), alpha (0–1) and heat (for the color) at each point. */
  readonly width: readonly number[];
  readonly alpha: readonly number[];
  readonly heat: readonly number[];
}

/** A streak: from its head `a` to its tail `b` (m, from its owner's center; a = b is a round blob). */
export interface Streak {
  readonly a: Vec3;
  readonly b: Vec3;
  /** Half width (m). */
  readonly width: number;
  readonly alpha: number;
  /** Heat on the ramp (color), or -1 for the sparks' own color. */
  readonly heat: number;
}

export interface PlasmaLook {
  readonly intensity: number;
  /** Stagnation heat flux (W/cm²). */
  readonly flux: number;
  readonly char: number;
  /** Speed relative to the air (km/s). */
  readonly airSpeed: number;
  readonly axis: Vec3;
  /** Where the air carries the plasma: against the velocity relative to the air. */
  readonly downstream: Vec3;
  /** Visible length of the wake (m). */
  readonly trailLength: number;
  readonly strands: readonly Strand[];
  readonly sparks: readonly Streak[];
  readonly debris: readonly Streak[];
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const c = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return c * c * (3 - 2 * c);
};

/** Two unit vectors across the capsule's axis (deterministic: from the axis only). */
function across(axis: Vec3): { e1: Vec3; e2: Vec3 } {
  let e1 = cross(axis, { x: 0, y: 0, z: 1 });
  if (length(e1) < 1e-6) e1 = cross(axis, { x: 1, y: 0, z: 0 });
  e1 = normalize(e1);
  return { e1, e2: cross(axis, e1) };
}

/** The part of `d` across `down`, unit (or `fallback` if `d` runs along it). */
function perpendicular(d: Vec3, down: Vec3, fallback: Vec3): Vec3 {
  const p = sub(d, scale(down, dot(d, down)));
  return length(p) > 1e-9 ? normalize(p) : fallback;
}

/** Stations along the axis (m from the shield's apex) as positions from the capsule's center. */
const station = (axis: Vec3, x: number): Vec3 => scale(axis, x - CM_OUTLINE.center);

/** Strands of the wake off the shoulder, plus a broad band behind the capsule. Drawing choices. */
const STRAND_COUNT = 10;
const STRAND_POINTS = 14;
const STRAND_SEED = 5;
const STRAND_ALPHA = 0.6;

function wakeStrands(I: number, L: number, axis: Vec3, down: Vec3, t: number): Strand[] {
  const R = CM_OUTLINE.radius;
  const { e1, e2 } = across(axis);
  const shoulder = station(axis, CM_OUTLINE.shoulderX);
  const out: Strand[] = [];
  for (let i = 0; i < STRAND_COUNT; i++) {
    const phi = (2 * Math.PI * (i + 0.6 * hash3(i, 1, STRAND_SEED))) / STRAND_COUNT;
    const ring = add(scale(e1, Math.cos(phi)), scale(e2, Math.sin(phi)));
    const radial = perpendicular(ring, down, e1);
    const side = cross(down, radial);
    const start = add(shoulder, scale(ring, R * 1.04));
    const len = L * (0.65 + 0.35 * hash3(i, 2, STRAND_SEED));
    const heat0 = I * (0.5 + 0.15 * hash3(i, 3, STRAND_SEED));
    const phase = 2 * Math.PI * hash3(i, 4, STRAND_SEED);
    const points: Vec3[] = [];
    const width: number[] = [];
    const alpha: number[] = [];
    const heat: number[] = [];
    for (let j = 0; j < STRAND_POINTS; j++) {
      const s = Math.pow(j / (STRAND_POINTS - 1), 1.3);
      // It spreads out as it goes (as the illustration shows the wake opening) and shimmers.
      const wobble = R * 0.12 * s * Math.sin(7 * s + phase + 1.9 * t);
      points.push(add(add(add(start, scale(down, s * len)), scale(radial, R * 0.9 * Math.pow(s, 1.2))), scale(side, wobble)));
      width.push(R * (0.22 + 0.6 * s));
      const h = heat0 * Math.pow(1 - s, 0.8);
      heat.push(h);
      alpha.push(STRAND_ALPHA * plasmaBrightness(h) * Math.pow(1 - s, 1.2) * smoothstep(0, 0.05, s));
    }
    out.push({ points, width, alpha, heat });
  }
  // The broad band right behind the capsule, along the flow from the top of the back shell.
  const top = station(axis, CM_OUTLINE.top);
  const points: Vec3[] = [];
  const width: number[] = [];
  const alpha: number[] = [];
  const heat: number[] = [];
  for (let j = 0; j < STRAND_POINTS; j++) {
    const s = j / (STRAND_POINTS - 1);
    points.push(add(top, scale(down, s * L * 0.85)));
    width.push(R * (0.9 + 1.6 * s));
    const h = I * 0.42 * (1 - s);
    heat.push(h);
    alpha.push(0.55 * STRAND_ALPHA * plasmaBrightness(h) * Math.pow(1 - s, 1.5) * smoothstep(0, 0.08, s));
  }
  out.push({ points, width, alpha, heat });
  return out;
}

/**
 * Particles in fixed time slots: slot k is born at k / rate with its own seed. One shows if its
 * seed is under the share of the rate the heating gives now (a pure function of the state).
 */
interface Slots {
  readonly rate: number;
  readonly life: readonly [number, number];
  readonly seed: number;
}

function eachSlot(t: number, share: number, slots: Slots, f: (k: number, age: number, life: number) => void): void {
  if (share <= 0) return;
  const first = Math.floor((t - slots.life[1]) * slots.rate);
  const last = Math.floor(t * slots.rate);
  for (let k = first; k <= last; k++) {
    const age = t - k / slots.rate;
    if (age < 0) continue;
    const life = slots.life[0] + (slots.life[1] - slots.life[0]) * hash3(k, 1, slots.seed);
    if (age > life || hash3(k, 2, slots.seed) >= share) continue;
    f(k, age, life);
  }
}

/**
 * Sparks off the shoulder, carried downstream: streaks ~1/4 of the diameter, as in the illustration.
 * Rate, lives, how fast the air takes them and how much they spread are drawing choices.
 */
const SPARKS: Slots = { rate: 90, life: [0.35, 0.8], seed: 11 };
const SPARK_ACCEL = 70; // m/s², downstream relative to the capsule
const SPARK_RADIAL = 4; // m/s outwards, at most
const SPARK_LENGTH = DIAMETER / 4;
const SPARK_HALF_WIDTH = 0.06;

/**
 * Debris ([CPAS26]: pieces of thermal protection, charred shield, insulation): a few bigger, darker
 * pieces with an incandescent edge that cools, slower to fall behind than the sparks. Drawing choices.
 */
const DEBRIS: Slots = { rate: 3, life: [1.4, 2.8], seed: 23 };
const DEBRIS_ACCEL = 22; // m/s²
const DEBRIS_SIZE: readonly [number, number] = [0.05, 0.15]; // half width (m)

function shoulderParticles(t: number, I: number, axis: Vec3, down: Vec3): { sparks: Streak[]; debris: Streak[] } {
  const R = CM_OUTLINE.radius;
  const { e1, e2 } = across(axis);
  const shoulder = station(axis, CM_OUTLINE.shoulderX);
  const share = Math.min(1, I);
  const bright = plasmaBrightness(I);
  const sparks: Streak[] = [];
  eachSlot(t, share, SPARKS, (k, age, life) => {
    const phi = 2 * Math.PI * hash3(k, 3, SPARKS.seed);
    const ring = add(scale(e1, Math.cos(phi)), scale(e2, Math.sin(phi)));
    const radial = perpendicular(ring, down, e1);
    const accel = SPARK_ACCEL * (0.6 + 0.8 * hash3(k, 4, SPARKS.seed));
    const vr = SPARK_RADIAL * hash3(k, 5, SPARKS.seed);
    const start = add(shoulder, scale(ring, R * 1.02));
    const head = add(add(start, scale(down, 0.5 * accel * age * age)), scale(radial, vr * age));
    const dir = normalize(add(scale(down, accel * age), scale(radial, vr)));
    const u = age / life;
    const tail = sub(head, scale(dir, SPARK_LENGTH * Math.min(1, age / 0.1)));
    sparks.push({ a: head, b: tail, width: SPARK_HALF_WIDTH, alpha: bright * smoothstep(0, 0.1, u) * Math.pow(1 - u, 1.5), heat: -1 });
  });
  const debris: Streak[] = [];
  eachSlot(t, share, DEBRIS, (k, age, life) => {
    const phi = 2 * Math.PI * hash3(k, 3, DEBRIS.seed);
    const ring = add(scale(e1, Math.cos(phi)), scale(e2, Math.sin(phi)));
    const radial = perpendicular(ring, down, e1);
    const accel = DEBRIS_ACCEL * (0.6 + 0.8 * hash3(k, 4, DEBRIS.seed));
    const head = add(add(add(shoulder, scale(ring, R)), scale(down, 0.5 * accel * age * age)), scale(radial, 1.5 * age));
    const size = DEBRIS_SIZE[0] + (DEBRIS_SIZE[1] - DEBRIS_SIZE[0]) * hash3(k, 5, DEBRIS.seed);
    debris.push({ a: head, b: head, width: size, alpha: share * Math.pow(1 - age / life, 1.2), heat: -1 });
  });
  return { sparks, debris };
}

const EMPTY: readonly never[] = [];

/** What the plasma looks like for an input: pure and deterministic. */
export function plasmaLook(input: PlasmaInput): PlasmaLook {
  const airSpeed = length(input.vAir);
  const flux = airSpeed > 1e-6 ? cmHeatFlux(Math.max(0, input.altitude), airSpeed) : 0;
  const intensity = plasmaIntensity(flux);
  const char = charOf(input.heat);
  const axis = normalize(input.axis);
  const downstream = airSpeed > 1e-6 ? scale(input.vAir, -1 / airSpeed) : axis;
  if (intensity <= 0) return { intensity: 0, flux, char, airSpeed, axis, downstream, trailLength: 0, strands: EMPTY, sparks: EMPTY, debris: EMPTY };
  // The wake grows with the heating and with the speed (a drawing choice).
  const trailLength = TRAIL_DIAMETERS * DIAMETER * Math.sqrt(Math.min(1, intensity)) * Math.sqrt(Math.min(1, airSpeed / TRAIL_SPEED));
  const { sparks, debris } = shoulderParticles(input.t, intensity, axis, downstream);
  return { intensity, flux, char, airSpeed, axis, downstream, trailLength, strands: wakeStrands(intensity, trailLength, axis, downstream, input.t), sparks, debris };
}

// ---------- The service module (optional, D10) ----------

/** Nose radius (m) for the service module's heating: its radius, 2 m (4 m across, render/vehicle.ts). ASSUMPTION. */
export const SM_NOSE_RADIUS = 2;
/**
 * Altitude (km) where the service module breaks up: the figure usually given for the main breakup of
 * a reentering spacecraft, ~78 km. ASSUMPTION (from memory, unverified). That it burns up is a fact
 * ([ESA‑SPL], [A1D26]); how it breaks up is a drawing choice.
 */
export const SM_BREAKUP_ALTITUDE = 78;
/** Altitude (km) by which its fragments have burned out. Drawing choice. */
export const SM_BURNOUT_ALTITUDE = 55;
const SM_FRAGMENTS = 16;
const SM_SEED = 31;

export interface SmLook {
  readonly intensity: number;
  /** Below the breakup altitude: the module is gone and only its fragments are drawn. */
  readonly broken: boolean;
  readonly downstream: Vec3;
  /** Glowing head and trail of the module, or of each fragment (m from the module's center). */
  readonly glows: readonly Streak[];
}

/** The service module's glow for its state (`r`, `v` in km and km/s, inertial) and Earth's. */
export function smPlasmaLook(sm: { readonly r: Vec3; readonly v: Vec3 }, earth: BodyState): SmLook {
  const altitude = length(sub(sm.r, earth.r)) - R_EARTH;
  const vAir = sub(sm.v, airVelocity(sm.r, earth));
  const speed = length(vAir);
  const broken = altitude < SM_BREAKUP_ALTITUDE;
  const flux = speed > 1e-6 ? suttonGraves(airDensity(Math.max(0, altitude)), speed * 1000, SM_NOSE_RADIUS) / 1e4 : 0;
  const intensity = plasmaIntensity(flux);
  const down = speed > 1e-6 ? scale(vAir, -1 / speed) : { x: 1, y: 0, z: 0 };
  if (intensity <= 0) return { intensity: 0, broken, downstream: down, glows: EMPTY };
  const I1 = Math.min(1, intensity);
  const origin = { x: 0, y: 0, z: 0 };
  if (!broken) {
    // Whole: a glowing head as wide as the module and a wake of TRAIL_DIAMETERS of its diameter.
    const head: Streak = { a: origin, b: origin, width: 3 * (0.6 + 0.5 * I1), alpha: plasmaBrightness(intensity), heat: intensity };
    const wake: Streak = { a: origin, b: scale(down, TRAIL_DIAMETERS * 2 * SM_NOSE_RADIUS * Math.sqrt(I1)), width: 1.6, alpha: 0.7 * plasmaBrightness(0.5 * intensity), heat: 0.5 * intensity };
    return { intensity, broken, downstream: down, glows: [head, wake] };
  }
  // Broken: fragments that fall behind and spread as it descends, each burning out at its own altitude.
  // p reaches 1 at the burnout altitude, where every fragment but the biggest is gone.
  const p = (SM_BREAKUP_ALTITUDE - altitude) / (SM_BREAKUP_ALTITUDE - SM_BURNOUT_ALTITUDE);
  const { e1, e2 } = across(down);
  const glows: Streak[] = [];
  for (let k = 0; k < SM_FRAGMENTS; k++) {
    // The biggest piece (k = 0) outlasts the rest.
    const end = k === 0 ? 1.4 : 0.3 + 0.7 * hash3(k, 1, SM_SEED);
    if (p >= end) continue;
    const left = 1 - p / end;
    const lag = k === 0 ? 0 : p * (40 + 900 * hash3(k, 2, SM_SEED));
    const phi = 2 * Math.PI * hash3(k, 4, SM_SEED);
    const sideways = p * (4 + 70 * hash3(k, 3, SM_SEED));
    const head = add(scale(down, lag), scale(add(scale(e1, Math.cos(phi)), scale(e2, Math.sin(phi))), sideways));
    const size = k === 0 ? 2.5 : 0.4 + 1.2 * hash3(k, 5, SM_SEED);
    const heat = intensity * (0.55 + 0.45 * left);
    glows.push({ a: head, b: add(head, scale(down, (size * 25 + 40) * (0.5 + p))), width: size, alpha: plasmaBrightness(heat) * Math.pow(left, 0.7), heat });
  }
  return { intensity, broken, downstream: down, glows };
}

// ---------- Drawing ----------

/**
 * The shock layer: a shell over the shield (standoff ~0.3 m at the apex, the order of a bow shock's
 * standoff at this nose radius, growing towards the shoulder), around the shoulder and along the
 * back shell, closing a little past the top. Each vertex carries how hot that place is (1 at the
 * shield and the shoulder, fading along the back shell, where the flow has separated and the glow is
 * the wake's, not the layer's). Two of them, nested: the inner one brighter
 * and hotter, the outer one wider and dimmer, so the glow fades outwards. Drawing choices.
 */
const STANDOFF_APEX = 0.3;
const STANDOFF_SHOULDER = 0.55;
const STANDOFF_TOP = 1.0;
const SHELL_TAIL = 1.5;
const SHELL_SEGMENTS = 48;
/**
 * The two shells: standoff scale and extra (m), heat, alpha and relative thickness (the standoff
 * against the capsule's radius, for the shading). Drawing choices.
 */
const SHELLS = [
  { k: 1, extra: 0, heat: 1, alpha: 0.7, tau: 0.2, order: 0.1 },
  { k: 2.2, extra: 0.35, heat: 0.75, alpha: 0.35, tau: 0.35, order: 0.11 },
] as const;

interface ProfilePoint {
  readonly x: number;
  readonly r: number;
  readonly nx: number;
  readonly nr: number;
  readonly w: number;
}

function shellProfile(k: number, extra: number): ProfilePoint[] {
  const o = CM_OUTLINE;
  const pts: ProfilePoint[] = [];
  const off = (d: number): number => d * k + extra;
  // Heat shield (a sphere), from the apex out to where the shoulder starts.
  for (let i = 0; i <= 10; i++) {
    const r = (o.shieldEdge * i) / 10;
    const xs = o.shieldSphere - Math.sqrt(o.shieldSphere * o.shieldSphere - r * r);
    const nx = (xs - o.shieldSphere) / o.shieldSphere;
    const nr = r / o.shieldSphere;
    const d = off(STANDOFF_APEX + (STANDOFF_SHOULDER - STANDOFF_APEX) * (r / o.shieldEdge) ** 2);
    pts.push({ x: xs + nx * d, r: r + nr * d, nx, nr, w: 1 });
  }
  // Shoulder (a torus), round to the back shell.
  for (let i = 1; i <= 8; i++) {
    const a = THREE.MathUtils.degToRad(o.shoulderFromDeg + ((o.shoulderToDeg - o.shoulderFromDeg) * i) / 8);
    const d = off(STANDOFF_SHOULDER);
    pts.push({ x: o.shoulderX + (o.rho + d) * Math.cos(a), r: o.shoulderR + (o.rho + d) * Math.sin(a), nx: Math.cos(a), nr: Math.sin(a), w: 1 });
  }
  // Back shell (a cone), thickening downstream.
  const sinH = Math.sin(o.shellHalfAngle);
  const cosH = Math.cos(o.shellHalfAngle);
  const x0 = o.shoulderX + o.rho * sinH;
  for (let i = 1; i <= 8; i++) {
    const f = i / 8;
    const x = x0 + (o.topX - x0) * f;
    const d = off(STANDOFF_SHOULDER + (STANDOFF_TOP - STANDOFF_SHOULDER) * f);
    pts.push({ x: x + sinH * d, r: o.shellR(x) + cosH * d, nx: sinH, nr: cosH, w: 1 - 0.85 * f });
  }
  // Closing behind the top: a quarter ellipse to the axis.
  const last = pts[pts.length - 1];
  const ax = o.top + off(SHELL_TAIL) - last.x;
  for (let i = 1; i <= 6; i++) {
    const th = (Math.PI / 2) * (i / 6);
    const n = normalize({ x: Math.sin(th) / ax, y: Math.cos(th) / last.r, z: 0 });
    pts.push({ x: last.x + ax * Math.sin(th), r: last.r * Math.cos(th), nx: n.x, nr: n.y, w: 0.15 * (1 - i / 6) });
  }
  return pts;
}

/** Revolves a profile about the capsule's axis (+x), centered on the model's origin. */
function shellGeometry(profile: readonly ProfilePoint[]): THREE.BufferGeometry {
  const n = profile.length;
  const seg = SHELL_SEGMENTS;
  const position = new Float32Array(n * (seg + 1) * 3);
  const normal = new Float32Array(n * (seg + 1) * 3);
  const weight = new Float32Array(n * (seg + 1));
  for (let i = 0; i < n; i++) {
    const p = profile[i];
    for (let j = 0; j <= seg; j++) {
      const th = (2 * Math.PI * j) / seg;
      const v = i * (seg + 1) + j;
      position.set([p.x - CM_OUTLINE.center, p.r * Math.cos(th), p.r * Math.sin(th)], 3 * v);
      normal.set([p.nx, p.nr * Math.cos(th), p.nr * Math.sin(th)], 3 * v);
      weight[v] = p.w;
    }
  }
  const index: number[] = [];
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j;
      const b = a + seg + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('aWeight', new THREE.BufferAttribute(weight, 1));
  g.setIndex(index);
  return g;
}

const SHELL_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${SPLIT_PARS_VERTEX}
attribute float aWeight;
varying float vWeight;
varying vec3 vNormalV;
varying vec3 vViewPos;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalMatrix * normal;
  vViewPos = mv.xyz;
  vWeight = aWeight;
  ${SPLIT_VERTEX}
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const SHELL_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${SPLIT_PARS_FRAGMENT}
${RAMP_GLSL}
uniform float uIntensity;
uniform float uHeat;
uniform float uAlpha;
uniform float uTau;
varying float vWeight;
varying vec3 vNormalV;
varying vec3 vViewPos;
void main() {
  #include <logdepthbuf_fragment>
  ${SPLIT_FRAGMENT}
  // A layer of glowing gas between the hull and this surface, as through a spherical shell of
  // relative thickness uTau: the line of sight crosses little of it face-on, most of it where it
  // grazes the hull (the glow hugs the capsule's outline) and none at the outer edge (no hard edge).
  // The path is normalized by its longest (sqrt(2 tau)); behind the hull the depth test hides it.
  float c = abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  float ri = 1.0 - uTau;
  float path = c - sqrt(max(0.0, ri * ri - (1.0 - c * c)));
  float glow = min(1.0, path / sqrt(2.0 * uTau));
  float h = uIntensity * uHeat * vWeight;
  gl_FragColor = glowOut(plasmaRamp(h), uAlpha * plasmaBright(h) * glow);
}
`;

/** Strands of the wake: bands that face the camera, as the exhaust wake (wake.ts). */
const RIBBON_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${SPLIT_PARS_VERTEX}
uniform float uViewHeight;
attribute vec3 aTangent;
attribute float aSide;
attribute float aWidth;
attribute float aAlpha;
attribute float aHeat;
varying float vSide;
varying float vAlpha;
varying float vHeat;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 along = (modelViewMatrix * vec4(aTangent, 0.0)).xyz;
  vec3 acr = cross(along, mv.xyz);
  float l = length(acr);
  acr = l > 0.0 ? acr / l : vec3(0.0, 1.0, 0.0);
  float px = aWidth * projectionMatrix[1][1] * 0.5 * uViewHeight / max(-mv.z, 1e-12);
  float grow = max(1.0, 1.0 / max(px, 1e-9));
  mv.xyz += acr * (aSide * 0.5 * aWidth * grow);
  vSide = aSide;
  vAlpha = aAlpha / grow;
  vHeat = aHeat;
  ${SPLIT_VERTEX}
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const RIBBON_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${SPLIT_PARS_FRAGMENT}
${RAMP_GLSL}
varying float vSide;
varying float vAlpha;
varying float vHeat;
void main() {
  #include <logdepthbuf_fragment>
  ${SPLIT_FRAGMENT}
  float edge = 1.0 - vSide * vSide;
  gl_FragColor = glowOut(plasmaRamp(vHeat), vAlpha * edge * edge);
}
`;

/**
 * Streaks and blobs (sparks, halo, the service module's glow and fragments, debris): a quad per
 * instance from its head to its tail, facing the camera, with round ends. Narrower on screen than
 * uMinPx it is widened and dimmed in the same ratio (the same coverage, no flicker).
 */
const STREAK_VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${SPLIT_PARS_VERTEX}
uniform float uViewHeight;
uniform float uMinPx;
attribute vec2 aCorner;
attribute vec3 aP0;
attribute vec3 aP1;
attribute vec3 aColor;
attribute vec4 aParams;
varying vec2 vAc;
varying float vLen;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vShape;
void main() {
  vec3 a = (modelViewMatrix * vec4(aP0, 1.0)).xyz;
  vec3 b = (modelViewMatrix * vec4(aP1, 1.0)).xyz;
  vec3 mid = 0.5 * (a + b);
  float px = aParams.x * projectionMatrix[1][1] * 0.5 * uViewHeight / max(-mid.z, 1e-12);
  float grow = max(1.0, uMinPx / max(px, 1e-9));
  float hw = aParams.x * grow;
  vec3 along = b - a;
  float len = length(along);
  // Across the streak and the line of sight; a blob (or a streak seen end-on) is a screen square.
  vec3 dir = vec3(0.0, 1.0, 0.0);
  vec3 acr = vec3(1.0, 0.0, 0.0);
  bool line = false;
  if (len > 1e-3 * hw) {
    vec3 d = along / len;
    vec3 c = cross(d, normalize(mid));
    float lc = length(c);
    if (lc > 1e-3) {
      dir = d;
      acr = c / lc;
      line = true;
    }
  }
  if (!line) len = 0.0;
  float s = aCorner.x;
  vec3 p = mix(a, b, s) + acr * (aCorner.y * hw) + dir * ((2.0 * s - 1.0) * hw);
  vLen = len / hw;
  vAc = vec2(s * vLen + (2.0 * s - 1.0), aCorner.y);
  vColor = aColor;
  vAlpha = aParams.y / grow;
  vShape = aParams.zw;
  vec4 mv = vec4(p, 1.0);
  ${SPLIT_VERTEX}
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

/** Distance (in half widths) from the streak's segment, for the fragment. */
const STREAK_DISTANCE = /* glsl */ `
  float da = max(0.0, max(-vAc.x, vAc.x - vLen));
  float d2 = da * da + vAc.y * vAc.y;
  if (d2 >= 1.0) discard;
`;

const STREAK_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${SPLIT_PARS_FRAGMENT}
${GLOW_OUT_GLSL}
varying vec2 vAc;
varying float vLen;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vShape;
void main() {
  #include <logdepthbuf_fragment>
  ${SPLIT_FRAGMENT}
  ${STREAK_DISTANCE}
  // Soft across, and brighter at the head than at the tail.
  float taper = vLen > 0.0 ? pow(1.0 - clamp(vAc.x / vLen, 0.0, 1.0), vShape.y) : 1.0;
  gl_FragColor = glowOut(vColor, vAlpha * pow(1.0 - d2, vShape.x) * taper);
}
`;

/** Debris: dark, with an incandescent edge (aColor, with the alpha as its strength); normal blending. */
const DEBRIS_FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${SPLIT_PARS_FRAGMENT}
uniform vec3 uDark;
varying vec2 vAc;
varying float vLen;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vShape;
void main() {
  #include <logdepthbuf_fragment>
  ${SPLIT_FRAGMENT}
  ${STREAK_DISTANCE}
  float rim = smoothstep(0.25, 0.85, d2) * vAlpha;
  gl_FragColor = vec4(mix(uDark, vColor, rim), smoothstep(1.0, 0.7, d2));
}
`;

export interface PlasmaColors {
  readonly core: string;
  readonly glow: string;
  readonly rim: string;
  readonly spark: string;
}

export interface PlasmaPlacement {
  /** The capsule model's center (scene units, from the floating origin) and orientation (+x its axis). */
  readonly center: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  /** The camera's position (scene units). */
  readonly camera: THREE.Vector3;
  /** Angle that turns inertial directions into the drawing frame (0 in the 3D view). */
  readonly angle: number;
  /** The service module's center (scene units), when its look is drawn. */
  readonly smCenter: THREE.Vector3 | null;
}

export interface Plasma {
  /** Meshes to draw among the soft transparent things (depthSplit.ts), with their render orders set. */
  readonly meshes: readonly THREE.Mesh[];
  /** Lights for the spacecraft's pass: the plasma's glow on the capsule. */
  readonly lights: readonly THREE.PointLight[];
  update(look: PlasmaLook | null, sm: SmLook | null, place: PlasmaPlacement): void;
  /** The heat shield's incandescence for an intensity (sRGB components, for VehicleModel.setHeat), into `out`. */
  shieldGlow(intensity: number, out: THREE.Color): THREE.Color;
  /** Height of the view (px), for the minimum widths on screen. */
  setResolution(height: number): void;
  setSplit(mode: SplitMode, depth: number): void;
  dispose(): void;
}

const srgbVector = (hex: string): THREE.Vector3 => new THREE.Vector3(...hexRgb(hex));

/**
 * Instanced quads with dynamic attributes (one quad per instance), for the streaks and the debris.
 */
function streakMesh(capacity: number, material: THREE.ShaderMaterial): { mesh: THREE.Mesh; set(i: number, p0: THREE.Vector3, p1: THREE.Vector3, color: Rgb, width: number, alpha: number, soft: number, taper: number): void; commit(n: number): void } {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('aCorner', new THREE.BufferAttribute(new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]), 2));
  // three.js wants a position attribute to know the vertex count.
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const p0 = new Float32Array(capacity * 3);
  const p1 = new Float32Array(capacity * 3);
  const color = new Float32Array(capacity * 3);
  const params = new Float32Array(capacity * 4);
  const attrs = {
    aP0: new THREE.InstancedBufferAttribute(p0, 3).setUsage(THREE.DynamicDrawUsage),
    aP1: new THREE.InstancedBufferAttribute(p1, 3).setUsage(THREE.DynamicDrawUsage),
    aColor: new THREE.InstancedBufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage),
    aParams: new THREE.InstancedBufferAttribute(params, 4).setUsage(THREE.DynamicDrawUsage),
  };
  for (const [name, a] of Object.entries(attrs)) geometry.setAttribute(name, a);
  geometry.instanceCount = 0;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  return {
    mesh,
    set(i, a, b, c, width, alpha, soft, taper) {
      if (i >= capacity) return;
      p0.set([a.x, a.y, a.z], 3 * i);
      p1.set([b.x, b.y, b.z], 3 * i);
      color.set(c, 3 * i);
      params.set([width, alpha, soft, taper], 4 * i);
    },
    commit(n) {
      geometry.instanceCount = Math.min(n, capacity);
      mesh.visible = geometry.instanceCount > 0;
      for (const a of Object.values(attrs)) a.needsUpdate = true;
    },
  };
}

/** The halo: the glare of the hot gas around the shield, as two soft blobs. Drawing choices. */
const HALO = [
  { size: [1.2, 0.8], heat: 1, alpha: 0.3, soft: 2.2 },
  { size: [2.4, 1.4], heat: 0.55, alpha: 0.12, soft: 2.5 },
] as const;
/** How much the heat shield glows by itself at full heating (fraction of the ramp's color). Drawing choice. */
const SHIELD_GLOW = 0.5;
/** The plasma's light on the capsule (render/vehicle.ts lit with it): intensity at full heating. Drawing choice. */
const LIGHT_INTENSITY = 2.4;
/** Reach of those lights (m): beyond it they light nothing (the service module, the pad). */
const LIGHT_REACH = 80;
const STREAK_CAPACITY = 160;
const DEBRIS_CAPACITY = 32;
/** Narrowest streak on screen (px): the service module's fragments are kilometers away. */
const STREAK_MIN_PX = 1.5;

/** The plasma's drawing in the 3D view, with the palette's four plasma colors. */
export function createPlasma(colors: PlasmaColors): Plasma {
  const ramp: PlasmaRamp = { core: hexRgb(colors.core), glow: hexRgb(colors.glow), rim: hexRgb(colors.rim) };
  const spark = hexRgb(colors.spark);
  const split = splitUniforms();
  const rampUniforms = (): Record<string, { value: THREE.Vector3 }> => ({
    uCore: { value: srgbVector(colors.core) },
    uGlow: { value: srgbVector(colors.glow) },
    uRim: { value: srgbVector(colors.rim) },
  });

  // Shock layer: two nested shells.
  const shells = SHELLS.map((c) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { ...rampUniforms(), uIntensity: { value: 0 }, uHeat: { value: c.heat }, uAlpha: { value: c.alpha }, uTau: { value: c.tau }, ...split },
      vertexShader: SHELL_VERTEX,
      fragmentShader: SHELL_FRAGMENT,
      side: THREE.DoubleSide,
      ...GLOW_BLEND,
    });
    const mesh = new THREE.Mesh(shellGeometry(shellProfile(c.k, c.extra)), material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = c.order;
    return { mesh, material };
  });

  // Strands of the wake.
  const ribbonMaterial = new THREE.ShaderMaterial({
    uniforms: { ...rampUniforms(), uViewHeight: { value: 1 }, ...split },
    vertexShader: RIBBON_VERTEX,
    fragmentShader: RIBBON_FRAGMENT,
    side: THREE.DoubleSide,
    ...GLOW_BLEND,
  });
  const ribbons = new THREE.Mesh(new THREE.BufferGeometry(), ribbonMaterial);
  ribbons.frustumCulled = false;
  ribbons.visible = false;
  ribbons.renderOrder = 0.12;
  let ribbonCapacity = 0;
  let rPosition = new Float32Array(0);
  let rTangent = new Float32Array(0);
  let rWidth = new Float32Array(0);
  let rAlpha = new Float32Array(0);
  let rHeat = new Float32Array(0);
  const ensureRibbons = (points: number): void => {
    if (points <= ribbonCapacity) return;
    ribbonCapacity = Math.max(64, 2 ** Math.ceil(Math.log2(points)));
    const v = 2 * ribbonCapacity;
    rPosition = new Float32Array(v * 3);
    rTangent = new Float32Array(v * 3);
    rWidth = new Float32Array(v);
    rAlpha = new Float32Array(v);
    rHeat = new Float32Array(v);
    const side = new Float32Array(v);
    for (let i = 0; i < ribbonCapacity; i++) {
      side[2 * i] = -1;
      side[2 * i + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(rPosition, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aTangent', new THREE.BufferAttribute(rTangent, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aWidth', new THREE.BufferAttribute(rWidth, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(rAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aHeat', new THREE.BufferAttribute(rHeat, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array((ribbonCapacity - 1) * 6), 1).setUsage(THREE.DynamicDrawUsage));
    ribbons.geometry.dispose();
    ribbons.geometry = g;
  };

  // Sparks, halo and the service module's glow, and the debris (dark).
  const streakMaterial = new THREE.ShaderMaterial({
    uniforms: { uViewHeight: { value: 1 }, uMinPx: { value: STREAK_MIN_PX }, ...split },
    vertexShader: STREAK_VERTEX,
    fragmentShader: STREAK_FRAGMENT,
    ...GLOW_BLEND,
  });
  const streaks = streakMesh(STREAK_CAPACITY, streakMaterial);
  streaks.mesh.renderOrder = 0.13;
  // The debris' dark: the rim's color mixed with black.
  const dark = new THREE.Vector3(...ramp.rim).multiplyScalar(0.15);
  const debrisMaterial = new THREE.ShaderMaterial({
    uniforms: { uViewHeight: { value: 1 }, uMinPx: { value: 0 }, uDark: { value: dark }, ...split },
    vertexShader: STREAK_VERTEX,
    fragmentShader: DEBRIS_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
  const debris = streakMesh(DEBRIS_CAPACITY, debrisMaterial);
  // Before the glow: a dark piece in front of the wake hides it, one behind is lit over by it.
  debris.mesh.renderOrder = 0.05;

  const lights = [0, 1].map(() => {
    const l = new THREE.PointLight(new THREE.Color().setRGB(...ramp.glow, THREE.SRGBColorSpace), 0, LIGHT_REACH * M_TO_SCENE, 0);
    return l;
  });

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const vt = new THREE.Vector3();
  /** Offset in meters (inertial axes) from a center in scene units, into `out`. */
  const at = (center: THREE.Vector3, m: Vec3, angle: number, out: THREE.Vector3): THREE.Vector3 => {
    const d = angle ? rotateZ(m, -angle) : m;
    return out.set(center.x + d.x * M_TO_SCENE, center.y + d.y * M_TO_SCENE, center.z + d.z * M_TO_SCENE);
  };
  const colorOf = (heat: number): Rgb => (heat < 0 ? spark : plasmaColor(heat, ramp));

  return {
    meshes: [shells[0].mesh, shells[1].mesh, ribbons, streaks.mesh, debris.mesh],
    lights,
    update(look, sm, place) {
      const I = look?.intensity ?? 0;
      for (const s of shells) {
        s.mesh.visible = I > 0;
        s.material.uniforms.uIntensity.value = I;
        s.mesh.position.copy(place.center);
        s.mesh.quaternion.copy(place.quaternion);
        s.mesh.scale.setScalar(M_TO_SCENE);
      }

      // Strands: two vertices per point, quads only within each strand.
      const strands: readonly Strand[] = look?.strands ?? [];
      const total = strands.reduce((n, s) => n + s.points.length, 0);
      ribbons.visible = total > 1;
      if (ribbons.visible && look) {
        ensureRibbons(total);
        const index = ribbons.geometry.getIndex() as THREE.BufferAttribute;
        const idx = index.array as Uint32Array;
        let v = 0;
        let q = 0;
        for (const s of strands) {
          const n = s.points.length;
          const pts = s.points.map((p) => at(place.center, p, place.angle, new THREE.Vector3()));
          for (let i = 0; i < n; i++) {
            vt.copy(pts[Math.min(i + 1, n - 1)]).sub(pts[Math.max(i - 1, 0)]);
            if (vt.lengthSq() > 0) vt.normalize();
            for (let k = 0; k < 2; k++) {
              const w = 2 * (v + i) + k;
              rPosition.set([pts[i].x, pts[i].y, pts[i].z], 3 * w);
              rTangent.set([vt.x, vt.y, vt.z], 3 * w);
              rWidth[w] = s.width[i] * M_TO_SCENE;
              rAlpha[w] = s.alpha[i];
              rHeat[w] = s.heat[i];
            }
            if (i < n - 1) {
              const a = 2 * (v + i);
              idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], 6 * q);
              q++;
            }
          }
          v += n;
        }
        const g = ribbons.geometry;
        for (const name of ['position', 'aTangent', 'aWidth', 'aAlpha', 'aHeat']) g.getAttribute(name).needsUpdate = true;
        index.needsUpdate = true;
        g.setDrawRange(0, q * 6);
      }

      // Streaks: the halo, the sparks and the service module.
      let n = 0;
      if (look && I > 0) {
        // The halo sits on the stagnation region, moved towards the camera along the line of sight
        // (the same place on screen, scaled to the same size), so it never cuts through the hull.
        const stag = at(place.center, scale(look.axis, -CM_OUTLINE.center - STANDOFF_APEX), place.angle, v0);
        const toCam = vt.copy(place.camera).sub(stag);
        const dist = toCam.length();
        const shift = Math.min(2.2 * CM_OUTLINE.radius * M_TO_SCENE, 0.5 * dist);
        if (dist > 0) toCam.divideScalar(dist);
        const axis = place.angle ? rotateZ(look.axis, -place.angle) : look.axis;
        const facing = dist > 0 ? Math.max(0, -(axis.x * toCam.x + axis.y * toCam.y + axis.z * toCam.z)) : 0;
        v1.copy(stag).addScaledVector(toCam, shift);
        const k = dist > 0 ? (dist - shift) / dist : 1;
        const I1 = Math.min(1, I);
        for (const h of HALO) {
          const heat = I * h.heat;
          const alpha = h.alpha * plasmaBrightness(heat) * (h === HALO[0] ? 0.35 + 0.65 * facing : 0.5 + 0.5 * facing);
          streaks.set(n++, v1, v1, plasmaColor(heat, ramp), (h.size[0] + h.size[1] * I1) * CM_OUTLINE.radius * M_TO_SCENE * k, alpha, h.soft, 0);
        }
        for (const s of look.sparks) streaks.set(n++, at(place.center, s.a, place.angle, v0), at(place.center, s.b, place.angle, v1), colorOf(s.heat), s.width * M_TO_SCENE, s.alpha, 1.5, 1);
      }
      if (sm && place.smCenter)
        for (const s of sm.glows) streaks.set(n++, at(place.smCenter, s.a, place.angle, v0), at(place.smCenter, s.b, place.angle, v1), colorOf(s.heat), s.width * M_TO_SCENE, s.alpha, 1.8, 1.2);
      streaks.commit(n);

      let m = 0;
      const pieces: readonly Streak[] = look?.debris ?? [];
      for (const d of pieces) debris.set(m++, at(place.center, d.a, place.angle, v0), at(place.center, d.b, place.angle, v1), spark, d.width * M_TO_SCENE, d.alpha, 1, 0);
      debris.commit(m);

      // Lights: one downstream, in the wake, and one beside the capsule on the camera's side (the
      // part of the envelope the camera sees lights the part of the hull it sees).
      const glowLight = I > 0 && look ? LIGHT_INTENSITY * plasmaBrightness(Math.min(1, I) * 0.6) : 0;
      lights[0].intensity = 0.5 * glowLight;
      lights[1].intensity = 0.5 * glowLight;
      if (look && glowLight > 0) {
        at(place.center, scale(look.downstream, 1.6 * CM_OUTLINE.radius), place.angle, lights[0].position);
        vt.copy(place.camera).sub(place.center);
        const cam = place.angle ? rotateZ({ x: vt.x, y: vt.y, z: vt.z }, place.angle) : { x: vt.x, y: vt.y, z: vt.z };
        const side = perpendicular(cam, look.axis, across(look.axis).e1);
        at(place.center, add(station(look.axis, CM_OUTLINE.shoulderX + 1), scale(side, 2.2 * CM_OUTLINE.radius)), place.angle, lights[1].position);
      }
    },
    shieldGlow(intensity, out) {
      const c = plasmaColor(intensity, ramp);
      const k = SHIELD_GLOW * plasmaBrightness(intensity);
      return out.setRGB(c[0] * k, c[1] * k, c[2] * k);
    },
    setResolution(height) {
      ribbonMaterial.uniforms.uViewHeight.value = height;
      streakMaterial.uniforms.uViewHeight.value = height;
      debrisMaterial.uniforms.uViewHeight.value = height;
    },
    setSplit(mode, depth) {
      setSplit(split, mode, depth);
    },
    dispose() {
      for (const s of shells) {
        s.mesh.geometry.dispose();
        s.material.dispose();
      }
      ribbons.geometry.dispose();
      ribbonMaterial.dispose();
      streaks.mesh.geometry.dispose();
      streakMaterial.dispose();
      debris.mesh.geometry.dispose();
      debrisMaterial.dispose();
      for (const l of lights) l.dispose();
    },
  };
}
