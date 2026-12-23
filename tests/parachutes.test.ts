import { describe, expect, it } from 'vitest';
import { fly, flyFrom } from '../scripts/lib/calibration';
import {
  CanopyKind,
  CanopyLook,
  ParachuteInput,
  breathOf,
  canopyShape,
  descentSpan,
  parachuteInput,
  parachuteLook,
  skirtDiameter,
  towedAxis,
  trailDirection,
} from '../src/render/parachutes';
import { CM_OUTLINE } from '../src/render/vehicle';
import { CHUTES, REEF_CUTTERS } from '../src/sim/constants';
import { chuteArea, deployChutes } from '../src/sim/descent';
import { Vec3, add, angleBetween, distance, dot, length, normalize, scale, sub, vec3 } from '../src/sim/math/vec3';
import { MISSION_PARAMS as P } from '../src/sim/mission/params';
import { SimState } from '../src/sim/state';

/** [RAY17]: reefing line diameters and projected diameters (m). */
const RAY17 = {
  DROGUE: { reef: [2.66, 3.53], projected: 4.91 },
  MAIN: { reef: [3.01, 5.95], projected: 24.75 },
} as const;
const STAGE_START = [0, REEF_CUTTERS[0], REEF_CUTTERS[1]];
const DROGUE_MET = P.nominal.drogueMet ?? NaN;
const MAINS_MET = P.nominal.mainsMet ?? NaN;

/** The widest point of a canopy: the canopy's center, as the physics places a released one. */
const widest = (c: CanopyLook): Vec3 => {
  let k = 0;
  for (let i = 1; i < c.profile.length; i++) if (c.profile[i][0] > c.profile[k][0]) k = i;
  return add(c.skirt, scale(c.axis, c.profile[k][1]));
};
const apex = (c: CanopyLook): Vec3 => add(c.skirt, scale(c.axis, c.profile[c.profile.length - 1][1]));
const kinds = (s: SimState): string[] => {
  const input = parachuteInput(s);
  return input ? [...new Set(parachuteLook(input).canopies.map((c) => c.kind))].sort() : [];
};
const lookOf = (s: SimState): CanopyLook[] => {
  const input = parachuteInput(s);
  if (!input) throw new Error('sin descenso');
  return [...parachuteLook(input).canopies];
};
/** Mean of the risers (attach → confluence) of a kind, and the direction the parachutes trail. */
const meanRiser = (canopies: readonly CanopyLook[], kind: CanopyKind): Vec3 => {
  const list = canopies.filter((c) => c.kind === kind);
  return scale(list.reduce((acc, c) => add(acc, sub(c.confluence, c.attach)), vec3()), 1 / list.length);
};

