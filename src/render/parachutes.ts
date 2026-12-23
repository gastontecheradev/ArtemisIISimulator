import * as THREE from 'three';
import { SEA_LEVEL_DENSITY, airVelocity } from '../sim/atmosphere';
import { CHUTES, EARTH_ROTATION_IN_PLANE, MAIN_BALLISTIC } from '../sim/constants';
import { Chute, DescentState, chuteArea } from '../sim/descent';
import { Vec3, add, cross, dot, length, normalize, rotateAbout, rotateZ, scale, sub } from '../sim/math/vec3';
import { SimState, ephemerisOf } from '../sim/state';
import { G0 } from '../sim/vehicle';
import { seaFrame } from './ocean';
import { hash3 } from './pad';
import { CM_OUTLINE } from './vehicle';
import { KM_TO_SCENE } from './worldToScene';

/**
 * The parachutes in 3D (stage 6 of the entry plan): the forward bay cover's three parachutes, the two
 * drogues, the three pilots and the three mains, with their suspension lines and risers.
 *
 * Everything is a pure function of the simulation state and the MET (`parachuteLook`), deterministic
 * and without touching the physics:
 * - the drogues' and mains' size follows the drag area of the physics (`chuteArea` in
 *   sim/descent.ts: the same reefing stages and fill ramps, read, not duplicated). At each reefing
 *   stage the skirt has the diameter of the reefing line [RAY17]; fully open, the canopy has the
 *   projected diameter [RAY17]. In between, the skirt's diameter is linear in the drag area, so it
 *   follows the same ramp as the CdS(t) of the physics;
 * - the risers follow the capsule's velocity relative to the air (the parachutes trail behind it);
 *   the capsule already hangs on its own (hangAxes in sim/descent.ts);
 * - what the physics releases (cover, drogues and mains cut or broken: parts FBC, DROGUE and MAIN)
 *   follows its jettisoned part, collapsing;
 * - the cover's parachutes and the pilots are not in the physics: they fill on a clock from their
 *   mortars (drawing choice).
 *
 * Geometry in meters, from the capsule's center, in inertial axes; scene.ts places the group on the
 * capsule (the canopies are 30–80 m from it: they go in the spacecraft's precise pass). The main's
 * geometry under load comes from NASA's photo of the three mains just before splashdown
 * (docs/reference/entry/main-parachutes.jpg: riser ~21 m, confluence ~47 m below the skirt, skirt
 * ~68 m and apex ~81 m from the capsule, canopy ~12.7 m tall); the drogues', from a frame of the
 * Artemis II broadcast (drogue-parachute.jpg: bands ~31 m, centers ~4.6 m apart for ~4.1 m canopies);
 * the cover's parachutes ~30.5 m behind the cover [CPF]. Colors from the palette (`--c-chute-*`).
 */

export type CanopyKind = 'FBCP' | 'DROGUE' | 'PILOT' | 'MAIN';

interface CanopySpec {
  readonly gores: number;
  /** How many in the cluster (the pilots: one per main). */
  readonly count: number;
  /** Drag areas of the stages (m², as CHUTES), or [1] for the canopies filled on a clock. */
  readonly stages: readonly number[];
  /** Skirt diameter at each stage (m): the reefing lines' [RAY17] and, fully open, SKIRT_OPEN × projected. */
  readonly skirt: readonly number[];
  /** Projected diameter fully open (m) [RAY17]. */
  readonly projected: number;
  /** Height of the open canopy, skirt to vent (m). */
  readonly height: number;
  /** Radius of the vent (m). */
  readonly vent: number;
  /** Suspension lines (m), from the confluence to the skirt. */
  readonly lines: number;
  /** Riser (m), from the capsule (or the cover, or the main's apex for a pilot) to the confluence. */
  readonly riser: number;
  /** Distance between neighboring canopies, in widest diameters (the cluster's spread). */
  readonly spread: number;
  /** Offset of each confluence from the cluster's axis (m). */
  readonly confluence: number;
  /**
   * Azimuth of the first canopy of the cluster (rad), from the plane's normal towards the along-track
   * (cross(u, normal)). Chosen so the spacecraft camera's descent view (scene.ts) shows them apart.
   */
  readonly azimuth: number;
  /** Breathing: relative amplitude of the widest radius and its period (s). */
  readonly breath: number;
  readonly period: number;
}

/** An inflated canopy's skirt is pulled in from its widest diameter (drawing choice). */
const SKIRT_OPEN = 0.9;
const deg = Math.PI / 180;

/**
 * The four kinds of canopy. Gores, nominal and projected diameters and reefing lines from [RAY17]
 * (main 80 gores, 35.36 m, reefed 3.01 and 5.95 m, projected 24.75 m; drogue 24 gores, 7.01 m,
 * reefed 2.66 and 3.53 m, projected 4.91 m; pilot 12 gores, 3.00 m, projected 2.10 m; cover's
 * 12 gores, 2.13 m, projected 1.49 m). Lengths from the photos and [CPF] (header); the main's lines
 * leave the confluence 47 m below its open skirt (main-parachutes.jpg). Drawing choices: the canopy
 * heights of the drogue, the pilot and the cover's (about half the projected diameter, as a conical
 * ribbon canopy), the vents, the pilots' 3 m bridle above the main's apex (they ride there, not
 * visible in the photo), the spreads of the cover's parachutes, the confluence offsets, the azimuths
 * and the breathing.
 */
