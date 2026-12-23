import * as THREE from 'three';
import { sunDirection } from '../sim/bodies';
import { EARTH_ROTATION_IN_PLANE, R_EARTH, SEA_STATE, SEA_WIND } from '../sim/constants';
import { earthFixedPoint } from '../sim/descent';
import { Vec3, cross, dot, length, normalize, rotateZ, scale, sub, vec3 } from '../sim/math/vec3';
import { landingTargetAngle } from '../sim/mission/entryForecast';
import { SimState, ephemerisOf } from '../sim/state';
import { G0 } from '../sim/vehicle';
import { type SurfaceLayout, earthGeoMatrix } from './bodies';
import { hash3 } from './pad';
import { surfacePoint } from './padGround';

/*
 * The sea at the splashdown in the 3D view (stage 7 of the entry plan, §4.2 and §4.6).
 *
 * Like the pad's ground (padGround.ts), a mesh of its own in meters, in the east-north-up frame of a
 * point on the sea-level sphere and with its own floating origin: the splashdown point (afloat) or the
 * predicted one. Earth's polar mesh is recentered there while the camera is near (bodies.ts), with a
 * hole the patch fills; the patch fades into Earth's texture at its edge, as the ground does.
 *
 * The waves are deterministic Gerstner waves, a pure function of the MET: the sea of the day off San
 * Diego [NDBC] (a long swell from the southwest under a weak local sea), and wind ripples that only
 * shade (normals). The physics has no waves: the capsule afloat stays at its Earth-fixed point, and
 * the drawing makes it ride them (splash.ts). The wave field is anchored to the landing target, not to
 * the patch, so moving the patch's center (from the predicted point to the real one) does not move
 * the waves.
 */

/** Earth's radius in meters. */
const R_M = R_EARTH * 1000;
const deg = Math.PI / 180;

/**
 * Radius of the sea patch (m). Drawing choice: from the splashdown camera, 10 m above the water, the
 * horizon is 11.3 km away (the plan said 5 km, which was the pad camera's horizon from 2 m).
 */
export const OCEAN_RADIUS_M = 12000;
const OCEAN_SECTORS = 256;
/** The patch reaches past the circle Earth discards (m), and a skirt hangs from its edge (m): as the pad's ground. */
const OCEAN_OVERLAP_M = 10;
const OCEAN_SKIRT_M = 50;
/** The patch's colors fade into Earth's texel between these distances from its center (m). */
export const OCEAN_FADE = { from: 9000, to: OCEAN_RADIUS_M } as const;
/**
 * Earth's mesh is recentered on the sea (and the patch drawn) while the camera is closer than this to
 * the patch's center (km); otherwise it stays centered on the pad.
 */
export const SEA_NEAR_KM = 50;

// ---------- Waves ----------

export type WaveKind = 'swell' | 'sea' | 'ripple';

export interface Wave {
  readonly kind: WaveKind;
  /** Period (s), angular frequency (rad/s) and deep-water wavenumber (rad/m: ω²/g). */
  readonly period: number;
  readonly omega: number;
  readonly k: number;
  /** Amplitude (m). */
  readonly amp: number;
  /** Where it comes from (degrees from north, east positive) and the unit vector it travels along (east, north). */
  readonly fromDeg: number;
  readonly dirE: number;
  readonly dirN: number;
  /** Fixed phase (rad). */
  readonly phase: number;
}

interface WaveSpec {
  readonly period: number;
  readonly fromDeg: number;
  /** Share of its group's energy. */
  readonly share: number;
}

/**
 * The sea of the day [NDBC]: significant height 1.16 m, dominant period 17.4 s from 221°, mean period
 * 9.5 s. Drawing choices, from those figures:
 * - the swell, three components around the dominant one (17.4 s from 221°, and 16 s from 210° and 19 s
 *   from 229°; buoy 46232 saw 16.7 s from 206°);
 * - the local sea, five components of 8.5 to 4.2 s, from 228° to the wind's 256°;
 * - how the energy splits between them is not chosen: it is solved so the mean period comes out at the
 *   buoy's 9.5 s (with these shapes, 64 % in the swell), and the total gives the buoy's 1.16 m.
 */
