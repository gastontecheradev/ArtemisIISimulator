import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PAD_SPHERE_SECTORS, earthGeoMatrix, latLongSphere, padSphereRings } from '../src/render/bodies';
import {
  GEOMETRY_WAVES,
  OCEAN_DISPLACE_GLSL,
  OCEAN_RADIUS_M,
  SEA_NEAR_KM,
  SPLASH_CAMERA,
  WAVES,
  WAVE_REACH,
  earthMeshPole,
  oceanRings,
  seaCenter,
  seaFrame,
  seaStats,
  seaSurface,
  splashCameraEye,
  waveMask,
  waveOffset,
  wavePhases,
} from '../src/render/ocean';
import { PAD_ENU_LOCAL } from '../src/render/padGround';
import { AUTO_PAD_UNTIL, effectiveCameraMode } from '../src/render/scene';
import { sunDirection } from '../src/sim/bodies';
import { EARTH_ROTATION_IN_PLANE, R_EARTH, SEA_STATE } from '../src/sim/constants';
import { DescentState } from '../src/sim/descent';
import { Vec3, add, cross, dot, length, normalize, rotateZ, scale, sub, vec3 } from '../src/sim/math/vec3';
import { MISSION_PARAMS as P } from '../src/sim/mission/params';
import { createInitialState } from '../src/sim/state';

const R_M = R_EARTH * 1000;
const deg = Math.PI / 180;
const at = (p: ArrayLike<number>, i: number): Vec3 => vec3(p[3 * i], p[3 * i + 1], p[3 * i + 2]);

/** Chord error of a triangle inscribed in the unit sphere (as in padGround.test.ts). */
function chordError(a: Vec3, b: Vec3, c: Vec3): number {
  const n = cross(sub(b, a), sub(c, a));
  const nl = length(n);
  if (nl === 0) return 0;
  const nh = scale(n, 1 / nl);
  const d = dot(nh, a);
  const foot = scale(nh, d);
  const side = (p: Vec3, q: Vec3): number => dot(cross(sub(q, p), sub(foot, p)), n);
  if (side(a, b) >= 0 && side(b, c) >= 0 && side(c, a) >= 0) return 1 - Math.abs(d);
  const mid = (p: Vec3, q: Vec3): number => 1 - length(scale(add(p, q), 0.5));
  return Math.max(mid(a, b), mid(b, c), mid(c, a));
}

/** The nominal landing target in the local axes of Earth's mesh (on the model's plane). */
const TARGET = ((): Vec3 => {
  const a = P.nominal.landingTarget!.angleDeg * deg;
  return vec3(-Math.sin(a), Math.cos(a), 0);
})();

/** Geographic latitude and longitude (degrees) of a direction in the local axes of Earth's mesh. */
function latLon(p: Vec3): { lat: number; lon: number } {
  const g = new THREE.Vector3(p.x, p.y, p.z).applyMatrix3(earthGeoMatrix()).normalize();
  return { lat: Math.asin(g.z) / deg, lon: Math.atan2(g.y, g.x) / deg };
}

describe('Earth mesh recentered on the sea (3D)', () => {
  it('keeps the chord error of the pad-centered mesh around its new pole', () => {
    // bodies.ts turns the same mesh so its pole (local +y) lands on the sea patch's center.
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(TARGET.x, TARGET.y, TARGET.z));
    const mesh = latLongSphere(padSphereRings(), PAD_SPHERE_SECTORS);
    const turned = new Float64Array(mesh.positions.length);
    const v = new THREE.Vector3();
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      v.set(mesh.positions[3 * i], mesh.positions[3 * i + 1], mesh.positions[3 * i + 2]).applyQuaternion(q);
      turned.set([v.x, v.y, v.z], 3 * i);
    }
    // The pole is on the target, which is the nominal splashdown (28.4° N, 72.6° W).
    expect(length(sub(at(turned, 0), TARGET))).toBeLessThan(1e-12);
    const geo = latLon(at(turned, 0));
    expect(geo.lat).toBeCloseTo(28.39, 1);
    expect(geo.lon).toBeCloseTo(-72.63, 1);
    // Within 10 km of the sea's center, under 2 cm, as around the pad.
    const limit = 10000 / R_M;
    let worst = 0;
    let count = 0;
    for (let t = 0; t < mesh.index.length / 3; t++) {
      const a = at(turned, mesh.index[3 * t]);
      const b = at(turned, mesh.index[3 * t + 1]);
      const c = at(turned, mesh.index[3 * t + 2]);
      if (Math.max(...[a, b, c].map((p) => Math.acos(Math.max(-1, Math.min(1, dot(p, TARGET)))))) > limit) continue;
      worst = Math.max(worst, chordError(a, b, c));
      count++;
    }
    expect(count).toBeGreaterThan(10000);
    expect(worst * R_M).toBeLessThan(0.02);
    // The texture keeps its geography: Earth's matrix times the rotation, on the mesh's own pole.
    const r3 = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
    const g = new THREE.Vector3(0, 1, 0).applyMatrix3(new THREE.Matrix3().multiplyMatrices(earthGeoMatrix(), r3));
    const direct = new THREE.Vector3(TARGET.x, TARGET.y, TARGET.z).applyMatrix3(earthGeoMatrix());
    expect(g.distanceTo(direct)).toBeLessThan(1e-12);
  });

  it('has a patch that covers the hole it opens, with fine rings at the capsule', () => {
    const rings = oceanRings();
    expect(rings[0]).toBe(0);
    expect(rings[1]).toBeCloseTo(0.4, 9);
    // The outer polygon circumscribes the hole's circle with some overlap.
    expect(rings[rings.length - 1] * Math.cos(Math.PI / 256)).toBeGreaterThan(OCEAN_RADIUS_M);
    // From 10 m above the water the horizon is 11.3 km away: inside the patch.
    expect(Math.sqrt(2 * R_M * SPLASH_CAMERA.eyeHeight)).toBeLessThan(OCEAN_RADIUS_M);
    // Several rings across the shortest drawn wave where it moves the surface fully.
    const shortest = Math.min(...GEOMETRY_WAVES.filter((w) => w.kind === 'sea').map((w) => (2 * Math.PI) / w.k));
    const spacing = rings.findIndex((r) => r > WAVE_REACH.sea.full);
    expect(shortest / (rings[spacing] - rings[spacing - 1])).toBeGreaterThan(4);
  });
});