const SPECS: Readonly<Record<CanopyKind, CanopySpec>> = {
  MAIN: {
    gores: 80,
    count: CHUTES.MAIN.count,
    stages: CHUTES.MAIN.stages,
    skirt: [3.01, 5.95, SKIRT_OPEN * 24.75],
    projected: 24.75,
    height: 12.7,
    vent: 0.6,
    lines: Math.hypot(47, (SKIRT_OPEN * 24.75) / 2),
    riser: 21,
    // Canopy centers ~±20 m from the capsule's vertical in the photo: ~1.6 widest diameters apart.
    spread: 1.6,
    confluence: 2.5,
    azimuth: 45 * deg,
    breath: 0.03,
    period: 4,
  },
  DROGUE: {
    gores: 24,
    count: CHUTES.DROGUE.count,
    stages: CHUTES.DROGUE.stages,
    skirt: [2.66, 3.53, SKIRT_OPEN * 4.91],
    projected: 4.91,
    height: 2.3,
    vent: 0.15,
    lines: Math.hypot(7.6, (SKIRT_OPEN * 4.91) / 2),
    riser: 22,
    spread: 1.12,
    confluence: 0.5,
    azimuth: -40 * deg,
    breath: 0.04,
    period: 1.8,
  },
  FBCP: {
    gores: 12,
    count: 3,
    stages: [1],
    skirt: [SKIRT_OPEN * 1.49],
    projected: 1.49,
    height: 0.75,
    vent: 0.06,
    lines: Math.hypot(3, (SKIRT_OPEN * 1.49) / 2),
    riser: 26.5,
    spread: 1.3,
    confluence: 0.2,
    azimuth: 90 * deg,
    breath: 0.05,
    period: 1.2,
  },
  PILOT: {
    gores: 12,
    count: 1,
    stages: [1],
    skirt: [SKIRT_OPEN * 2.1],
    projected: 2.1,
    height: 1,
    vent: 0.08,
    lines: Math.hypot(2.5, (SKIRT_OPEN * 2.1) / 2),
    riser: 3,
    spread: 0,
    confluence: 0,
    azimuth: 0,
    breath: 0.05,
    period: 1.5,
  },
};

/** Seconds from their mortar until the canopies the physics does not model are full (drawing choice). */
const INFLATE = { FBCP: 1.2, PILOT: 0.8 } as const;
/**
 * Unfurling: the lines are stretched once the drag area reaches this fraction of the first stage's
 * (until then the canopy comes out of its bag as a thin column); the packed column is this fraction
 * of the projected radius across. Drawing choices.
 */
const EXTEND = 0.3;
const PACK = 0.03;
/**
 * Where the widest diameter sits, as a fraction of the canopy's height above the skirt: low when open
 * (a dome over a short skirt), higher when reefed (a long bulb over the reefing line). Drawing choices.
 */
const LAMBDA_OPEN = 0.12;
const LAMBDA_REEF = 0.5;
/** A main full open makes its pilot go limp: its radii shrink by this fraction (drawing choice). */
const PILOT_LIMP = 0.6;
/** Released canopies collapse to (1 − COLLAPSE) of their radii over COLLAPSE_TIME s (drawing choices). */
const COLLAPSE = 0.7;
const COLLAPSE_TIME = 2.5;
/**
 * A released canopy goes from where it hung to its jettisoned part's simulated point in this time
 * (s): the physics spawns it along the capsule's axis, which hangs 28° off the risers under the mains.
 */
const BLEND = { DROGUE: 2.5, MAIN: 4 } as const;
/** A cut riser hangs slack under its released canopy: this fraction of its length (drawing choice). */
const RISER_SLACK = 0.7;
/** Slow wander of the cluster: rotation (rad) and spacing (fraction), with this period (s). Drawing choices. */
const WANDER_PSI = 2 * deg;
const WANDER_RHO = 0.03;
const WANDER_PERIOD = 7;
/** The jettisoned cover turns its top to its parachutes in this time (s; drawing choice). */
const FBC_TURN = 1.5;

/**
 * Where the risers attach on the capsule (station, m): on the floor of the parachute bay, by the
 * tunnel; the cover's parachutes, on the top of the cover. From the capsule's center (CM_OUTLINE.center).
 */
const RISER_STATION = 2.6;
const FBC_TOP_STATION = 3.08;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth01 = (x: number): number => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
const lerp = (a: Vec3, b: Vec3, w: number): Vec3 => add(a, scale(sub(b, a), w));
const Z: Vec3 = { x: 0, y: 0, z: 1 };
const X: Vec3 = { x: 1, y: 0, z: 0 };

// ---------- Canopy shape ----------

type Rz = readonly [number, number];

export interface CanopyShape {
  /** Skirt radius, widest radius and its height above the skirt, and the canopy's height (m). */
  readonly skirtR: number;
  readonly maxR: number;
  readonly zMax: number;
  readonly height: number;
  /** How far the lines and the canopy are out of the bag (0–1). */
  readonly extension: number;
  /** Fraction of the last ramp done (0 reefed, 1 fully open; the canopies on a clock: their fill). */
  readonly open: number;
  /** The meridian, (r, z) from the skirt (z = 0) to the vent. */
  readonly profile: readonly Rz[];
}

/** Meridian through skirt (rs), widest (rm at λH) and vent (rv at H): a flare and a quarter ellipse. */
function meridian(rs: number, rm: number, rv: number, lambda: number, height: number): Rz[] {
  const zm = lambda * height;
  const out: Rz[] = [];
  const nLow = 3;
  const nUp = 9;
  for (let k = 0; k <= nLow; k++) {
    const u = k / nLow;
    out.push([rs + (rm - rs) * Math.sin((Math.PI / 2) * u), zm * u]);
  }
  for (let k = 1; k <= nUp; k++) {
    const a = ((Math.PI / 2) * k) / nUp;
    out.push([rv + (rm - rv) * Math.cos(a), zm + (height - zm) * Math.sin(a)]);
  }
  return out;
}

const pathLength = (pts: readonly Rz[]): number => {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
};

/** Length of a gore from skirt to vent (m): the open canopy's meridian. The fabric keeps it. */
const GORE_LENGTH: Readonly<Record<CanopyKind, number>> = (() => {
  const out = {} as Record<CanopyKind, number>;
  for (const kind of Object.keys(SPECS) as CanopyKind[]) {
    const sp = SPECS[kind];
    out[kind] = pathLength(meridian(sp.skirt[sp.skirt.length - 1] / 2, sp.projected / 2, sp.vent, LAMBDA_OPEN, sp.height));
  }
  return out;
})();

/**
 * Skirt diameter (m) for a drag area (m²): linear in the area between the stages (zero at zero, the
 * reefing lines at the reefed stages, SKIRT_OPEN × projected fully open). The physics' area is linear
 * in time along each fill ramp, so the skirt follows the same ramp.
 */