const SWELL: readonly WaveSpec[] = [
  { period: SEA_STATE.peakPeriod, fromDeg: SEA_STATE.fromDeg, share: 0.5 },
  { period: 16, fromDeg: SEA_STATE.fromDeg - 11, share: 0.3 },
  { period: 19, fromDeg: SEA_STATE.fromDeg + 8, share: 0.2 },
];
const SEA: readonly WaveSpec[] = [
  { period: 8.5, fromDeg: 235, share: 0.35 },
  { period: 7, fromDeg: 245, share: 0.25 },
  { period: 6, fromDeg: 228, share: 0.2 },
  { period: 5, fromDeg: 252, share: 0.12 },
  { period: 4.2, fromDeg: SEA_WIND.fromDeg, share: 0.08 },
];
/**
 * Wind ripples, only in the shading: a Pierson–Moskowitz sea for the buoy's wind (from memory,
 * unverified: Hs = 0.21·U²/g and a peak at ω = 0.877·g/U, so 0.13 m and 1.8 s for 2.5 m/s), in six
 * components around its peak and its direction (drawing choice). They are left out of the buoy's
 * figures: its spectrum does not reach periods this short.
 */
const RIPPLE_HS = (0.21 * SEA_WIND.speed ** 2) / G0;
const RIPPLE_TP = (2 * Math.PI * SEA_WIND.speed) / (0.877 * G0);
const RIPPLE: readonly WaveSpec[] = [
  { period: 0.66 * RIPPLE_TP, fromDeg: SEA_WIND.fromDeg - 35, share: 0.1 },
  { period: 0.82 * RIPPLE_TP, fromDeg: SEA_WIND.fromDeg + 20, share: 0.2 },
  { period: RIPPLE_TP, fromDeg: SEA_WIND.fromDeg - 10, share: 0.25 },
  { period: 1.2 * RIPPLE_TP, fromDeg: SEA_WIND.fromDeg + 30, share: 0.2 },
  { period: 1.48 * RIPPLE_TP, fromDeg: SEA_WIND.fromDeg + 5, share: 0.15 },
  { period: 1.8 * RIPPLE_TP, fromDeg: SEA_WIND.fromDeg - 25, share: 0.1 },
];

const omegaOf = (period: number): number => (2 * Math.PI) / period;

/** Energy-weighted ω² of a group (shares normalized). */
function meanOmega2(group: readonly WaveSpec[]): number {
  const total = group.reduce((a, w) => a + w.share, 0);
  return group.reduce((a, w) => a + (w.share / total) * omegaOf(w.period) ** 2, 0);
}

/** Fraction of the energy in the swell, so the zero-crossing period (2π·√(m0/m2)) is the buoy's mean period. */
export const SWELL_FRACTION = (() => {
  const target = omegaOf(SEA_STATE.meanPeriod) ** 2;
  const swell = meanOmega2(SWELL);
  const sea = meanOmega2(SEA);
  return (sea - target) / (sea - swell);
})();

function makeGroup(kind: WaveKind, group: readonly WaveSpec[], m0: number, first: number): Wave[] {
  const total = group.reduce((a, w) => a + w.share, 0);
  return group.map((w, i) => {
    const omega = omegaOf(w.period);
    const travel = (w.fromDeg + 180) * deg;
    return {
      kind,
      period: w.period,
      omega,
      k: (omega * omega) / G0,
      // A sinusoid of amplitude a carries a²/2 of the variance m0 = (Hs/4)².
      amp: Math.sqrt((2 * m0 * w.share) / total),
      fromDeg: w.fromDeg,
      dirE: Math.sin(travel),
      dirN: Math.cos(travel),
      phase: 2 * Math.PI * hash3(first + i, 31, 7),
    };
  });
}

