import { describe, expect, it } from 'vitest';
import { fly, flyFrom } from '../scripts/lib/calibration';
import { advance, entryAxes, produce } from '../src/sim/advance';
import { evaluateAlarms } from '../src/sim/alarms';
import { speedOfSound } from '../src/sim/atmosphere';
import { commsStatus } from '../src/sim/comms';
import {
  CM_RAISE_LEAD_TIME,
  CM_RAISE_NOMINAL_DURATION,
  ENTRY_CORRIDOR,
  G_CURVE_EMERGENCY,
  G_CURVE_RETURN,
  GM_EARTH,
  LANDING_ACCURACY,
  R_EARTH,
} from '../src/sim/constants';
import { airRelative, allowedDuration, cmAero, entryForces, exceedsCurve, liftDirection, liftFrame } from '../src/sim/entry';
import { perigeeRadiusForEntry } from '../src/sim/guidance';
import { add, angleBetween, dot, length, normalize, scale, sub, vec3 } from '../src/sim/math/vec3';
import { MISSION_PARAMS } from '../src/sim/mission/params';
import { orbitElements } from '../src/sim/orbit';
import { SimState, ephemerisOf } from '../src/sim/state';
import { totalMass } from '../src/sim/vehicle';

const P = MISSION_PARAMS;
const DEG = Math.PI / 180;

describe('aerodinámica de la cápsula ([AERO‑H], [AERO‑S])', () => {
  it('CD por Mach, L/D y ángulo de equilibrio por FMV', () => {
    const subsonic = cmAero(10, 0.5 * speedOfSound(10));
    expect(subsonic.mach).toBeCloseTo(0.5, 6);
    expect(subsonic.cd).toBeCloseTo(0.82, 6);
    expect(subsonic.ld).toBeCloseTo(0.18, 2);
    expect(subsonic.alpha / DEG).toBeCloseTo(170, 6);
    // At EI: FMV is the speed in kft/s (~36), L/D 0.245 and trim at ~163.5°.
    const ei = cmAero(121.92, 11);
    expect(ei.fmv).toBeCloseTo(11 / 0.3048, 6);
    expect(ei.ld).toBeCloseTo(0.245, 6);
    expect(ei.alpha / DEG).toBeGreaterThan(163);
    expect(ei.alpha / DEG).toBeLessThan(164);
    expect(ei.cd).toBeCloseTo(1.39, 6);
    // FMV blends Mach and kft/s without jumps at the edges of the blend (8.8 and 9.8 kft/s).
    for (const v of [8.8 * 0.3048, 9.8 * 0.3048]) {
      const a = cmAero(40, v - 1e-7);
      const b = cmAero(40, v + 1e-7);
      expect(Math.abs(a.fmv - b.fmv)).toBeLessThan(1e-4);
    }
  });

  it('la sustentación es perpendicular al aire, en el plano vertical con alabeo 0 y abajo con 180°', () => {
    const r = vec3(R_EARTH + 60, 0, 0);
    const v = vec3(-3, 10, 0.5);
    const vAir = airRelative(r, v);
    const f = liftFrame(r, vAir);
    const up = liftDirection(f, 0);
    expect(Math.abs(dot(up, vAir))).toBeLessThan(1e-12);
    expect(dot(up, normalize(r))).toBeGreaterThan(0.9);
    expect(dot(liftDirection(f, Math.PI), normalize(r))).toBeLessThan(-0.9);
    expect(Math.abs(dot(liftDirection(f, Math.PI / 2), normalize(r)))).toBeLessThan(0.35);
    const forces = entryForces(r, vAir, 9300);
    expect(forces.lift / forces.drag).toBeCloseTo(forces.aero.ld, 12);
    // The sensed axial load is the resultant projected on the axis: a bit less than the resultant.
    const total = (forces.drag * Math.hypot(1, forces.aero.ld)) / 9.80665;
    expect(forces.gx).toBeLessThan(total);
    expect(forces.gx).toBeGreaterThan(0.95 * total);
  });

  it('curvas de NASA‑STD‑3001: duración permitida y excedencia de una historia de g', () => {
    expect(allowedDuration(G_CURVE_RETURN, 5)).toBeCloseTo(90, 6);
    expect(allowedDuration(G_CURVE_RETURN, 3.9)).toBe(Infinity);
    expect(allowedDuration(G_CURVE_EMERGENCY, 8.8)).toBeCloseTo(120, 6);
    const flat = (g: number, seconds: number): number[] => Array.from({ length: seconds / 2 }, () => g);
    expect(exceedsCurve(flat(3.9, 600), 2, G_CURVE_RETURN)).toBe(false);
    expect(exceedsCurve(flat(5.2, 100), 2, G_CURVE_RETURN)).toBe(true);
    expect(exceedsCurve(flat(8, 100), 2, G_CURVE_EMERGENCY)).toBe(false);
    expect(exceedsCurve(flat(9, 130), 2, G_CURVE_EMERGENCY)).toBe(true);
  });
});