export function skirtDiameter(kind: CanopyKind, area: number): number {
  const sp = SPECS[kind];
  const n = sp.stages.length;
  const a = Math.min(Math.max(area, 0), sp.stages[n - 1]);
  if (a <= sp.stages[0]) return (sp.skirt[0] * a) / sp.stages[0];
  let k = 1;
  while (k < n - 1 && a > sp.stages[k]) k++;
  const a0 = sp.stages[k - 1];
  const a1 = sp.stages[k];
  return sp.skirt[k - 1] + ((sp.skirt[k] - sp.skirt[k - 1]) * (a - a0)) / (a1 - a0);
}

/**
 * Shape of a canopy with drag area `area` (m²; for the cover's parachutes and the pilots, their fill
 * 0–1). The widest radius grows with the square root of the area (the drag area goes with the
 * projected area), up to the projected radius; the gore length stays, so a reefed canopy is a long
 * bulb and an open one a dome. `breath` scales the widest radius (and, once the reefing is off, the
 * skirt): the canopy "breathes"; `collapse` scales both radii (a released canopy).
 */
export function canopyShape(kind: CanopyKind, area: number, breath = 1, collapse = 1): CanopyShape {
  const sp = SPECS[kind];
  const n = sp.stages.length;
  const full = sp.stages[n - 1];
  const a = Math.min(Math.max(area, 0), full);
  const fraction = a / full;
  const open = n === 1 ? fraction : clamp01((a - sp.stages[n - 2]) / (full - sp.stages[n - 2]));
  const extension = Math.min(1, a / (EXTEND * sp.stages[0]));
  const pack = (PACK * sp.projected) / 2;
  const skirtR = (skirtDiameter(kind, a) / 2) * (1 + (breath - 1) * open) * collapse;
  const maxR = Math.max(Math.max((sp.projected / 2) * Math.sqrt(fraction), pack) * breath * collapse, skirtR * 1.02);
  const vent = Math.min(sp.vent, maxR * 0.5);
  const lambda = LAMBDA_OPEN + (LAMBDA_REEF - LAMBDA_OPEN) * (1 - fraction);
  // The height that keeps the gore length (out of the bag: its extension), by bisection.
  const target = GORE_LENGTH[kind] * extension;
  let lo = 1e-4 * GORE_LENGTH[kind];
  let hi = Math.max(lo, target);
  if (pathLength(meridian(skirtR, maxR, vent, lambda, lo)) < target)
    for (let i = 0; i < 40; i++) {
      const mid = 0.5 * (lo + hi);
      if (pathLength(meridian(skirtR, maxR, vent, lambda, mid)) < target) lo = mid;
      else hi = mid;
    }
  const height = 0.5 * (lo + hi);
  return { skirtR, maxR, zMax: lambda * height, height, extension, open, profile: meridian(skirtR, maxR, vent, lambda, height) };
}

// ---------- Layout ----------

/** A jettisoned part of the descent, as parachuteLook needs it. */
export interface ReleasedPart {
  readonly id: string;
  readonly kind: 'FBC' | 'DROGUE' | 'MAIN';
  /** Its simulated point relative to the capsule's center (m, inertial axes). */
  readonly rel: Vec3;
  /** Its velocity relative to the air (km/s) and its local vertical (unit). */
  readonly vAir: Vec3;
  readonly up: Vec3;
  /** MET of its jettison. */
  readonly since: number;
}

export interface ParachuteInput {
  readonly t: number;
  readonly descent: DescentState;
  /** The capsule's velocity relative to the air (km/s) and its local vertical (unit), inertial. */
  readonly vAir: Vec3;
  readonly up: Vec3;
  /** The capsule's axis as drawn (unit, inertial): the risers and the cover's parachutes attach on it. */
  readonly axis: Vec3;
  readonly parts: readonly ReleasedPart[];
  /** Afloat: the sea, for the mains cut at the splashdown (they fall on it, lie and sink). */
  readonly sea?: SeaInput;
}

/** The sea around the capsule afloat, as the mains on the water need it. */
export interface SeaInput {
  /** Splashdown MET and speed (m/s). */
  readonly splashT: number;
  readonly speed: number;
  /** The water's east, north and up (unit, inertial axes) at the capsule's point. */
  readonly east: Vec3;
  readonly north: Vec3;
  readonly up: Vec3;
  /** Height of the water (m) at (east, north) m from the capsule's point (ocean.ts; flat without it). */
  height(e: number, n: number): number;
}

export interface CanopyLook {
  /** DROGUE-1, MAIN-2… as the physics; PILOT-2 rides on MAIN-2; FBCP-1 to FBCP-3. */
  readonly id: string;
  readonly kind: CanopyKind;
  /** Skirt center and axis (unit, skirt to apex), m from the capsule's center, inertial axes. */
  readonly skirt: Vec3;
  readonly axis: Vec3;
  /** Unit, perpendicular to the axis: where the first gore starts. */
  readonly ref: Vec3;
  readonly profile: readonly Rz[];
  /** Where the suspension lines meet and where the riser ends (capsule, cover or main's apex). */
  readonly confluence: Vec3;
  readonly attach: Vec3;
  /** Broken by its load (D6): drawn with a rip. */
  readonly torn: boolean;
  /** Cut or broken, following its jettisoned part. */
  readonly released: boolean;
}

export interface ParachuteLook {
  readonly canopies: readonly CanopyLook[];
}

const isReleasedKind = (k: string): k is ReleasedPart['kind'] => k === 'FBC' || k === 'DROGUE' || k === 'MAIN';

/**
 * What parachuteLook needs from the state, or null without a descent (or without the capsule alone).
 * Afloat, `waterHeight` gives the water's height around the capsule (ocean.ts); flat without it.
 */
