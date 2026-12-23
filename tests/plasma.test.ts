import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fly, flyFrom } from '../scripts/lib/calibration';
import {
  CHAR_FULL_HEAT,
  PLASMA_FLUX_MIN,
  PlasmaInput,
  PlasmaRamp,
  SM_BREAKUP_ALTITUDE,
  SM_BURNOUT_ALTITUDE,
  TRAIL_DIAMETERS,
  charOf,
  hexRgb,
  plasmaBrightness,
  plasmaColor,
  plasmaInput,
  plasmaIntensity,
  plasmaLook,
  smPlasmaLook,
} from '../src/render/plasma';
import { CM_OUTLINE } from '../src/render/vehicle';
import { airVelocity } from '../src/sim/atmosphere';
import { R_EARTH } from '../src/sim/constants';
import { cmHeatFlux } from '../src/sim/entry';
import { Vec3, add, angleBetween, dot, length, normalize, rotateAbout, scale, sub, vec3 } from '../src/sim/math/vec3';
import { MISSION_PARAMS as P } from '../src/sim/mission/params';
import { SimState, ephemerisOf } from '../src/sim/state';

const CSS = readFileSync(join(__dirname, '..', 'src', 'ui', 'theme.css'), 'utf8');
const swatch = (name: string): string => {
  const m = CSS.match(new RegExp(`--c-${name}:\\s*(#[0-9a-f]{6})`, 'i'));
  if (!m) throw new Error(`theme.css no tiene --c-${name}`);
  return m[1];
};
const RAMP: PlasmaRamp = { core: hexRgb(swatch('plasma-core')), glow: hexRgb(swatch('plasma-glow')), rim: hexRgb(swatch('plasma-rim')) };
const SPARK = hexRgb(swatch('plasma-spark'));
const DIAMETER = 2 * CM_OUTLINE.radius;

/** Entry conditions near the nominal peak (EI + 90 s: 63.6 km, 10.0 km/s, ~101 W/cm²). */
const AXIS = normalize(vec3(0.95, 0.3, 0));
const peak = (over: Partial<PlasmaInput> = {}): PlasmaInput => ({
  t: 780882.5,
  altitude: 63.6,
  vAir: scale(rotateAbout(AXIS, vec3(0, 0, 1), (17 * Math.PI) / 180), -10.0),
  axis: AXIS,
  heat: 3700,
  ...over,
});