describe('The sea frame', () => {
  it('is the pad frame at the pad', () => {
    const f = seaFrame(vec3(0, 1, 0));
    for (const k of ['east', 'north', 'up'] as const) expect(length(sub(f[k], PAD_ENU_LOCAL[k]))).toBeLessThan(1e-12);
  });

  it('points north and east at the splashdown', () => {
    const f = seaFrame(TARGET);
    const pole = latLon(add(TARGET, scale(f.north, 1e-3)));
    const here = latLon(TARGET);
    expect(pole.lat).toBeGreaterThan(here.lat);
    expect(Math.abs(pole.lon - here.lon)).toBeLessThan(1e-6);
    const east = latLon(add(TARGET, scale(f.east, 1e-3)));
    expect(east.lon).toBeGreaterThan(here.lon);
  });
});

describe('Waves', () => {
  it('reproduce the sea of the day [NDBC]: 1.16 m, 9.5 s mean, 17.4 s from 221°', () => {
    const st = seaStats();
    expect(st.hs).toBeCloseTo(SEA_STATE.hs, 6);
    expect(st.tz).toBeCloseTo(SEA_STATE.meanPeriod, 6);
    expect(st.tp).toBe(SEA_STATE.peakPeriod);
    expect(st.fromDeg).toBe(SEA_STATE.fromDeg);
    // Deep water: k = ω²/g, and the wave travels away from where it comes from.
    for (const w of WAVES) {
      expect(w.k).toBeCloseTo((w.omega * w.omega) / 9.80665, 12);
      const from = Math.atan2(-w.dirE, -w.dirN) / deg;
      expect(((from - w.fromDeg + 540) % 360) - 180).toBeCloseTo(0, 9);
    }
  });

  it('are deterministic and do not move with the patch', () => {
    const t = (P.nominal.splashdownMet ?? 781655) + 60;
    expect(wavePhases(t, [120, -40])).toEqual(wavePhases(t, [120, -40]));
    // The same water seen from two patches 25 m apart: the field is anchored to the target.
    const a = wavePhases(t, [0, 0]);
    const b = wavePhases(t, [15, 20]);
    for (const [e, n] of [[0, 0], [30, -12], [-50, 40]]) {
      const sa = seaSurface(e + 15, n + 20, a);
      const sb = seaSurface(e, n, b);
      expect(Math.abs(sa.height - sb.height)).toBeLessThan(1e-5);
      expect(Math.abs(sa.slopeE - sb.slopeE)).toBeLessThan(1e-6);
    }
    // They move with time, and stay within a few times the significant height.
    expect(seaSurface(0, 0, wavePhases(t + 4, [0, 0])).height).not.toBeCloseTo(seaSurface(0, 0, a).height, 3);
    let worst = 0;
    for (let k = 0; k < 400; k++) worst = Math.max(worst, Math.abs(seaSurface(0, 0, wavePhases(t + 3.7 * k, [0, 0])).height));
    expect(worst).toBeGreaterThan(0.3);
    expect(worst).toBeLessThan(1.5 * SEA_STATE.hs);
  });

  it('match the shader: the same components, amplitudes and reaches', () => {
    expect(OCEAN_DISPLACE_GLSL).toContain(`uniform float uWavePhase[${WAVES.length}]`);
    GEOMETRY_WAVES.forEach((w, i) => {
      expect(OCEAN_DISPLACE_GLSL).toContain(`uWavePhase[${i}]`);
      expect(OCEAN_DISPLACE_GLSL).toContain(w.amp.toPrecision(9));
    });
    expect(OCEAN_DISPLACE_GLSL).not.toContain(`uWavePhase[${GEOMETRY_WAVES.length}]`);
    expect(waveMask('swell', 0)).toBe(1);
    expect(waveMask('sea', WAVE_REACH.sea.none)).toBe(0);
    expect(waveMask('ripple', 0)).toBe(0);
    // Far from the capsule only the swell moves the surface, and nothing at the patch's edge.
    const ph = wavePhases(781700, [0, 0]);
    expect(seaSurface(OCEAN_RADIUS_M - 1, 0, ph).height).toBe(0);
  });
});