export function parachuteInput(s: SimState, axis: Vec3 = s.attitude.dir, waterHeight?: (e: number, n: number) => number): ParachuteInput | null {
  if (!s.descent || !s.vehicle.cmSeparated) return null;
  const splash = s.record.splash;
  let sea: SeaInput | undefined;
  if (s.descent.fixed && splash) {
    // The patch's axes turn with Earth (its mesh's local axes are those of MET 0).
    const f = seaFrame(normalize(s.descent.fixed));
    const turn = EARTH_ROTATION_IN_PLANE * s.t;
    sea = {
      splashT: splash.t,
      speed: splash.speed * 1000,
      east: rotateZ(f.east, turn),
      north: rotateZ(f.north, turn),
      up: rotateZ(f.up, turn),
      height: waterHeight ?? (() => 0),
    };
  }
  const earth = ephemerisOf(s).earth(s.t);
  const parts: ReleasedPart[] = [];
  for (const b of s.debris) {
    if (!isReleasedKind(b.kind)) continue;
    // Brought to the capsule's instant (they are propagated to it; this only guards a lag).
    const r = add(b.ship.r, scale(b.ship.v, s.t - b.t));
    parts.push({
      id: b.id,
      kind: b.kind,
      rel: scale(sub(r, s.ship.r), 1000),
      vAir: sub(b.ship.v, airVelocity(r, earth)),
      up: normalize(sub(r, earth.r)),
      since: b.since,
    });
  }
  return {
    t: s.t,
    descent: s.descent,
    vAir: sub(s.ship.v, airVelocity(s.ship.r, earth)),
    up: normalize(sub(s.ship.r, earth.r)),
    axis,
    parts,
    sea,
  };
}

/** Which way a parachute trails: against the velocity relative to the air (up, if there is none). */
export function trailDirection(vAir: Vec3, up: Vec3): Vec3 {
  const v = length(vAir);
  return v > 1e-6 ? scale(vAir, -1 / v) : up;
}

/** Two unit vectors perpendicular to u: the plane's normal (projected) and the along-track. */
function basisAround(u: Vec3): [Vec3, Vec3] {
  let e1 = sub(Z, scale(u, dot(u, Z)));
  if (length(e1) < 1e-6) e1 = sub(X, scale(u, dot(u, X)));
  e1 = normalize(e1);
  return [e1, cross(u, e1)];
}

const KIND_INDEX: Readonly<Record<CanopyKind, number>> = { FBCP: 0, DROGUE: 1, PILOT: 2, MAIN: 3 };
/** A fixed phase (rad) per canopy and purpose: breathing, wander, gore pattern. */
const phase = (kind: CanopyKind, i: number, salt: number): number => 2 * Math.PI * hash3(KIND_INDEX[kind], i, salt);

/** Breathing factor of canopy i of a kind at MET t. */
export const breathOf = (kind: CanopyKind, i: number, t: number): number =>
  1 + SPECS[kind].breath * Math.sin((2 * Math.PI * t) / SPECS[kind].period + phase(kind, i, 1));

interface Placed {
  readonly skirt: Vec3;
  readonly axis: Vec3;
  readonly confluence: Vec3;
  readonly attach: Vec3;
}

/** Canopy i of a cluster of n attached at A, trailing along u. */
function attachedPlace(kind: CanopyKind, i: number, n: number, A: Vec3, u: Vec3, shape: CanopyShape, t: number): Placed {
  const sp = SPECS[kind];
  const [e1, e2] = basisAround(u);
  const psi = sp.azimuth + (2 * Math.PI * i) / n + WANDER_PSI * Math.sin((2 * Math.PI * t) / WANDER_PERIOD + phase(kind, 0, 2));
  const e = add(scale(e1, Math.cos(psi)), scale(e2, Math.sin(psi)));
  const ext = shape.extension;
  const riser = sp.riser * ext;
  const h = Math.sqrt(Math.max(0, sp.lines * sp.lines - shape.skirtR * shape.skirtR)) * ext;
  const wander = 1 + WANDER_RHO * Math.sin((2 * Math.PI * t) / (WANDER_PERIOD * (1 + 0.13 * i)) + phase(kind, i, 3));
  const rho = n === 1 ? 0 : sp.spread * (n === 2 ? shape.maxR : (2 * shape.maxR) / Math.sqrt(3)) * wander;
  const confluence = add(A, add(scale(u, riser), scale(e, sp.confluence * ext)));
  const target = add(A, add(scale(u, riser + h + shape.zMax), scale(e, rho)));
  const d = sub(target, confluence);
  const axis = length(d) > 1e-9 ? normalize(d) : u;
  return { skirt: add(confluence, scale(axis, h)), axis, confluence, attach: A };
}

/** A released canopy around its part's simulated point P: canopy up the air, lines and riser below. */
function releasedPlace(kind: CanopyKind, P: Vec3, u: Vec3, shape: CanopyShape): Placed {
  const sp = SPECS[kind];
  const h = Math.sqrt(Math.max(0, sp.lines * sp.lines - shape.skirtR * shape.skirtR));
  const skirt = sub(P, scale(u, shape.zMax));
  const confluence = sub(skirt, scale(u, h));
  return { skirt, axis: u, confluence, attach: sub(confluence, scale(u, sp.riser * RISER_SLACK)) };
}

/** The gore reference: the cluster's plane normal across the axis, turned by a fixed angle per canopy. */
function gorePlace(kind: CanopyKind, i: number, axis: Vec3): Vec3 {
  const [e1] = basisAround(axis);
  return rotateAbout(e1, axis, phase(kind, i, 4));
}

function canopy(id: string, kind: CanopyKind, i: number, p: Placed, shape: CanopyShape, torn: boolean, released: boolean): CanopyLook {
  return { id, kind, skirt: p.skirt, axis: p.axis, ref: gorePlace(kind, i, p.axis), profile: shape.profile, confluence: p.confluence, attach: p.attach, torn, released };
}

/** Index in its cluster from the physics' id (DROGUE-1 → 0). */
const indexOf = (id: string): number => Math.max(0, Number(id.split('-')[1] ?? 1) - 1);

/** The apex of a canopy (center of its vent). */
const apexOf = (c: CanopyLook): Vec3 => add(c.skirt, scale(c.axis, c.profile[c.profile.length - 1][1]));

/**
 * Everything the parachutes draw at the input's instant: each canopy with its place, axis, meridian,
 * lines and riser. Nothing before its mortar; a cut or broken one only while its jettisoned part
 * exists (and following it).
 */