/** All the components: swell and sea (geometry and shading), then the ripples (shading only). */
export const WAVES: readonly Wave[] = (() => {
  const m0 = (SEA_STATE.hs / 4) ** 2;
  return [
    ...makeGroup('swell', SWELL, m0 * SWELL_FRACTION, 0),
    ...makeGroup('sea', SEA, m0 * (1 - SWELL_FRACTION), SWELL.length),
    ...makeGroup('ripple', RIPPLE, (RIPPLE_HS / 4) ** 2, SWELL.length + SEA.length),
  ];
})();
/** The components that move the surface (swell and sea). */
export const GEOMETRY_WAVES: readonly Wave[] = WAVES.filter((w) => w.kind !== 'ripple');

/**
 * Where each kind moves the surface, by distance from the patch's center (m): the swell everywhere
 * near (fading out from 3 to 7 km, where the rings are too far apart for it), the local sea only around
 * the capsule (its wavelengths, 27–113 m, need the fine rings there). Beyond, they only shade.
 * Drawing choices.
 */
export const WAVE_REACH: Readonly<Record<'swell' | 'sea', { full: number; none: number }>> = {
  swell: { full: 3000, none: 7000 },
  sea: { full: 150, none: 400 },
};

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** How much a component moves the surface at `r` m from the patch's center (0–1). */
export function waveMask(kind: WaveKind, r: number): number {
  if (kind === 'ripple') return 0;
  const reach = WAVE_REACH[kind];
  return 1 - smoothstep(reach.full, reach.none, r);
}

/** Figures of the drawn sea (swell and sea): significant height, zero-crossing and peak periods, peak direction. */
export function seaStats(waves: readonly Wave[] = GEOMETRY_WAVES): { hs: number; tz: number; tp: number; fromDeg: number } {
  let m0 = 0;
  let m2 = 0;
  let peak = waves[0];
  for (const w of waves) {
    m0 += (w.amp * w.amp) / 2;
    m2 += ((w.amp * w.amp) / 2) * w.omega * w.omega;
    if (w.amp > peak.amp) peak = w;
  }
  return { hs: 4 * Math.sqrt(m0), tz: 2 * Math.PI * Math.sqrt(m0 / m2), tp: peak.period, fromDeg: peak.fromDeg };
}

/**
 * Phase of each component at MET `t` for a patch whose center lies `offset` (east, north m) from the
 * wave field's origin, reduced to [0, 2π) in double precision: θ = k·d·(p + offset) + φ − ωt, and the
 * shaders only add k·d·p (p in patch meters, which float32 keeps to a fraction of a millimeter).
 */
export function wavePhases(t: number, offset: readonly [number, number], out: Float32Array = new Float32Array(WAVES.length)): Float32Array {
  const twoPi = 2 * Math.PI;
  WAVES.forEach((w, i) => {
    const th = w.k * (w.dirE * offset[0] + w.dirN * offset[1]) + w.phase - w.omega * t;
    out[i] = th - twoPi * Math.floor(th / twoPi);
  });
  return out;
}

export interface SeaSample {
  /** Height of the water above the sea-level sphere (m) and its slope (dη/d east, dη/d north). */
  readonly height: number;
  readonly slopeE: number;
  readonly slopeN: number;
}

/**
 * The water at patch point (east, north) m, with the phases of `wavePhases`: the Gerstner surface (it
 * also moves the water sideways, so the point under (east, north) is found by two fixed-point steps),
 * as the vertex shader draws it.
 */
export function seaSurface(east: number, north: number, phases: ArrayLike<number>): SeaSample {
  let px = east;
  let py = north;
  for (let iter = 0; iter < 2; iter++) {
    let dx = 0;
    let dy = 0;
    const r = Math.hypot(px, py);
    GEOMETRY_WAVES.forEach((w, i) => {
      const m = waveMask(w.kind, r);
      if (m === 0) return;
      const s = Math.sin(w.k * (w.dirE * px + w.dirN * py) + phases[i]);
      dx -= m * w.amp * w.dirE * s;
      dy -= m * w.amp * w.dirN * s;
    });
    px = east - dx;
    py = north - dy;
  }
  let height = 0;
  let slopeE = 0;
  let slopeN = 0;
  const r = Math.hypot(px, py);
  GEOMETRY_WAVES.forEach((w, i) => {
    const m = waveMask(w.kind, r);
    if (m === 0) return;
    const th = w.k * (w.dirE * px + w.dirN * py) + phases[i];
    height += m * w.amp * Math.cos(th);
    const s = m * w.amp * w.k * Math.sin(th);
    slopeE -= s * w.dirE;
    slopeN -= s * w.dirN;
  });
  return { height, slopeE, slopeN };
}