describe('Where the sea is drawn', () => {
  it('nowhere before the CM/SM separation (the pad, MET 3,000 s)', () => {
    const s = { ...createInitialState(P), t: 3000 };
    expect(seaCenter(s)).toBeNull();
    // Earth's mesh stays on the pad wherever the camera is.
    expect(earthMeshPole(null, vec3(0, R_EARTH, 0)).sea).toBe(false);
    expect(earthMeshPole(null, scale(TARGET, R_EARTH + 0.01)).pole).toEqual(vec3(0, 1, 0));
  });

  it('only with the camera near the patch', () => {
    expect(earthMeshPole(TARGET, scale(TARGET, R_EARTH + 0.01)).sea).toBe(true);
    expect(earthMeshPole(TARGET, scale(TARGET, R_EARTH + SEA_NEAR_KM * 1.1)).sea).toBe(false);
    expect(earthMeshPole(TARGET, vec3(0, R_EARTH + 0.002, 0)).sea).toBe(false);
    // The patch's offset in the wave field: 0 on the target, meters for meters nearby.
    const zero = waveOffset(TARGET, TARGET);
    expect(Math.abs(zero[0]) + Math.abs(zero[1])).toBeLessThan(1e-6);
    const f = seaFrame(TARGET);
    const near = normalize(add(TARGET, scale(f.east, 100 / R_M)));
    const [e, n] = waveOffset(near, TARGET);
    expect(e).toBeCloseTo(100, 3);
    expect(n).toBeCloseTo(0, 3);
  });

  it('puts the splashdown camera above the water, on the lit side', () => {
    const t = P.nominal.splashdownMet!;
    const eye = splashCameraEye(TARGET, t);
    expect(Math.hypot(eye.x, eye.y)).toBeCloseTo(SPLASH_CAMERA.distance, 0);
    // 10 m above the sea-level sphere (its curvature drops 0.18 m in 1.5 km).
    const r = Math.hypot(eye.x, eye.y, R_M + eye.z) - R_M;
    expect(r).toBeCloseTo(SPLASH_CAMERA.eyeHeight, 6);
    // The Sun is up at the splashdown, and the camera is on its side.
    const sun = rotateZ(sunDirection(t), -EARTH_ROTATION_IN_PLANE * t);
    const f = seaFrame(TARGET);
    expect(dot(sun, f.up)).toBeGreaterThan(0.1);
    const horizontalSun = normalize(add(scale(f.east, dot(sun, f.east)), scale(f.north, dot(sun, f.north))));
    const toEye = normalize(add(scale(f.east, eye.x), scale(f.north, eye.y)));
    expect(dot(horizontalSun, toEye)).toBeGreaterThan(Math.cos(30 * deg));
  });
});

describe('AUTO camera at the splashdown (D8)', () => {
  const ds = (patch: Partial<DescentState>): DescentState => ({
    mortarT: 1000,
    fbcT: 1001.4,
    drogueT: 1002.4,
    mainT: 1080,
    chutes: [],
    fixed: null,
    bagsAt: null,
    ...patch,
  });

  it('follows the spacecraft until the mains open, and watches from the water from then on', () => {
    expect(effectiveCameraMode('auto', AUTO_PAD_UNTIL + 1)).toBe('ship');
    expect(effectiveCameraMode('auto', AUTO_PAD_UNTIL + 1, null)).toBe('ship');
    expect(effectiveCameraMode('auto', 1050, ds({ mainT: null }))).toBe('ship');
    expect(effectiveCameraMode('auto', 1079.9, ds({}))).toBe('ship');
    expect(effectiveCameraMode('auto', 1080, ds({}))).toBe('splash');
    expect(effectiveCameraMode('auto', 1300, ds({ fixed: vec3(R_EARTH, 0, 0), bagsAt: 1260 }))).toBe('splash');
    // Before the descent the pad rule still holds, and the fixed modes are kept.
    expect(effectiveCameraMode('auto', -60, ds({}))).toBe('pad');
    expect(effectiveCameraMode('splash', 3000)).toBe('splash');
    expect(effectiveCameraMode('ship', 1300, ds({ fixed: vec3(R_EARTH, 0, 0) }))).toBe('ship');
  });
});