export function parachuteLook(input: ParachuteInput): ParachuteLook {
  const { t, descent: ds, axis } = input;
  const out: CanopyLook[] = [];
  const u = trailDirection(input.vAir, input.up);
  const riserAt = scale(axis, RISER_STATION - CM_OUTLINE.center);
  const part = (id: string): ReleasedPart | undefined => input.parts.find((b) => b.id === id);

  // The cover's parachutes: mortar-deployed from the cover still on the capsule, they pull it away
  // once it is released ([FBC15]) and stay with it.
  if (t >= ds.mortarT) {
    const fbc = ds.fbcT !== null && t >= ds.fbcT ? part('FBC') : undefined;
    const onCapsule = ds.fbcT === null || t < ds.fbcT;
    if (onCapsule || fbc) {
      const A = onCapsule || !fbc ? scale(axis, FBC_TOP_STATION - CM_OUTLINE.center) : fbc.rel;
      const uf = onCapsule || !fbc ? u : trailDirection(fbc.vAir, fbc.up);
      const fill = clamp01((t - ds.mortarT) / INFLATE.FBCP);
      for (let i = 0; i < SPECS.FBCP.count; i++) {
        const shape = canopyShape('FBCP', fill, breathOf('FBCP', i, t));
        out.push(canopy(`FBCP-${i + 1}`, 'FBCP', i, attachedPlace('FBCP', i, SPECS.FBCP.count, A, uf, shape, t), shape, false, false));
      }
    }
  }

  for (const c of ds.chutes) {
    if (t < c.deployedAt) continue;
    const kind: CanopyKind = c.kind;
    const i = indexOf(c.id);
    const n = SPECS[kind].count;
    const breath = breathOf(kind, i, t);
    // The mains cut at the splashdown fall on the sea, lie on it and sink.
    if (input.sea && kind === 'MAIN' && c.status === 'cut' && c.endedAt === input.sea.splashT) {
      out.push(...mainOnWater(c.id, i, n, input.sea, t));
      continue;
    }
    let look: CanopyLook | null = null;
    if (c.status === 'open') {
      const shape = canopyShape(kind, chuteArea(c, t), breath);
      look = canopy(c.id, kind, i, attachedPlace(kind, i, n, riserAt, u, shape, t), shape, false, false);
    } else {
      const b = part(c.id);
      const ended = c.endedAt ?? c.deployedAt;
      if (b) {
        const area = chuteArea({ ...c, status: 'open' } as Chute, ended);
        const collapse = 1 - COLLAPSE * smooth01((t - ended) / COLLAPSE_TIME);
        const shape = canopyShape(kind, area, breath, collapse);
        const free = releasedPlace(kind, b.rel, trailDirection(b.vAir, b.up), shape);
        // From where it hung (as if still attached) to its part, so it does not jump.
        const hung = attachedPlace(kind, i, n, riserAt, u, shape, t);
        const w = smooth01((t - ended) / BLEND[c.kind]);
        const place: Placed = {
          skirt: lerp(hung.skirt, free.skirt, w),
          axis: normalize(lerp(hung.axis, free.axis, w)),
          confluence: lerp(hung.confluence, free.confluence, w),
          attach: lerp(hung.attach, free.attach, w),
        };
        look = canopy(c.id, kind, i, place, shape, c.status === 'broken', true);
      }
    }
    if (!look) continue;
    out.push(look);
    // Each main's pilot rides on its apex: full in a moment, limp once the main is fully open.
    if (kind === 'MAIN' && ds.mainT !== null && t >= ds.mainT) {
      const mainShape = canopyShape('MAIN', look.released ? CHUTES.MAIN.stages[2] : chuteArea(c, t));
      const limp = 1 - PILOT_LIMP * mainShape.open;
      const shape = canopyShape('PILOT', clamp01((t - ds.mainT) / INFLATE.PILOT), breathOf('PILOT', i, t), limp);
      const apex = apexOf(look);
      const place = attachedPlace('PILOT', 0, 1, apex, look.axis, shape, t);
      out.push(canopy(`PILOT-${i + 1}`, 'PILOT', i, place, shape, false, look.released));
    }
  }
  return { canopies: out };
}

/**
 * The mains cut at the splashdown ([CPAS26]: cut when the water is detected; they sank in under
 * 10 min and were not recovered). Drawing choices: each falls straight down from where it hung (no
 * wind, as in the physics), from the splashdown speed to the terminal speed of a main settling at
 * ~10 % of its open area (MAIN_BALLISTIC, ~4.6 m/s), collapsing as any released canopy, its lines and
 * riser going in BLEND.MAIN s from the capsule to hanging slack under it; when its skirt
 * reaches the water it spreads in `spread` s into a low crumpled dome (`radius` of its projected
 * radius, `height` tall) floating `float` m up, its lines and riser lying towards the capsule; it
 * starts to sink `sinkFor` s before its sink time (`sink`, one per main, all under 10 min) and is gone
 * after it.
 */
export const ON_WATER = { spread: 6, radius: 0.7, height: 0.8, float: 0.3, depth: 0.6, sink: [6 * 60, 7.5 * 60, 9 * 60], sinkFor: 90 } as const;
const MAIN_TERMINAL = Math.sqrt((2 * G0) / (SEA_LEVEL_DENSITY * MAIN_BALLISTIC)); // m/s
const MAIN_SETTLE = MAIN_TERMINAL / G0; // s

/** How far a main has fallen (m) `tau` s after its cut at `v0` m/s. */
export function mainFall(tau: number, v0: number): number {
  return MAIN_TERMINAL * tau + (v0 - MAIN_TERMINAL) * MAIN_SETTLE * (1 - Math.exp(-tau / MAIN_SETTLE));
}