/**
 * Mean-square slope of a sea under a 2.5 m/s wind (Cox and Munk, 1954, from memory, unverified:
 * 0.003 + 0.00512·U). What the drawn components resolve on a pixel shades it; the rest goes to the
 * roughness of the sun's glint (drawing choice).
 */
const SEA_SLOPE2 = 0.003 + 0.00512 * SEA_WIND.speed;
/** Least roughness slope variance left to the glint (drawing choice). */
const MIN_SLOPE2 = 0.002;

const num = (x: number): string => {
  const s = x.toPrecision(9);
  return /[.eE]/.test(s) ? s : `${s}.0`;
};

/** GLSL: `vec3 oceanDisplace(vec2 p)` (east, north, up m) and the phases' uniform. */
function displaceGlsl(): string {
  const lines = GEOMETRY_WAVES.map((w, i) => {
    const m = w.kind === 'swell' ? 'mSwell' : 'mSea';
    return `  th = ${num(w.k * w.dirE)} * p.x + ${num(w.k * w.dirN)} * p.y + uWavePhase[${i}];
  d += ${m} * vec3(${num(-w.amp * w.dirE)} * sin(th), ${num(-w.amp * w.dirN)} * sin(th), ${num(w.amp)} * cos(th));`;
  });
  return `
uniform float uWavePhase[${WAVES.length}];
vec3 oceanDisplace(vec2 p) {
  float r = length(p);
  float mSwell = 1.0 - smoothstep(${num(WAVE_REACH.swell.full)}, ${num(WAVE_REACH.swell.none)}, r);
  float mSea = 1.0 - smoothstep(${num(WAVE_REACH.sea.full)}, ${num(WAVE_REACH.sea.none)}, r);
  vec3 d = vec3(0.0);
  float th;
${lines.join('\n')}
  return d;
}`;
}
export const OCEAN_DISPLACE_GLSL = displaceGlsl();

/**
 * Fragment GLSL that runs where Earth's texel is ready (bodies.ts, `SurfaceLayout.apply`), with the
 * patch's east-north position `vGroundEN` (m, undisplaced): the waves' normal (every component, each
 * fading out as the pixel grows past its wavelength, so they do not alias), the glint's roughness, and
 * the sea's color, which follows the viewing angle between the photos' three blues (the sky they
 * reflect) and Earth's own texel from above, and fades into Earth's texel at the patch's edge.
 */
function fragmentGlsl(): { head: string; apply: string } {
  const lines = WAVES.map((w, i) => {
    const lambda = (2 * Math.PI) / w.k;
    const ak = w.amp * w.k;
    return `    lod = 1.0 - smoothstep(${num(lambda / 6)}, ${num(lambda / 2)}, fp);
    th = ${num(w.k * w.dirE)} * p.x + ${num(w.k * w.dirN)} * p.y + uWavePhase[${i}];
    s = lod * sin(th);
    n.x += ${num(ak * w.dirE)} * s;
    n.y += ${num(ak * w.dirN)} * s;
    n.z -= lod * ${num(ak)} * cos(th);
    resolved += lod * lod * ${num((ak * ak) / 2)};`;
  });
  return {
    head: `
varying vec3 vOceanE;
varying vec3 vOceanN;
varying vec3 vOceanU;
uniform float uWavePhase[${WAVES.length}];
uniform vec3 uSeaHorizon;
uniform vec3 uSeaFront;
uniform vec3 uSeaNear;
vec3 oceanN = vec3(0.0, 0.0, 1.0);
float oceanRough = 0.3;`,
    apply: `
  {
    vec2 p = vGroundEN;
    float fp = length(fwidth(p));
    // The sphere's own curvature, then each wave's tilt (Gerstner normal at the undisplaced point).
    vec3 n = vec3(p / ${num(R_M)}, 1.0);
    float resolved = 0.0;
    float lod;
    float th;
    float s;
${lines.join('\n')}
    vec3 nu = normalize(n);
    oceanN = normalize(nu.x * vOceanE + nu.y * vOceanN + nu.z * vOceanU);
    oceanRough = pow(max(${num(SEA_SLOPE2)} - resolved, ${num(MIN_SLOPE2)}), 0.25);
    float nv = clamp(dot(oceanN, normalize(vViewPosition)), 0.0, 1.0);
    vec3 sea = mix(uSeaHorizon, uSeaFront, smoothstep(0.0, 0.03, nv));
    sea = mix(sea, uSeaNear, smoothstep(0.03, 0.35, nv));
    sea = mix(sea, geoTexel.rgb, smoothstep(0.35, 0.8, nv));
    float oceanW = 1.0 - smoothstep(${num(OCEAN_FADE.from)}, ${num(OCEAN_FADE.to)}, length(p));
    geoTexel.rgb = mix(geoTexel.rgb, sea, oceanW);
    oceanRough = mix(roughness, oceanRough, oceanW);
  }`,
  };
}