const dist = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('plasma de la entrada (render/plasma.ts)', () => {
  it('nada sin calentamiento', () => {
    expect(plasmaIntensity(0)).toBe(0);
    expect(plasmaIntensity(PLASMA_FLUX_MIN)).toBe(0);
    expect(plasmaBrightness(0)).toBe(0);
    // Above the atmosphere at entry speed, slow and low under the parachutes, and afloat (no air speed).
    const cases: PlasmaInput[] = [
      peak({ altitude: 160, heat: 0 }),
      peak({ altitude: 20, vAir: scale(peak().vAir, 0.03) }),
      peak({ altitude: 0, vAir: vec3(0, 0, 0) }),
    ];
    for (const input of cases) {
      const look = plasmaLook(input);
      expect(look.flux).toBeLessThan(PLASMA_FLUX_MIN);
      expect(look.intensity).toBe(0);
      expect(look.trailLength).toBe(0);
      expect(look.strands).toHaveLength(0);
      expect(look.sparks).toHaveLength(0);
      expect(look.debris).toHaveLength(0);
      expect(Number.isFinite(look.downstream.x)).toBe(true);
    }
    // The char stays after the heating: it only depends on the heat absorbed.
    expect(plasmaLook(cases[2]).char).toBeGreaterThan(0.2);
    expect(plasmaLook(cases[0]).char).toBe(0);
    expect(charOf(CHAR_FULL_HEAT)).toBe(1);
    expect(charOf(2 * CHAR_FULL_HEAT)).toBe(1);
    for (let h = 0; h < CHAR_FULL_HEAT; h += 500) expect(charOf(h + 500)).toBeGreaterThan(charOf(h));
  });

  it('determinista: la misma entrada da lo mismo, y las chispas son función del tiempo', () => {
    const a = plasmaLook(peak());
    const b = plasmaLook(peak());
    expect(b).toEqual(a);
    expect(a.sparks.length).toBeGreaterThan(10);
    expect(a.debris.length).toBeGreaterThan(0);
    const later = plasmaLook(peak({ t: peak().t + 0.37 }));
    expect(later.sparks).not.toEqual(a.sparks);
    expect(plasmaLook(peak())).toEqual(a);
  });

  it('el color va del núcleo al borde con la intensidad', () => {
    expect(plasmaColor(0, RAMP)).toEqual(RAMP.rim);
    expect(plasmaColor(0.5, RAMP)).toEqual(RAMP.glow);
    expect(plasmaColor(1, RAMP)).toEqual(RAMP.core);
    expect(plasmaColor(3, RAMP)).toEqual(RAMP.core);
    // From the rim to the core the palette only gets greener and bluer (yellower and paler): the
    // ramp is monotonic in both, and the red barely moves.
    let prev = plasmaColor(0, RAMP);
    for (let h = 0.02; h <= 1.0001; h += 0.02) {
      const c = plasmaColor(h, RAMP);
      expect(c[1]).toBeGreaterThanOrEqual(prev[1]);
      expect(c[2]).toBeGreaterThanOrEqual(prev[2]);
      expect(Math.abs(c[0] - prev[0])).toBeLessThan(0.01);
      prev = c;
    }
    // At the shield (full weight) the color comes closer to the core as the heating grows.
    let last = Infinity;
    for (let flux = 5; flux <= 100; flux += 5) {
      const d = dist(plasmaColor(plasmaIntensity(flux), RAMP), RAMP.core);
      expect(d).toBeLessThanOrEqual(last);
      last = d;
    }
    expect(dist(plasmaColor(plasmaIntensity(100), RAMP), RAMP.core)).toBeLessThan(1e-9);
    expect(dist(plasmaColor(plasmaIntensity(5), RAMP), RAMP.rim)).toBeLessThan(dist(plasmaColor(plasmaIntensity(5), RAMP), RAMP.core));
    // And so is the brightness, until it saturates (the core is then as bright as it gets).
    for (let flux = 5; flux < 100; flux += 5) {
      const lo = plasmaBrightness(plasmaIntensity(flux));
      const hi = plasmaBrightness(plasmaIntensity(flux + 5));
      if (lo < 1) expect(hi).toBeGreaterThan(lo);
      else expect(hi).toBe(1);
    }
    // Along each strand of the wake the plasma cools: from the glow towards the rim.
    for (const s of plasmaLook(peak()).strands) {
      for (let i = 1; i < s.heat.length; i++) expect(s.heat[i]).toBeLessThanOrEqual(s.heat[i - 1] + 1e-12);
      expect(s.heat[s.heat.length - 1]).toBeLessThan(1e-9);
      expect(s.alpha[s.alpha.length - 1]).toBeLessThan(1e-9);
    }
  });

  it('la estela sigue al aire, no al eje de la cápsula', () => {
    const look = plasmaLook(peak());
    const down = normalize(scale(peak().vAir, -1));
    expect(angleBetween(look.downstream, down)).toBeLessThan(1e-7);
    // The axis is 17° off the flow (the trim): the wake does not follow it.
    expect(angleBetween(look.axis, down)).toBeGreaterThan((15 * Math.PI) / 180);
    const central = look.strands[look.strands.length - 1];
    const along = sub(central.points[central.points.length - 1], central.points[0]);
    expect(angleBetween(normalize(along), down)).toBeLessThan(1e-7);
    for (const s of look.strands) {
      const d = sub(s.points[s.points.length - 1], s.points[0]);
      expect(dot(d, down) / length(d)).toBeGreaterThan(0.85);
      // Each point is farther downstream than the one before it.
      for (let i = 1; i < s.points.length; i++) expect(dot(sub(s.points[i], s.points[i - 1]), down)).toBeGreaterThan(0);
    }
    // Turn the air and not the capsule: the wake turns with the air.
    const turned = rotateAbout(peak().vAir, AXIS, 0.4);
    const look2 = plasmaLook(peak({ vAir: turned }));
    const c2 = look2.strands[look2.strands.length - 1];
    expect(angleBetween(normalize(sub(c2.points[c2.points.length - 1], c2.points[0])), normalize(scale(turned, -1)))).toBeLessThan(1e-7);
    // ~5 diameters at full heating and speed; shorter when slower.
    const full = plasmaLook(peak({ altitude: 61, vAir: scale(normalize(peak().vAir), 10.6) }));
    expect(full.intensity).toBeGreaterThanOrEqual(1);
    expect(full.trailLength).toBeCloseTo(TRAIL_DIAMETERS * DIAMETER, 6);
    const slow = plasmaLook(peak({ altitude: 61.8, vAir: scale(normalize(peak().vAir), 5.08) }));
    expect(slow.trailLength).toBeLessThan(0.5 * full.trailLength);
    expect(slow.trailLength).toBeGreaterThan(0);
  });

  it('las chispas y los restos salen del hombro y se van con el aire', () => {
    const look = plasmaLook(peak());
    const down = look.downstream;
    const shoulder = scale(look.axis, CM_OUTLINE.shoulderX - CM_OUTLINE.center);
    for (const p of [...look.sparks, ...look.debris]) {
      const behind = dot(sub(p.a, shoulder), down);
      expect(behind).toBeGreaterThan(-0.5);
      expect(behind).toBeLessThan(10 * DIAMETER);
      expect(p.alpha).toBeGreaterThanOrEqual(0);
      expect(p.alpha).toBeLessThanOrEqual(1);
    }
    for (const s of look.sparks) {
      // A streak ~1/4 of the diameter, its tail upstream of its head.
      expect(length(sub(s.a, s.b))).toBeLessThanOrEqual(DIAMETER / 4 + 1e-9);
      expect(dot(sub(s.a, s.b), down)).toBeGreaterThanOrEqual(0);
    }
    // Fewer and dimmer as the heating drops.
    const weak = plasmaLook(peak({ altitude: 61.8, vAir: scale(normalize(peak().vAir), 5.08) }));
    expect(weak.intensity).toBeLessThan(0.2);
    let strong = 0;
    let faint = 0;
    for (let k = 0; k < 40; k++) {
      strong += plasmaLook(peak({ t: peak().t + k * 0.25 })).sparks.length;
      faint += plasmaLook(peak({ t: peak().t + k * 0.25, altitude: 61.8, vAir: scale(normalize(peak().vAir), 5.08) })).sparks.length;
    }
    expect(faint).toBeLessThan(0.3 * strong);
  });

  it('el módulo de servicio brilla, se parte a su altura y se apaga', () => {
    const earth = { r: vec3(0, 0, 0), v: vec3(0, 0, 0) };
    const at = (altitude: number, speed: number): { r: Vec3; v: Vec3 } => {
      const r = vec3(R_EARTH + altitude, 0, 0);
      return { r, v: add(airVelocity(r, earth), vec3(-speed * 0.1, speed, 0)) };
    };
    const whole = smPlasmaLook(at(90, 10.6), earth);
    expect(whole.broken).toBe(false);
    expect(whole.intensity).toBeGreaterThan(0);
    expect(whole.glows).toHaveLength(2);
    const broken = smPlasmaLook(at(70, 10.5), earth);
    expect(broken.broken).toBe(true);
    expect(broken.glows.length).toBeGreaterThan(5);
    // Its fragments fall behind it, with the air.
    for (const g of broken.glows) expect(dot(g.a, broken.downstream)).toBeGreaterThanOrEqual(-1e-9);
    // Fewer as it descends towards the burnout altitude; only the biggest piece is left past it.
    const later = smPlasmaLook(at(SM_BURNOUT_ALTITUDE + 2, 8.6), earth);
    expect(later.glows.length).toBeLessThan(broken.glows.length);
    expect(smPlasmaLook(at(SM_BURNOUT_ALTITUDE - 1, 7.5), earth).glows.length).toBeLessThanOrEqual(1);
    // No heating, no glow (above the atmosphere, and slow and low).
    expect(smPlasmaLook(at(170, 10.6), earth).glows).toHaveLength(0);
    expect(smPlasmaLook(at(20, 0.5), earth).glows).toHaveLength(0);
    expect(smPlasmaLook(at(SM_BREAKUP_ALTITUDE + 1, 10.6), earth).broken).toBe(false);
    expect(smPlasmaLook(at(70, 10.5), earth)).toEqual(broken);
  });

  it('el vuelo nominal: se enciende en la entrada, pasa por el pico y se apaga solo', () => {
    const ei = P.nominal.eiMet;
    let s: SimState = fly(P, ei - 300);
    const at = (dt: number): { s: SimState; look: ReturnType<typeof plasmaLook> } => {
      s = flyFrom(s, ei + dt);
      const input = plasmaInput(s);
      if (!input) throw new Error('sin cápsula');
      return { s, look: plasmaLook(input) };
    };
    const before = at(-300);
    expect(before.look.intensity).toBe(0);
    expect(before.look.char).toBe(0);
    // The input reads the state: the speed relative to the rotating air and the heat absorbed.
    const one = at(60);
    const earth = ephemerisOf(one.s).earth(one.s.t);
    const input = plasmaInput(one.s) as PlasmaInput;
    expect(length(sub(input.vAir, sub(one.s.ship.v, airVelocity(one.s.ship.r, earth))))).toBe(0);
    expect(input.heat).toBe(one.s.entry?.heat);
    expect(one.look.flux).toBeCloseTo(cmHeatFlux(input.altitude, length(input.vAir)), 9);
    expect(one.look.intensity).toBeGreaterThan(0.45);
    expect(one.look.intensity).toBeLessThan(0.75);
    const top = at(90);
    expect(top.look.intensity).toBeGreaterThan(0.95);
    expect(top.look.intensity).toBeLessThan(1.05);
    const three = at(180);
    const five = at(300);
    const eight = at(480);
    expect(three.look.intensity).toBeGreaterThan(five.look.intensity);
    expect(five.look.intensity).toBeGreaterThan(0.05);
    expect(five.look.intensity).toBeLessThan(0.25);
    expect(eight.look.intensity).toBeLessThan(0.02);
    expect(at(560).look.intensity).toBe(0);
    // The char only grows, to nearly full by the drogues.
    const chars = [before, one, top, three, five, eight].map((x) => x.look.char);
    for (let i = 1; i < chars.length; i++) expect(chars[i]).toBeGreaterThan(chars[i - 1]);
    expect(eight.look.char).toBeGreaterThan(0.98);
  });

  it('el mismo dibujo a la misma hora, con frames de cualquier largo', () => {
    const ei = P.nominal.eiMet;
    const pre = fly(P, ei + 40);
    const once = flyFrom(pre, ei + 75);
    let steps = pre;
    while (steps.t < ei + 75 - 1e-9) steps = flyFrom(steps, Math.min(ei + 75, steps.t + 7.3));
    const a = plasmaLook(plasmaInput(once) as PlasmaInput);
    const b = plasmaLook(plasmaInput(steps) as PlasmaInput);
    expect(b.intensity).toBeCloseTo(a.intensity, 6);
    expect(b.sparks.length).toBe(a.sparks.length);
    for (let i = 0; i < a.sparks.length; i++) expect(length(sub(a.sparks[i].a, b.sparks[i].a))).toBeLessThan(1e-3);
  });

  it('control: los colores de la ilustración son los de un cuerpo negro de ~3.000 K expuesto', () => {
    // Planck through the CIE 1931 2° observer (Wyman, Sloan & Shirley 2013 fit) to sRGB, normalized to
    // its brightest channel, times an exposure and clipped per channel (docs/plan-entrada-amerizaje.md, §2).
    const g = (x: number, mu: number, s1: number, s2: number): number => {
      const t = (x - mu) / (x < mu ? s1 : s2);
      return Math.exp(-0.5 * t * t);
    };
    const blackBody = (kelvin: number, exposure: number): [number, number, number] => {
      let X = 0;
      let Y = 0;
      let Z = 0;
      for (let l = 380; l <= 780; l++) {
        const b = 1 / (Math.pow(l, 5) * (Math.exp(1.4388e7 / (l * kelvin)) - 1));
        X += b * (1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2));
        Y += b * (0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1));
        Z += b * (1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8));
      }
      const lin = [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z];
      const top = Math.max(...lin);
      const enc = (c: number): number => {
        const v = Math.min(1, Math.max(0, (c / top) * exposure));
        return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      };
      return [enc(lin[0]), enc(lin[1]), enc(lin[2])];
    };
    // The plan's table (3,033 K, 5,000 °F): ×1 #ffba70, ×3 #ffffb9.
    expect(dist(blackBody(3033, 1), hexRgb('#ffba70'))).toBeLessThan(0.03);
    expect(dist(blackBody(3033, 3), hexRgb('#ffffb9'))).toBeLessThan(0.03);
    // Brought to white, each color's green against its red (the hue from orange to yellow) falls
    // inside the black body's range from ×1 to ×3: the rim at ×1, the core at ×3, the glow between.
    const gr = (c: readonly number[]): number => c[1] / c[0];
    const low = gr(blackBody(3033, 1));
    const high = gr(blackBody(3033, 3));
    for (const c of [RAMP.rim, RAMP.glow, RAMP.core, SPARK]) {
      expect(gr(c)).toBeGreaterThan(low - 0.02);
      expect(gr(c)).toBeLessThan(high + 0.01);
    }
    expect(Math.abs(gr(RAMP.rim) - low)).toBeLessThan(0.02);
    expect(Math.abs(gr(RAMP.core) - high)).toBeLessThan(0.01);
    expect(gr(RAMP.rim)).toBeLessThan(gr(RAMP.glow));
    expect(gr(RAMP.glow)).toBeLessThan(gr(RAMP.core));
  });
});