/** Main `i` (and its pilot) cut at the splashdown, at MET t. */
function mainOnWater(id: string, i: number, n: number, sea: SeaInput, t: number): CanopyLook[] {
  const tau = t - sea.splashT;
  const sink = ON_WATER.sink[i % ON_WATER.sink.length];
  if (tau < 0 || tau >= sink) return [];
  const full = CHUTES.MAIN.stages[CHUTES.MAIN.stages.length - 1];
  const sp = SPECS.MAIN;
  const enuOf = (p: Vec3): [number, number, number] => [dot(p, sea.east), dot(p, sea.north), dot(p, sea.up)];
  const at = (e: number, nn: number, z: number): Vec3 => add(add(scale(sea.east, e), scale(sea.north, nn)), scale(sea.up, z));
  /** A point kept on or above the water. */
  const aboveWater = (p: Vec3, margin: number): Vec3 => {
    const [e, nn, z] = enuOf(p);
    const w = sea.height(e, nn) + margin;
    return z >= w ? p : at(e, nn, w);
  };
  // Where it hung at the splashdown: under the risers, straight up (the capsule was coming straight down).
  const hungShape = canopyShape('MAIN', full, breathOf('MAIN', i, sea.splashT));
  const hung = attachedPlace('MAIN', i, n, scale(sea.up, RISER_STATION - CM_OUTLINE.center), sea.up, hungShape, sea.splashT);
  const [e0, n0, z0] = enuOf(hung.skirt);
  // When its skirt reaches the sea level, by bisection on the monotonic fall.
  let lo = 0;
  let hi = 120;
  for (let k = 0; k < 40; k++) {
    const mid = 0.5 * (lo + hi);
    if (mainFall(mid, sea.speed) < z0) lo = mid;
    else hi = mid;
  }
  const landed = 0.5 * (lo + hi);
  const collapse = 1 - COLLAPSE * smooth01(tau / COLLAPSE_TIME);
  const falling = canopyShape('MAIN', full, breathOf('MAIN', i, t), collapse);
  const fallZ = z0 - mainFall(Math.min(tau, landed), sea.speed);
  const water = sea.height(e0, n0);
  const h = Math.sqrt(Math.max(0, sp.lines * sp.lines - falling.skirtR * falling.skirtR));
  let skirt = at(e0, n0, fallZ);
  let confluence = aboveWater(sub(skirt, scale(sea.up, h)), 0.05);
  let attach = aboveWater(sub(confluence, scale(sea.up, sp.riser * RISER_SLACK)), 0.05);
  // From where its lines and riser hung (converging on the capsule) to hanging slack under it.
  const free = smooth01(tau / BLEND.MAIN);
  confluence = lerp(hung.confluence, confluence, free);
  attach = lerp(hung.attach, attach, free);
  let profile: readonly Rz[] = falling.profile;
  if (tau > landed) {
    // Spread on the water, then sink.
    const w = smooth01((tau - landed) / ON_WATER.spread);
    const R = (ON_WATER.radius * sp.projected) / 2;
    const lying = meridian(0.92 * R, R, sp.vent, 0.3, ON_WATER.height);
    profile = falling.profile.map(([r, z], k) => [r + (lying[k][0] - r) * w, z + (lying[k][1] - z) * w] as Rz);
    const sinking = smooth01((tau - (sink - ON_WATER.sinkFor)) / ON_WATER.sinkFor);
    const floatZ = water + ON_WATER.float - (ON_WATER.float + ON_WATER.depth) * sinking;
    skirt = at(e0, n0, Math.max(fallZ, water) + (floatZ - Math.max(fallZ, water)) * w);
    // Lines and riser lying towards the capsule.
    const d = Math.hypot(e0, n0) || 1;
    const toward = (reach: number): Vec3 => at(e0 - (e0 / d) * reach, n0 - (n0 / d) * reach, 0);
    const lineEnd = toward(Math.min(0.8 * d, R + 6));
    const riserEnd = toward(Math.min(0.9 * d, R + 9));
    const onWater = (p: Vec3): Vec3 => {
      const [e, nn] = enuOf(p);
      return at(e, nn, sea.height(e, nn) + 0.05 - (ON_WATER.float + ON_WATER.depth) * sinking);
    };
    confluence = lerp(confluence, onWater(lineEnd), w);
    attach = lerp(attach, onWater(riserEnd), w);
  }
  const main: CanopyLook = { id, kind: 'MAIN', skirt, axis: sea.up, ref: gorePlace('MAIN', i, sea.up), profile, confluence, attach, torn: false, released: true };
  const out = [main];
  // Its pilot rides on the apex until the main lies on the water.
  if (tau <= landed) {
    const shape = canopyShape('PILOT', 1, breathOf('PILOT', i, t), 1 - PILOT_LIMP);
    out.push(canopy(`PILOT-${i + 1}`, 'PILOT', i, attachedPlace('PILOT', 0, 1, apexOf(main), sea.up, shape, t), shape, false, true));
  }
  return out;
}

/**
 * Axis (unit) of the jettisoned forward bay cover at MET t: from the capsule's axis when it went
 * (`dir`) towards its parachutes (`u`, against its air velocity), over FBC_TURN s.
 */
export function towedAxis(dir: Vec3, u: Vec3, since: number, t: number): Vec3 {
  const k = smooth01((t - since) / FBC_TURN);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(dir, u))));
  if (angle < 1e-6 || k <= 0) return dir;
  const n = cross(dir, u);
  if (length(n) < 1e-9) return k >= 1 ? u : dir;
  return normalize(rotateAbout(dir, normalize(n), angle * k));
}

/**
 * How much of the descent the spacecraft camera frames (m along the risers): the cover's parachutes,
 * the drogues or the mains with their pilots, and nothing afloat. Drawing choice.
 */
export function descentSpan(ds: DescentState | null, t: number): number {
  if (!ds || ds.fixed || t < ds.mortarT) return 0;
  if (ds.mainT !== null && t >= ds.mainT) return 90;
  if (ds.drogueT !== null && t >= ds.drogueT) return 36;
  return 34;
}

// ---------- Drawing ----------

export interface ParachuteColors {
  /** --c-chute-orange, --c-chute-white, --c-chute-drogue, --c-chute-line. */
  readonly orange: string;
  readonly white: string;
  readonly drogue: string;
  readonly line: string;
}

/** A band of the canopy between two fractions of the meridian (skirt 0, vent 1), and what it is. */
interface Band {
  readonly s0: number;
  readonly s1: number;
  readonly kind: 'stripe' | 'checker' | 'window' | 'crown' | 'ribbon';
  /** Row index (the checker alternates by row). */
  readonly row?: number;
}

/**
 * The fabric of each kind (drawing choices from the photos, no published drawing). The mains
 * (main-parachutes.jpg, ocean-splash.jpg): ~20 radial stripes of ~4 gores, orange and white; a white
 * checker by the skirt; a white row near the crown; ~10 square windows of ~1 m at about a third of
 * the height (holes); the gaps between the ringsail's rings (holes: they show the sky from below and
 * the sea from above, as in the photos). The drogues (drogue-parachute.jpg): light ribbons with gaps.
 * The pilots and the cover's parachutes: white, with a few gaps.
 */