export interface OceanColors {
  /** --c-sea-horizon, --c-sea-front, --c-sea-near. */
  readonly horizon: string;
  readonly front: string;
  readonly near: string;
}

export interface OceanLayout {
  /** What the sea's material (bodies.ts) adds to Earth's: waves, color, glint. */
  readonly surface: SurfaceLayout;
  /** The phases' uniform, shared by the color and the depth materials. */
  readonly phases: { value: Float32Array };
}

/** The sea's layout for its material (passed to createBodies, which makes the material). */
export function createOceanLayout(colors: OceanColors): OceanLayout {
  const phases = { value: new Float32Array(WAVES.length) };
  const frag = fragmentGlsl();
  return {
    phases,
    surface: {
      key: 'ocean',
      uniforms: {
        uWavePhase: phases,
        uSeaHorizon: { value: new THREE.Color(colors.horizon) },
        uSeaFront: { value: new THREE.Color(colors.front) },
        uSeaNear: { value: new THREE.Color(colors.near) },
      },
      vertexHead: `${OCEAN_DISPLACE_GLSL}
varying vec3 vOceanE;
varying vec3 vOceanN;
varying vec3 vOceanU;`,
      vertex: `
  transformed += oceanDisplace(position.xy);
  vOceanE = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
  vOceanN = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
  vOceanU = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`,
      head: frag.head,
      apply: frag.apply,
      roughness: 'roughnessFactor = oceanRough;',
      normal: 'normal = oceanN;',
    },
  };
}

// ---------- Where the sea is ----------

/** East, north and up of a point on the sphere, in the local axes of Earth's mesh (bodies.ts). */
export interface SeaFrame {
  readonly east: Vec3;
  readonly north: Vec3;
  readonly up: Vec3;
}

/** The geographic north pole in the local axes of Earth's mesh (the third row of `earthGeoMatrix`). */
const NORTH_POLE: Vec3 = (() => {
  const e = earthGeoMatrix().elements;
  return normalize(vec3(e[2], e[5], e[8]));
})();

/** East, north and up at the point `c` (a direction in the local axes of Earth's mesh). */
export function seaFrame(c: Vec3): SeaFrame {
  const up = normalize(c);
  const north = normalize(sub(NORTH_POLE, scale(up, dot(NORTH_POLE, up))));
  return { east: cross(north, up), north, up };
}

/**
 * Center of the sea patch, a direction in the local axes of Earth's mesh (Earth-fixed): the
 * splashdown point afloat; before it, the predicted one (the return's forecast, with the UI) or the
 * landing target, on the capsule's ground track. Nothing before the CM/SM separation.
 */
export function seaCenter(s: SimState): Vec3 | null {
  if (!s.vehicle.cmSeparated) return null;
  const ds = s.descent;
  if (ds?.fixed) return normalize(ds.fixed);
  const angle = s.entryForecast?.splashAngle ?? landingTargetAngle(s);
  if (angle === null) return null;
  // The ground track's small departure from the model's plane, from where the capsule is now.
  const z = earthFixedPoint(sub(s.ship.r, ephemerisOf(s).earth(s.t).r), s.t).z / R_EARTH;
  const c = Math.sqrt(Math.max(0, 1 - z * z));
  return vec3(-Math.sin(angle) * c, Math.cos(angle) * c, z);
}

