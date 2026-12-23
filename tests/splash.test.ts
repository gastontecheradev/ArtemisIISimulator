import { describe, expect, it } from 'vitest';
import { fly, flyFrom } from '../scripts/lib/calibration';
import { seaCenter, seaFrame, seaSurface, wavePhases } from '../src/render/ocean';
import { BAGS, FOAM, SPRAY, bagLooks, displacedVolume, floatPose, foamRadius, hullRadius, spray, waterlineStation } from '../src/render/splash';
import { CM_OUTLINE } from '../src/render/vehicle';
import { BAGS_FULL, BAGS_START, R_EARTH, SEAWATER_DENSITY } from '../src/sim/constants';
import { length, normalize, sub } from '../src/sim/math/vec3';
import { MISSION_PARAMS as P } from '../src/sim/mission/params';
import { totalMass } from '../src/sim/vehicle';

const deg = Math.PI / 180;

describe('the capsule afloat (render/splash.ts)', () => {
  // The nominal splashdown, flown, and a minute afloat.
  const pre = fly(P, P.nominal.eiMet - 1500);
  const afloat = flyFrom(pre, (P.nominal.splashdownMet ?? 0) + 61);
  const splash = afloat.record.splash!;
  const mass = totalMass(afloat.vehicle, afloat.propulsion.prop);

  it('floats at a waterline near the shoulder (Archimedes)', () => {
    // The hull's outline: the shield, the shoulder at the published radius, the back shell.
    expect(hullRadius(CM_OUTLINE.shoulderX)).toBeCloseTo(CM_OUTLINE.radius, 6);
    expect(hullRadius(0)).toBe(0);
    const w = waterlineStation(mass);
    expect(displacedVolume(w) * SEAWATER_DENSITY).toBeCloseTo(mass, -1);
    // bags-ocean.jpg: the water near the shoulder (0.42–0.48 m), a little above it.
    expect(w).toBeGreaterThan(CM_OUTLINE.shoulderX);
    expect(w).toBeLessThan(CM_OUTLINE.shoulderX + 0.4);
    expect(mass).toBeGreaterThan(9000);
  });

  it('rides on the water of its own place, from the splashdown on', () => {
    const lean: [number, number] = [0.6, 0.8];
    // Continuous with the physics at the splashdown: its center at sea level, leaning 28°.
    const p0 = floatPose({ t: splash.t, splashT: splash.t, mass, phases: wavePhases(splash.t, [0, 0]), lean });
    expect(p0.lift).toBeCloseTo(0, 9);
    expect(Math.acos(p0.axis[2]) / deg).toBeCloseTo(28, 6);
    expect(p0.axis[0] / p0.axis[1]).toBeCloseTo(0.75, 6);
    // Settled: the waterline on the water under it, within a few centimeters, and nearly upright.
    for (const dt of [40, 90, 300, 600]) {
      const t = splash.t + dt;
      const phases = wavePhases(t, [0, 0]);
      const p = floatPose({ t, splashT: splash.t, mass, phases, lean });
      const water = seaSurface(0, 0, phases).height;
      expect(p.water).toBeCloseTo(water, 9);
      const waterlineHeight = p.lift - (CM_OUTLINE.center - p.waterline) * p.axis[2];
      expect(Math.abs(waterlineHeight - water)).toBeLessThan(0.05);
      expect(Math.acos(p.axis[2]) / deg).toBeLessThan(6);
    }
    // The physics leaves it at an Earth-fixed point on the sea-level sphere, where the sea is centered.
    const ds = afloat.descent!;
    expect(length(ds.fixed!)).toBeCloseTo(R_EARTH, 6);
    expect(length(sub(seaCenter(afloat)!, normalize(ds.fixed!)))).toBeLessThan(1e-12);
    expect(length(sub(seaFrame(seaCenter(afloat)!).up, normalize(ds.fixed!)))).toBeLessThan(1e-15);
  });

  it('inflates its bags only from bagsAt', () => {
    const ds = afloat.descent!;
    expect(ds.bagsAt).toBeCloseTo(splash.t + BAGS_START, 9);
    expect(bagLooks(splash.t + 30, null)).toEqual([]);
    expect(bagLooks(ds.bagsAt! - 0.01, ds.bagsAt)).toEqual([]);
    const first = bagLooks(ds.bagsAt! + 1, ds.bagsAt);
    expect(first.length).toBe(1);
    expect(first[0].radius).toBeLessThan(0.3);
    const full = bagLooks(splash.t + BAGS_FULL, ds.bagsAt);
    expect(full.length).toBe(BAGS.count);
    for (const b of full) expect(b.radius).toBeCloseTo(BAGS.radius, 9);
    // ~4.5 m across together, on top of the capsule.
    const across = Math.max(...full.map((b) => Math.hypot(b.y, b.z) + b.radius)) * 2;
    expect(across).toBeGreaterThan(3.8);
    expect(across).toBeLessThan(5);
    for (const b of full) expect(b.x + CM_OUTLINE.center).toBeGreaterThan(CM_OUTLINE.top - 0.5);
    // The Riser Cut / Upright Deploy switch afloat brings them forward: the same inflation, earlier.
    const early = splash.t + 10;
    expect(bagLooks(early + 30, early)).toEqual(bagLooks(ds.bagsAt! + 30, ds.bagsAt));
  });

  it('splashes deterministically, ~13 m across, with nothing under the water', () => {
    expect(spray(-0.1, [0, 1])).toEqual([]);
    expect(spray(0.5, [0, 1])).toEqual(spray(0.5, [0, 1]));
    for (const tau of [0.2, 0.6, 1.2, 2.5]) {
      const drops = spray(tau, [0, 1]);
      for (const d of drops) expect(d.u).toBeGreaterThanOrEqual(0);
      if (tau < 2) expect(drops.length).toBeGreaterThan(SPRAY.count / 4);
    }
    expect(spray(4, [0, 1]).length).toBe(0);
    // More spray towards the side the capsule leaned to.
    const drops = spray(0.8, [0, 1]);
    const north = drops.filter((d) => d.n > 0).length;
    expect(north).toBeGreaterThan(drops.length - north);
    // The foam ring opens to ~13 m (ocean-splash.jpg) and then holds.
    const widths = Array.from({ length: 36 }, (_, k) => 2 * foamRadius(10, (k * Math.PI) / 18));
    const mean = widths.reduce((a, b) => a + b, 0) / widths.length;
    expect(mean).toBeGreaterThan(12);
    expect(mean).toBeLessThan(14);
    expect(foamRadius(0, 0)).toBeCloseTo(FOAM.inner, 9);
  });
});