const BANDS: Readonly<Record<CanopyKind, readonly Band[]>> = (() => {
  const main: Band[] = [
    { s0: 0, s1: 0.07, kind: 'checker', row: 0 },
    { s0: 0.07, s1: 0.14, kind: 'checker', row: 1 },
    { s0: 0.14, s1: 0.22, kind: 'stripe' },
    { s0: 0.22, s1: 0.27, kind: 'window' },
    { s0: 0.27, s1: 0.3, kind: 'stripe' },
  ];
  // Rings with a 1 % gap between them.
  for (const s of [0.3, 0.4, 0.5, 0.6, 0.7]) main.push({ s0: s + 0.01, s1: s + 0.1, kind: 'stripe' });
  main.push({ s0: 0.8, s1: 0.87, kind: 'crown' }, { s0: 0.87, s1: 1, kind: 'stripe' });
  const ribbons = (pitch: number, ribbon: number, top: number): Band[] => {
    const out: Band[] = [];
    for (let s = 0; s + ribbon <= top + 1e-9; s += pitch) out.push({ s0: s, s1: s + ribbon, kind: 'ribbon' });
    out.push({ s0: top, s1: 1, kind: 'ribbon' });
    return out;
  };
  return { MAIN: main, DROGUE: ribbons(0.08, 0.055, 0.88), FBCP: ribbons(0.2, 0.15, 0.8), PILOT: ribbons(0.25, 0.19, 0.75) };
})();

/** Windows: one gore in eight (10 on the mains). A rip: a sector of the gores from the skirt up. */
const WINDOW_EVERY = 8;
const RIP = { from: 0.08, to: 0.3, top: 0.85 } as const;

/**
 * Lines: very transparent (a drogue's 24 lines at LINE_ALPHA; with more lines each one fainter, so a
 * reefed main's 80 bundled lines do not read as a solid band); risers: the line color mixed with
 * black, more opaque. Drawing choices.
 */
const LINE_ALPHA = 0.22;
const lineAlpha = (gores: number): number => Math.min(0.25, LINE_ALPHA * Math.sqrt(24 / gores));
const RISER_ALPHA = 0.65;
const RISER_DARKEN = 0.4;

const M_TO_SCENE = KM_TO_SCENE / 1000;

/** sRGB components (0–1) of a hex color. */
const srgb = (hex: string): [number, number, number] => {
  const c = new THREE.Color(hex);
  const o = { r: 0, g: 0, b: 0 };
  c.getRGB(o, THREE.SRGBColorSpace);
  return [o.r, o.g, o.b];
};
/** Mixes sRGB `a` with `b` (fraction f), as the palette's derived tones do. */
const mixRgb = (a: readonly number[], b: readonly number[], f: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * f,
  a[1] + (b[1] - a[1]) * f,
  a[2] + (b[2] - a[2]) * f,
];
const BLACK = [0, 0, 0] as const;

interface CanopyMesh {
  readonly mesh: THREE.Mesh;
  readonly key: string;
  /** Per vertex: gore seam index (0…gores) and meridian sample index. */
  readonly vg: Uint16Array;
  readonly vk: Uint16Array;
  /** The meridian fractions the vertices sit on. */
  readonly samples: readonly number[];
}