describe('paracaídas en 3D (render/parachutes.ts)', () => {
  // The nominal descent, flown with the interface (so the jettisoned parts exist) from a minute
  // before the drogues: snapshots at each step of the sequence.
  const pre = fly(P, DROGUE_MET - 60);
  const ui = (s: SimState): SimState => ({ ...s, headless: false, clock: { running: true, warp: 1 } });
  const before = flyFrom(ui(pre), DROGUE_MET - 3);
  const mortarT = (): number => {
    let s = before;
    while (!s.descent && s.t < DROGUE_MET) s = flyFrom(s, s.t + 0.1);
    return s.descent?.mortarT ?? NaN;
  };
  const tMortar = mortarT();
  const snap = new Map<string, SimState>();
  let w = before;
  const at = (name: string, t: number): void => {
    w = flyFrom(w, t);
    snap.set(name, w);
  };
  at('preMortar', tMortar - 0.3);
  at('fbcOnCapsule', tMortar + 0.8);
  const fbcT = (): number => snap.get('fbcOnCapsule')!.descent!.mortarT + 1.4;
  at('fbcTowed', fbcT() + 0.5);
  at('preDrogue', DROGUE_MET - 0.2);
  at('drogueReefed', DROGUE_MET + 2);
  at('drogueOpen', DROGUE_MET + 25);
  at('preMain', MAINS_MET - 0.3);
  at('mainEarly', MAINS_MET + 0.3);
  at('mainCutDrogues', MAINS_MET + 6);
  at('mainOpen', MAINS_MET + 40);
  // Afloat: the mains cut at the splashdown, falling, on the water and gone.
  const SPLASH_MET = P.nominal.splashdownMet ?? NaN;
  at('splash5', SPLASH_MET + 5);
  at('afloat40', SPLASH_MET + 40);
  at('afloat10m', SPLASH_MET + 600);

  it('el diámetro sigue al CdS de la física en cada etapa y en las rampas', () => {
    for (const kind of ['DROGUE', 'MAIN'] as const) {
      const spec = CHUTES[kind];
      const c = deployChutes(kind, 0)[0];
      // At the end of each ramp the physics reaches the stage's area: the skirt has the reefing
      // line's diameter and, fully open, the canopy the projected diameter.
      for (let k = 0; k < 3; k++) {
        const t = STAGE_START[k] + spec.ramps[k];
        const area = chuteArea(c, t);
        expect(area).toBeCloseTo(spec.stages[k], 9);
        const shape = canopyShape(kind, area);
        if (k < 2) expect(2 * shape.skirtR).toBeCloseTo(RAY17[kind].reef[k], 9);
        else expect(2 * shape.maxR).toBeCloseTo(RAY17[kind].projected, 9);
        expect(shape.extension).toBe(1);
      }
      // Along the ramps: never shrinking, and linear in time inside each ramp (as the CdS).
      let last = { skirt: 0, max: 0 };
      for (let t = 0; t <= 30; t += 0.05) {
        const shape = canopyShape(kind, chuteArea(c, t));
        expect(2 * shape.skirtR).toBeGreaterThanOrEqual(last.skirt - 1e-9);
        expect(shape.maxR).toBeGreaterThanOrEqual(last.max - 1e-9);
        expect(shape.maxR).toBeGreaterThanOrEqual(shape.skirtR);
        last = { skirt: 2 * shape.skirtR, max: shape.maxR };
      }
      for (let k = 0; k < 3; k++) {
        const t0 = STAGE_START[k];
        const t1 = t0 + spec.ramps[k];
        const d = (t: number): number => skirtDiameter(kind, chuteArea(c, t));
        expect(d((t0 + t1) / 2)).toBeCloseTo((d(t0) + d(t1)) / 2, 9);
        expect(d(t0 + 0.25 * (t1 - t0))).toBeCloseTo(0.75 * d(t0) + 0.25 * d(t1), 9);
      }
      // The gore length stays: a reefed canopy is taller than an open one.
      expect(canopyShape(kind, spec.stages[0]).height).toBeGreaterThan(canopyShape(kind, spec.stages[2]).height);
    }
    // In the flight: each canopy's skirt is the physics' (with its breathing, at most its amplitude).
    for (const name of ['drogueReefed', 'drogueOpen', 'mainEarly', 'mainOpen']) {
      const s = snap.get(name)!;
      for (const c of lookOf(s)) {
        if (c.released || (c.kind !== 'DROGUE' && c.kind !== 'MAIN')) continue;
        const chute = s.descent!.chutes.find((x) => x.id === c.id)!;
        const shape = canopyShape(c.kind, chuteArea(chute, s.t));
        const b = breathOf(c.kind, Number(c.id.split('-')[1]) - 1, s.t);
        expect(c.profile[0][0]).toBeGreaterThan(shape.skirtR * Math.min(1, b) - 1e-9);
        expect(c.profile[0][0]).toBeLessThan(shape.skirtR * Math.max(1, b) + 1e-9);
      }
    }
  });

  it('las bandas siguen al aire', () => {
    for (const [name, kind] of [
      ['drogueOpen', 'DROGUE'],
      ['mainOpen', 'MAIN'],
      ['fbcOnCapsule', 'FBCP'],
    ] as const) {
      const s = snap.get(name)!;
      const input = parachuteInput(s)!;
      const u = trailDirection(input.vAir, input.up);
      expect(dot(u, normalize(input.vAir))).toBeLessThan(-0.999999);
      const canopies = lookOf(s);
      // The cluster's risers, together, along the air; each one a few degrees off it (the mains'
      // confluences are a few meters apart, as in the photo).
      expect(angleBetween(normalize(meanRiser(canopies, kind)), u)).toBeLessThan(1e-9);
      for (const c of canopies.filter((x) => x.kind === kind)) {
        expect(angleBetween(normalize(sub(c.confluence, c.attach)), u)).toBeLessThan((8 * Math.PI) / 180);
        // The canopies lean out of the cluster, but trail behind.
        expect(angleBetween(c.axis, u)).toBeLessThan((25 * Math.PI) / 180);
        expect(dot(sub(c.skirt, c.attach), u)).toBeGreaterThan(0);
      }
    }
    // The risers attach on the capsule's axis (the bay's floor); the cover's parachutes on the cover.
    const s = snap.get('mainOpen')!;
    const axis = s.attitude.dir;
    for (const c of lookOf(s).filter((x) => x.kind === 'MAIN')) expect(distance(c.attach, scale(axis, 2.6 - CM_OUTLINE.center))).toBeLessThan(1e-9);
    // Under load, the mains as in NASA's photo: apex ~81 m from the capsule, skirt ~68 m.
    for (const c of lookOf(s).filter((x) => x.kind === 'MAIN')) {
      expect(length(apex(c))).toBeGreaterThan(75);
      expect(length(apex(c))).toBeLessThan(86);
      expect(length(c.skirt)).toBeGreaterThan(62);
      expect(length(c.skirt)).toBeLessThan(72);
    }
    // The capsule hangs on its own from them (hangAxes): 28° off the risers under the mains.
    const u = trailDirection(parachuteInput(s)!.vAir, parachuteInput(s)!.up);
    expect((angleBetween(axis, u) * 180) / Math.PI).toBeCloseTo(28, 0);
  });

  it('nada antes de su despliegue', () => {
    expect(parachuteInput(snap.get('preMortar')!)).toBeNull();
    expect(kinds(snap.get('fbcOnCapsule')!)).toEqual(['FBCP']);
    expect(kinds(snap.get('preDrogue')!)).toEqual(['FBCP']);
    expect(kinds(snap.get('drogueReefed')!)).toEqual(['DROGUE', 'FBCP']);
    expect(kinds(snap.get('preMain')!)).toEqual(['DROGUE', 'FBCP']);
    expect(kinds(snap.get('mainEarly')!)).toEqual(['DROGUE', 'FBCP', 'MAIN', 'PILOT']);
    // Without the interface there are no jettisoned parts: what follows them is not drawn either.
    const headless = { ...snap.get('fbcTowed')!, headless: true, debris: [] };
    expect(kinds(headless)).toEqual([]);
    // Before the forward bay cover goes, its parachutes hang from the cover on the capsule.
    const s = snap.get('fbcOnCapsule')!;
    for (const c of lookOf(s)) expect(distance(c.attach, scale(s.attitude.dir, 3.08 - CM_OUTLINE.center))).toBeLessThan(1e-9);
  });

  it('lo cortado o roto sigue a su parte desprendida', () => {
    // The drogues, cut when the mains come out, end up on their parts' simulated points.
    const s = snap.get('mainCutDrogues')!;
    const input = parachuteInput(s)!;
    const drogues = parachuteLook(input).canopies.filter((c) => c.kind === 'DROGUE');
    expect(drogues).toHaveLength(2);
    for (const c of drogues) {
      expect(c.released).toBe(true);
      const part = input.parts.find((b) => b.id === c.id)!;
      expect(distance(widest(c), part.rel)).toBeLessThan(1e-6);
      expect(angleBetween(c.axis, trailDirection(part.vAir, part.up))).toBeLessThan(1e-6);
    }
    // The cover's parachutes tow the jettisoned cover.
    const towed = parachuteInput(snap.get('fbcTowed')!)!;
    const fbc = towed.parts.find((b) => b.id === 'FBC')!;
    for (const c of parachuteLook(towed).canopies.filter((x) => x.kind === 'FBCP')) expect(distance(c.attach, fbc.rel)).toBeLessThan(1e-9);
    // Once its part is gone (it reached the surface), the canopy is not drawn.
    expect(parachuteLook({ ...input, parts: input.parts.filter((b) => b.kind !== 'DROGUE') }).canopies.some((c) => c.kind === 'DROGUE')).toBe(false);
    // A broken one is drawn torn, and follows its part too.
    const open = snap.get('mainOpen')!;
    const oi = parachuteInput(open)!;
    const broken: ParachuteInput = {
      ...oi,
      descent: { ...oi.descent, chutes: oi.descent.chutes.map((c) => (c.id === 'MAIN-2' ? { ...c, status: 'broken' as const, endedAt: open.t - 10 } : c)) },
      parts: [...oi.parts, { id: 'MAIN-2', kind: 'MAIN', rel: vec3(30, 60, 5), vAir: vec3(0, 0, -0.008), up: oi.up, since: open.t - 10 }],
    };
    const main2 = parachuteLook(broken).canopies.find((c) => c.id === 'MAIN-2')!;
    expect(main2.torn).toBe(true);
    expect(distance(widest(main2), vec3(30, 60, 5))).toBeLessThan(1e-6);
    // Its pilot goes with it.
    const pilot2 = parachuteLook(broken).canopies.find((c) => c.id === 'PILOT-2')!;
    expect(distance(pilot2.attach, apex(main2))).toBeLessThan(1e-9);
    // The jettisoned cover turns towards its parachutes.
    const dir = normalize(vec3(1, 0.2, 0));
    const u = normalize(vec3(0.2, 1, 0));
    expect(towedAxis(dir, u, 10, 10)).toEqual(dir);
    expect(angleBetween(towedAxis(dir, u, 10, 20), u)).toBeLessThan(1e-9);
    expect(angleBetween(towedAxis(dir, u, 10, 10.5), dir)).toBeGreaterThan(0);
  });

  it('determinista', () => {
    for (const name of ['fbcTowed', 'drogueReefed', 'mainEarly', 'mainCutDrogues', 'mainOpen']) {
      const s = snap.get(name)!;
      expect(parachuteLook(parachuteInput(s)!)).toEqual(parachuteLook(parachuteInput(s)!));
    }
    // The same instant reached in uneven frames: the same canopies (the parts' integration, to a millimeter).
    const from = snap.get('preMain')!;
    const once = flyFrom(from, MAINS_MET + 3);
    let steps = from;
    while (steps.t < MAINS_MET + 3 - 1e-9) steps = flyFrom(steps, Math.min(MAINS_MET + 3, steps.t + 0.37));
    const a = lookOf(once);
    const b = lookOf(steps);
    expect(b.map((c) => c.id)).toEqual(a.map((c) => c.id));
    a.forEach((c, i) => {
      expect(distance(c.skirt, b[i].skirt)).toBeLessThan(1e-3);
      expect(distance(c.attach, b[i].attach)).toBeLessThan(1e-3);
      expect(Math.abs(c.profile[0][0] - b[i].profile[0][0])).toBeLessThan(1e-6);
    });
  });

  it('los principales cortados al tocar el agua caen, se apoyan en el mar y se hunden', () => {
    const splashT = snap.get('afloat40')!.record.splash!.t;
    const seaOf = (s: SimState): NonNullable<ParachuteInput['sea']> => {
      const input = parachuteInput(s)!;
      expect(input.sea).toBeDefined();
      expect(input.sea!.splashT).toBe(splashT);
      return input.sea!;
    };
    // Falling, 5 s after: the three mains (and their pilots) straight above the water, collapsing.
    const falling = lookOf(snap.get('splash5')!);
    const up = seaOf(snap.get('splash5')!).up;
    const mainsFalling = falling.filter((c) => c.kind === 'MAIN');
    expect(mainsFalling.length).toBe(3);
    expect(falling.filter((c) => c.kind === 'PILOT').length).toBe(3);
    for (const c of mainsFalling) {
      expect(c.released).toBe(true);
      expect(angleBetween(c.axis, up)).toBeLessThan(1e-9);
      expect(dot(c.skirt, up)).toBeGreaterThan(5);
      expect(dot(c.skirt, up)).toBeLessThan(70);
      // Its lines never go under the water.
      expect(dot(c.confluence, up)).toBeGreaterThanOrEqual(0);
      expect(dot(c.attach, up)).toBeGreaterThanOrEqual(0);
    }
    // On the water, 40 s after: low domes spread around the capsule, without pilots.
    const lying = lookOf(snap.get('afloat40')!);
    const mainsLying = lying.filter((c) => c.kind === 'MAIN');
    expect(mainsLying.length).toBe(3);
    expect(lying.some((c) => c.kind === 'PILOT')).toBe(false);
    for (const c of mainsLying) {
      expect(Math.abs(dot(c.skirt, up))).toBeLessThan(1);
      const top = c.profile[c.profile.length - 1][1];
      expect(top).toBeLessThan(1.5);
      const widest = Math.max(...c.profile.map(([r]) => r));
      expect(2 * widest).toBeGreaterThan(0.5 * RAY17.MAIN.projected);
      // Clear of the capsule, around it.
      const horizontal = length(sub(c.skirt, scale(up, dot(c.skirt, up))));
      expect(horizontal).toBeGreaterThan(widest);
      expect(horizontal).toBeLessThan(40);
    }
    // Sunk in under 10 min ([CPAS26]).
    expect(lookOf(snap.get('afloat10m')!).filter((c) => c.kind === 'MAIN').length).toBe(0);
    // Deterministic.
    expect(parachuteLook(parachuteInput(snap.get('afloat40')!)!)).toEqual(parachuteLook(parachuteInput(snap.get('afloat40')!)!));
  });

  it('el encuadre de la cámara de la nave sigue al descenso', () => {
    expect(descentSpan(null, 0)).toBe(0);
    const ds = snap.get('mainOpen')!.descent!;
    expect(descentSpan(ds, ds.mortarT - 1)).toBe(0);
    expect(descentSpan(ds, ds.mortarT + 1)).toBeGreaterThan(30);
    expect(descentSpan(ds, ds.drogueT! + 1)).toBeGreaterThan(30);
    expect(descentSpan(ds, ds.mainT! + 1)).toBeGreaterThan(80);
    expect(descentSpan({ ...ds, fixed: vec3(1, 0, 0) }, ds.mainT! + 1)).toBe(0);
  });
});