/** The wave field's origin: the landing target on the model's plane (fixed for the session). */
export function waveOrigin(s: SimState): Vec3 | null {
  const angle = landingTargetAngle(s);
  return angle === null ? null : vec3(-Math.sin(angle), Math.cos(angle), 0);
}

/** Where the patch centered on `c` lies in the wave field anchored at `origin` (east, north m). */
export function waveOffset(c: Vec3, origin: Vec3 | null): [number, number] {
  if (!origin) return [0, 0];
  const f = seaFrame(origin);
  return [R_M * dot(c, f.east), R_M * dot(c, f.north)];
}

/**
 * Where Earth's mesh has its pole: on the sea (and the patch drawn) while the camera is within
 * SEA_NEAR_KM of the patch's center, on the pad otherwise. `camera` is the camera's position from
 * Earth's center in the local axes of Earth's mesh (km).
 */
export function earthMeshPole(center: Vec3 | null, camera: Vec3): { pole: Vec3; sea: boolean } {
  if (center && length(sub(camera, scale(center, R_EARTH))) < SEA_NEAR_KM) return { pole: center, sea: true };
  return { pole: vec3(0, 1, 0), sea: false };
}

// ---------- The splashdown camera ----------

/**
 * The splashdown camera (AMERIZAJE): fixed above the water, on the Sun's side of the splashdown point
 * so the capsule is lit, turned a bit from the Sun's azimuth so the Sun is not straight behind it.
 * Drawing choices (entry plan, §4.6).
 */
export const SPLASH_CAMERA = { distance: 1500, eyeHeight: 10, sunOffsetDeg: 25 } as const;

/** Azimuth of the Sun (rad from north, east positive) at the point `c` at MET t. */
export function sunAzimuth(c: Vec3, t: number): number {
  // The Sun in Earth's local axes: Earth's mesh is turned by the in-plane rotation since MET 0.
  const sun = rotateZ(sunDirection(t), -EARTH_ROTATION_IN_PLANE * t);
  const f = seaFrame(c);
  return Math.atan2(dot(sun, f.east), dot(sun, f.north));
}

/**
 * Eye of the splashdown camera in east-north-up meters from the patch's center, with the Sun of MET
 * `t` (scene.ts passes the nominal splashdown, so the camera does not drift with the Sun).
 */
export function splashCameraEye(c: Vec3, t: number): Vec3 {
  const az = sunAzimuth(c, t) + SPLASH_CAMERA.sunOffsetDeg * deg;
  return surfacePoint(SPLASH_CAMERA.distance, az, SPLASH_CAMERA.eyeHeight);
}

// ---------- Mesh ----------

/** Radii of the patch's rings (m): from 0.4 m, each step 3 % longer, to the edge past Earth's hole. */
export function oceanRings(): number[] {
  const edge = (OCEAN_RADIUS_M + OCEAN_OVERLAP_M) / Math.cos(Math.PI / OCEAN_SECTORS);
  const rings = [0];
  let r = 0;
  let step = 0.4;
  while (r < edge) {
    r = Math.min(edge, r + step);
    rings.push(r);
    step *= 1.03;
  }
  return rings;
}

/**
 * The patch's mesh: positions in east-north-up meters (on the sea-level sphere, with the curvature),
 * normals, `geoDir` (the direction from Earth's center in the patch's east-north-up axes: bodies.ts
 * turns it into Earth's with the patch's frame) and a skirt hanging from the edge.
 */