/** Topology and colors of one canopy (its fabric), built once per kind and rip. */
function buildCanopyMesh(kind: CanopyKind, torn: boolean, colors: ParachuteColors, material: THREE.Material, seed: number): CanopyMesh {
  const sp = SPECS[kind];
  const G = sp.gores;
  const bands = BANDS[kind];
  const samples = [...new Set(bands.flatMap((b) => [b.s0, b.s1]))].sort((a, b) => a - b);
  const kOf = (s: number): number => samples.indexOf(s);
  const orange = srgb(colors.orange);
  const white = srgb(colors.white);
  const drogue = srgb(colors.drogue);
  const vg: number[] = [];
  const vk: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const ripFrom = Math.round(RIP.from * G);
  const ripTo = Math.round(RIP.to * G);
  for (const band of bands) {
    for (let g = 0; g < G; g++) {
      if (torn && g >= ripFrom && g < ripTo && band.s1 <= RIP.top) continue;
      if (band.kind === 'window' && g % WINDOW_EVERY === 3) continue;
      const stripeOrange = Math.floor(g / 4) % 2 === 0;
      let base: readonly number[];
      if (kind === 'DROGUE') base = drogue;
      else if (kind !== 'MAIN') base = white;
      else if (band.kind === 'crown') base = white;
      else if (band.kind === 'checker') base = (g + (band.row ?? 0)) % 2 === 0 ? white : orange;
      else base = stripeOrange ? orange : white;
      // Panels a few percent apart (mixed with black), so the grid of panels shows.
      const c = mixRgb(base, BLACK, 0.06 * hash3(seed, g, Math.round(band.s0 * 1000)));
      const lin = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
      const k0 = kOf(band.s0);
      const k1 = kOf(band.s1);
      const v0 = vg.length;
      for (const [gg, kk] of [
        [g, k0],
        [g + 1, k0],
        [g + 1, k1],
        [g, k1],
      ]) {
        vg.push(gg);
        vk.push(kk);
        col.push(lin.r, lin.g, lin.b);
      }
      index.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vg.length * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vg.length * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  geo.setIndex(index);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return { mesh, key: `${kind}|${torn}`, vg: Uint16Array.from(vg), vk: Uint16Array.from(vk), samples };
}

/** The meridian resampled at fractions of its length: r, z and their derivatives along it. */
function resample(profile: readonly Rz[], samples: readonly number[]): { r: Float64Array; z: Float64Array; dr: Float64Array; dz: Float64Array } {
  const cum = [0];
  for (let i = 1; i < profile.length; i++) cum.push(cum[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
  const total = cum[cum.length - 1] || 1;
  const n = samples.length;
  const r = new Float64Array(n);
  const z = new Float64Array(n);
  const dr = new Float64Array(n);
  const dz = new Float64Array(n);
  let j = 1;
  for (let k = 0; k < n; k++) {
    const l = samples[k] * total;
    while (j < profile.length - 1 && cum[j] < l) j++;
    const seg = cum[j] - cum[j - 1] || 1;
    const f = Math.min(1, Math.max(0, (l - cum[j - 1]) / seg));
    r[k] = profile[j - 1][0] + (profile[j][0] - profile[j - 1][0]) * f;
    z[k] = profile[j - 1][1] + (profile[j][1] - profile[j - 1][1]) * f;
    dr[k] = (profile[j][0] - profile[j - 1][0]) / seg;
    dz[k] = (profile[j][1] - profile[j - 1][1]) / seg;
  }
  return { r, z, dr, dz };
}

export interface Parachutes {
  /** Canopies and lines, for the spacecraft's scene (its own lights and precise pass). */
  readonly group: THREE.Group;
  /**
   * Draws a look (null: nothing). `center` is the capsule's center in scene units; `angle` turns
   * inertial axes into the drawing frame (0 in the 3D view).
   */
  update(look: ParachuteLook | null, place: { readonly center: THREE.Vector3; readonly angle: number }): void;
  dispose(): void;
}

export function createParachutes(colors: ParachuteColors): Parachutes {
  const group = new THREE.Group();
  group.visible = false;
  // Fabric: matte, both sides (the inside shows through the gaps and from below).
  const fabric = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.88, metalness: 0 });
  const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  const meshes = new Map<string, CanopyMesh>();
  const lineColor = srgb(colors.line);
  const riserColor = mixRgb(lineColor, BLACK, RISER_DARKEN);
  const lineLin = new THREE.Color().setRGB(lineColor[0], lineColor[1], lineColor[2], THREE.SRGBColorSpace);
  const riserLin = new THREE.Color().setRGB(riserColor[0], riserColor[1], riserColor[2], THREE.SRGBColorSpace);
  let lineCapacity = 0;
  const lineGeo = new THREE.BufferGeometry();
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false;
  group.add(lines);
  const ensureLines = (segments: number): void => {
    if (segments <= lineCapacity) return;
    lineCapacity = Math.max(512, Math.ceil(segments * 1.5));
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(lineCapacity * 6), 3));
    lineGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(lineCapacity * 8), 4));
  };
  // Trig of each gore seam, per gore count.
  const trig = new Map<number, { cos: Float64Array; sin: Float64Array }>();
  const trigOf = (G: number): { cos: Float64Array; sin: Float64Array } => {
    let t = trig.get(G);
    if (!t) {
      t = { cos: new Float64Array(G + 1), sin: new Float64Array(G + 1) };
      for (let g = 0; g <= G; g++) {
        t.cos[g] = Math.cos((2 * Math.PI * g) / G);
        t.sin[g] = Math.sin((2 * Math.PI * g) / G);
      }
      trig.set(G, t);
    }
    return t;
  };

  return {
    group,
    update(look, place) {
      if (!look || look.canopies.length === 0) {
        group.visible = false;
        return;
      }
      group.visible = true;
      group.position.copy(place.center);
      group.rotation.set(0, 0, -place.angle);
      group.scale.setScalar(M_TO_SCENE);
      const used = new Set<string>();
      let segments = 0;
      for (const c of look.canopies) segments += SPECS[c.kind].gores + 1;
      ensureLines(segments);
      const lp = lineGeo.attributes.position as THREE.BufferAttribute;
      const lc = lineGeo.attributes.color as THREE.BufferAttribute;
      let li = 0;
      const pushLine = (a: Vec3, b: Vec3, color: THREE.Color, alpha: number): void => {
        lp.setXYZ(2 * li, a.x, a.y, a.z);
        lp.setXYZ(2 * li + 1, b.x, b.y, b.z);
        lc.setXYZW(2 * li, color.r, color.g, color.b, alpha);
        lc.setXYZW(2 * li + 1, color.r, color.g, color.b, alpha);
        li++;
      };
      for (const c of look.canopies) {
        used.add(c.id);
        let m = meshes.get(c.id);
        const key = `${c.kind}|${c.torn}`;
        if (!m || m.key !== key) {
          if (m) {
            group.remove(m.mesh);
            m.mesh.geometry.dispose();
          }
          m = buildCanopyMesh(c.kind, c.torn, colors, fabric, KIND_INDEX[c.kind] * 16 + indexOf(c.id));
          meshes.set(c.id, m);
          group.add(m.mesh);
        }
        m.mesh.visible = true;
        const G = SPECS[c.kind].gores;
        const { cos, sin } = trigOf(G);
        const bin = cross(c.axis, c.ref);
        const rs = resample(c.profile, m.samples);
        const pos = m.mesh.geometry.attributes.position as THREE.BufferAttribute;
        const nor = m.mesh.geometry.attributes.normal as THREE.BufferAttribute;
        for (let v = 0; v < m.vg.length; v++) {
          const g = m.vg[v];
          const k = m.vk[v];
          const rx = c.ref.x * cos[g] + bin.x * sin[g];
          const ry = c.ref.y * cos[g] + bin.y * sin[g];
          const rz = c.ref.z * cos[g] + bin.z * sin[g];
          const r = rs.r[k];
          const z = rs.z[k];
          pos.setXYZ(v, c.skirt.x + c.axis.x * z + rx * r, c.skirt.y + c.axis.y * z + ry * r, c.skirt.z + c.axis.z * z + rz * r);
          // Outward normal of the surface of revolution: (radial · dz − axis · dr).
          let nx = rx * rs.dz[k] - c.axis.x * rs.dr[k];
          let ny = ry * rs.dz[k] - c.axis.y * rs.dr[k];
          let nz = rz * rs.dz[k] - c.axis.z * rs.dr[k];
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl;
          ny /= nl;
          nz /= nl;
          nor.setXYZ(v, nx, ny, nz);
        }
        pos.needsUpdate = true;
        nor.needsUpdate = true;
        // Riser, and one suspension line per gore seam to the skirt.
        pushLine(c.attach, c.confluence, riserLin, RISER_ALPHA);
        const skirtR = c.profile[0][0];
        for (let g = 0; g < G; g++) {
          const p = add(c.skirt, add(scale(c.ref, skirtR * cos[g]), scale(bin, skirtR * sin[g])));
          pushLine(c.confluence, p, lineLin, lineAlpha(G));
        }
      }
      lp.needsUpdate = true;
      lc.needsUpdate = true;
      lineGeo.setDrawRange(0, li * 2);
      for (const [id, m] of meshes) if (!used.has(id)) m.mesh.visible = false;
    },
    dispose() {
      for (const m of meshes.values()) m.mesh.geometry.dispose();
      lineGeo.dispose();
      fabric.dispose();
      lineMat.dispose();
    },
  };
}