/** Changes the horizontal velocity so the two-body entry angle at EI is `fpaDeg`. */
function aimEntryAt(s: SimState, fpaDeg: number): SimState {
  const earth = ephemerisOf(s).earth(s.t);
  const r = sub(s.ship.r, earth.r);
  const v = sub(s.ship.v, earth.v);
  const up = normalize(r);
  const horizontal = normalize(sub(v, scale(up, dot(v, up))));
  const miss = (dv: number): number => {
    const el = orbitElements(r, add(v, scale(horizontal, dv)), GM_EARTH);
    return el.rp - perigeeRadiusForEntry(el.energy, fpaDeg);
  };
  let a = 0;
  let fa = miss(a);
  let b = 0.001;
  let fb = miss(b);
  for (let i = 0; i < 30 && Math.abs(fb) > 1e-7; i++) {
    const c = b - (fb * (b - a)) / (fb - fa);
    a = b;
    fa = fb;
    b = c;
    fb = miss(c);
  }
  return produce(s, (d) => {
    d.ship = { ...d.ship, v: add(d.ship.v, scale(horizontal, b)) };
  });
}

describe('entrada guiada hasta los paracaídas de frenado (etapa 2)', () => {
  // Before the CM/SM separation (EI − 20 min) of the nominal mission.
  const pre = fly(P, P.nominal.eiMet - 1500);
  const s = flyFrom(pre);
  const e = s.entry!;
  const eiT = s.record.ei!.t;

  it('la misión nominal llega a la altura de los de frenado a menos de 10 km del objetivo', () => {
    expect(s.outcome?.kind).toBe('success');
    const drogue = s.record.drogue!;
    expect(drogue.targetMiss).toBeLessThan(LANDING_ACCURACY);
    expect(drogue.aimMiss).toBeLessThan(LANDING_ACCURACY);
    // [SPL]: about ten minutes from EI to the drogues.
    expect((drogue.t - eiT) / 60).toBeGreaterThan(8);
    expect((drogue.t - eiT) / 60).toBeLessThan(12);
    expect(drogue.t).toBeCloseTo(P.nominal.drogueMet!, 0);
    for (const id of ['E13', 'E14', 'E15']) expect(s.markers.some((m) => m.eventId === id)).toBe(true);
    // The guidance converged all along and did not need the g-limiter.
    expect(e.guidance.converged).toBe(true);
    expect(s.log.filter((l) => l.t > eiT - 1500 && l.level === 'WARNING')).toEqual([]);
  });

  it('el encendido de elevación dura ~18 s en EI − 16 min y deja la EI en −5,66°', () => {
    const raise = s.record.cmRaise!;
    expect(Math.abs(eiT - raise.t - CM_RAISE_LEAD_TIME)).toBeLessThan(5);
    expect(raise.duration).toBeCloseTo(CM_RAISE_NOMINAL_DURATION, 0);
    expect(raise.dv).toBeGreaterThan(0);
    expect(s.record.ei!.fpaDeg).toBeCloseTo(ENTRY_CORRIDOR.target, 2);
  });

  it('pico de ~3,9 g y por debajo de la curva de la tripulación de regreso', () => {
    // [FB]: 3.9 g expected for Artemis II (Artemis I: 4.05 g).
    expect(e.gMax).toBeGreaterThan(3.3);
    expect(e.gMax).toBeLessThan(4.5);
    expect(e.gMax).toBeCloseTo(P.nominal.peakG!, 2);
    expect(exceedsCurve(e.gHistory, 2, G_CURVE_RETURN)).toBe(false);
  });

  it('apagón de radio de ~6 min que termina en EI + 7 min', () => {
    const start = e.blackoutStart! - eiT;
    const end = e.blackoutEnd! - eiT;
    expect(end).toBeGreaterThan(400);
    expect(end).toBeLessThan(440);
    expect((end - start) / 60).toBeGreaterThan(5.5);
    expect((end - start) / 60).toBeLessThan(7.5);
    const mid = flyFrom(pre, eiT + 0.5 * (start + end));
    const link = commsStatus(mid.ship.r, mid.t, ephemerisOf(mid), mid.ship.v);
    expect(link.los).toBe(true);
    expect(link.cause).toBe('PLASMA');
  });

  it('el calor acumulado se integra con el estado', () => {
    // Sutton–Graves at the stagnation point: ~100 W/cm² of peak flux.
    expect(e.fluxMax).toBeGreaterThan(60);
    expect(e.fluxMax).toBeLessThan(160);
    expect(e.heat).toBeGreaterThan(5000);
    expect(e.heat).toBeLessThan(60000);
  });

  it('la cápsula vuela en el ángulo de equilibrio, con el escudo por delante', () => {
    const cm = flyFrom(pre, eiT + 100);
    const axes = entryAxes(cm);
    const earth = ephemerisOf(cm).earth(cm.t);
    const vAir = airRelative(sub(cm.ship.r, earth.r), sub(cm.ship.v, earth.v));
    const alpha = cmAero(length(sub(cm.ship.r, earth.r)) - R_EARTH, length(vAir)).alpha;
    expect(angleBetween(axes.x, normalize(scale(vAir, -1)))).toBeCloseTo(Math.PI - alpha, 6);
    expect(angleBetween(cm.attitude.dir, axes.x)).toBeLessThan(1e-6);
    expect(totalMass(cm.vehicle, cm.propulsion.prop)).toBeLessThan(11000);
  });

  it('da el mismo resultado avanzando en frames desparejos a lo largo de la entrada', () => {
    let f = pre;
    for (let i = 0; i < 2000 && !f.outcome; i++) f = advance(f, 7.3, Infinity);
    expect(f.outcome?.kind).toBe('success');
    const a = f.record.drogue!;
    const b = s.record.drogue!;
    expect(Math.abs(a.t - b.t)).toBeLessThan(0.01);
    expect(Math.abs(a.aimMiss - b.aimMiss)).toBeLessThan(0.01);
    expect(Math.abs(f.entry!.gMax - e.gMax)).toBeLessThan(1e-3);
    expect(f.entry!.guidance.reversals).toBe(e.guidance.reversals);
    // The raise burn starts at a fixed point on the Kepler EI estimate, solved to 1 ms: that leaves
    // ~2 m and ~1 ms at the drogues between the two runs (measured), and 3·10⁻⁶ in the heat.
    expect(Math.abs(f.entry!.heat - e.heat) / e.heat).toBeLessThan(2e-5);
    expect(Math.abs(f.entry!.blackoutEnd! - e.blackoutEnd!)).toBeLessThan(0.01);
  });

  it('con la interfaz, el warp baja a ×10 en la EI y el frame termina ahí (D12)', () => {
    let w: SimState = { ...pre, headless: false, clock: { running: true, warp: 1000 } };
    for (let i = 0; i < 100 && w.clock.warp === 1000 && !w.outcome; i++) w = advance(w, 1000, Infinity);
    expect(w.clock.warp).toBe(10);
    expect(w.clock.running).toBe(true);
    expect(w.warpRestore).toBeNull();
    expect(w.t).toBeCloseTo(eiT, 1);
  });

  describe('finales por física', () => {
    // After the raise burn (EI − 16 min): nothing corrects the angle any more.
    const late = flyFrom(pre, P.nominal.eiMet - 900);

    it('demasiado rasante: rebota fuera de la atmósfera', () => {
      const shallow = flyFrom(aimEntryAt(late, -4.7));
      expect(shallow.outcome?.kind).toBe('entry-skip');
      expect(shallow.record.ei!.fpaDeg).toBeCloseTo(-4.7, 1);
      expect(shallow.record.drogue).toBeNull();
      expect(shallow.markers.some((m) => m.eventId === 'E14')).toBe(true);
    });

    it('apenas rasante: el rol inicial va con la sustentación hacia abajo y la captura', () => {
      const slight = flyFrom(aimEntryAt(late, -5.3));
      expect(slight.entry!.guidance.initialBank).toBe(Math.PI);
      expect(slight.outcome?.kind).toBe('success');
    });

    it('demasiado empinada: WARNING predictivo de g y, más empinada, fracaso por lo volado', () => {
      let steep = aimEntryAt(late, -7.5);
      let warned = false;
      while (!steep.outcome && !warned) {
        const next = flyFrom(steep, steep.t + 10);
        if (next === steep) break;
        steep = next;
        // Headless states do not merge alarms: evaluated directly.
        warned = evaluateAlarms(steep).some((a) => a.id === 'g-limit' && a.level === 'WARNING');
      }
      expect(warned).toBe(true);
      const crushed = flyFrom(aimEntryAt(late, -11));
      expect(crushed.outcome?.kind).toBe('entry-g');
      expect(crushed.entry!.gMax).toBeGreaterThan(20);
    });
  });
});