export function buildOceanGeometry(): THREE.BufferGeometry {
  const rings = oceanRings();
  const cols = OCEAN_SECTORS + 1;
  const edge = rings[rings.length - 1];
  const rows: { rho: number; height: number; skirt: boolean }[] = rings.map((rho) => ({ rho, height: 0, skirt: false }));
  rows.push({ rho: edge, height: 0, skirt: true }, { rho: edge, height: -OCEAN_SKIRT_M, skirt: true });
  const n = rows.length * cols;
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  const geoDirs = new Float32Array(n * 3);
  let k = 0;
  for (const row of rows) {
    const a = row.rho / R_M;
    for (let j = 0; j < cols; j++) {
      const az = (2 * Math.PI * j) / OCEAN_SECTORS;
      const sx = Math.sin(az);
      const sy = Math.cos(az);
      const p = surfacePoint(row.rho, az, row.height);
      const nr = row.skirt ? vec3(Math.cos(a) * sx, Math.cos(a) * sy, -Math.sin(a)) : vec3(Math.sin(a) * sx, Math.sin(a) * sy, Math.cos(a));
      positions.set([p.x, p.y, p.z], k * 3);
      normals.set([nr.x, nr.y, nr.z], k * 3);
      const gl = Math.hypot(p.x, p.y, R_M + p.z);
      geoDirs.set([p.x / gl, p.y / gl, (R_M + p.z) / gl], k * 3);
      k++;
    }
  }
  const index: number[] = [];
  const quad = (i: number, j: number, skipFirst: boolean): void => {
    const b = i * cols + j;
    const a = b + 1;
    const c = b + cols;
    const d = c + 1;
    if (!skipFirst) index.push(b, a, d);
    index.push(b, d, c);
  };
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < OCEAN_SECTORS; j++) quad(i, j, i === 0);
  for (let j = 0; j < OCEAN_SECTORS; j++) quad(rings.length, j, false);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('geoDir', new THREE.BufferAttribute(geoDirs, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  geometry.setIndex(index);
  // The waves move it by less than a meter up and down: a generous bound.
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 5;
  return geometry;
}

export interface Ocean {
  /** The sea with its color, for the main pass (after the atmosphere, as the pad's ground). */
  readonly mesh: THREE.Mesh;
  /** The same sea writing only its depth, for the spacecraft pass (it hides the capsule's hull below the water). */
  readonly depth: THREE.Mesh;
  /** The phases of the waves now (shared with the drawing of what floats: splash.ts, parachutes.ts). */
  readonly phases: Float32Array;
  /** Places the patch: its center on the sea-level sphere (scene units), its axes in the drawing frame, the scale. */
  place(origin: THREE.Vector3, axes: { east: Vec3; north: Vec3; up: Vec3 }, metersToScene: number): void;
  /** The waves at MET t for a patch `offset` (east, north m) from the wave field's origin. */
  update(t: number, offset: readonly [number, number]): void;
  setVisible(on: boolean): void;
  dispose(): void;
}

/** The sea patch with `material` (Earth's lit material with the ocean's layout; see bodies.ts). */
export function createOcean(material: THREE.Material, layout: OceanLayout): Ocean {
  const geometry = buildOceanGeometry();
  // In the transparent queue only for its place in it, as the pad's ground (opaque, writes its depth).
  material.transparent = true;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -0.5;
  mesh.frustumCulled = false;
  const depthMaterial = new THREE.ShaderMaterial({
    uniforms: { uWavePhase: layout.phases },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${OCEAN_DISPLACE_GLSL}
      void main() {
        vec3 transformed = position + oceanDisplace(position.xy);
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(0.0);
      }`,
    colorWrite: false,
  });
  const depth = new THREE.Mesh(geometry, depthMaterial);
  depth.matrixAutoUpdate = false;
  depth.frustumCulled = false;
  const basis = new THREE.Matrix4();
  const e = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const u = new THREE.Vector3();
  mesh.visible = false;
  depth.visible = false;
  return {
    mesh,
    depth,
    phases: layout.phases.value,
    place(origin, axes, metersToScene) {
      mesh.position.copy(origin);
      basis.makeBasis(e.set(axes.east.x, axes.east.y, axes.east.z), nn.set(axes.north.x, axes.north.y, axes.north.z), u.set(axes.up.x, axes.up.y, axes.up.z));
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.scale.setScalar(metersToScene);
    },
    update(t, offset) {
      wavePhases(t, offset, layout.phases.value);
    },
    setVisible(on) {
      mesh.visible = on;
    },
    dispose() {
      geometry.dispose();
      depthMaterial.dispose();
    },
  };
}
