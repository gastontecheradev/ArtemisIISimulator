import { describe, expect, it } from 'vitest';
import { fly, flyFrom } from '../scripts/lib/calibration';
import { advance, descentAxes, entryAxes, produce } from '../src/sim/advance';
import { evaluateAlarms } from '../src/sim/alarms';
import { capcomFeed } from '../src/sim/capcom';
import { fireDrogueDeploy, fireMainDeploy, fireRiserCut } from '../src/sim/commands';
import { airDensity, airVelocity, speedOfSound } from '../src/sim/atmosphere';
import { commsStatus } from '../src/sim/comms';
import {
  BAGS_START,
  CHUTES,
  CPAS_ENABLE_ALTITUDE,
  FT_TO_KM,
  CM_RAISE_LEAD_TIME,
  CM_RAISE_NOMINAL_DURATION,
  DROGUE_DEPLOY_DELAY,
  ENTRY_CORRIDOR,
  FBC_JETTISON_DELAY,
  G_CURVE_EMERGENCY,
  G_CURVE_RETURN,
  GM_EARTH,
  HANG_ANGLE_DROGUE,
  HANG_ANGLE_MAIN,
  LANDING_ACCURACY,
  MAIN_DEPLOY_ALTITUDE,
  MPH_TO_KMS,
  R_EARTH,
  SHUTDOWN_AFTER_SPLASH,
  SPLASH_MAX_SPEED,
  SPLASH_MAX_SPEED_TWO_MAINS,
} from '../src/sim/constants';
import { Chute, breaksChute, chuteArea, deployChutes, splashLimit } from '../src/sim/descent';
import { airRelative, allowedDuration, cmAero, entryForces, exceedsCurve, liftDirection, liftFrame } from '../src/sim/entry';
import { perigeeRadiusForEntry } from '../src/sim/guidance';
import { tr } from '../src/sim/i18n';
import { add, angleBetween, dot, length, normalize, rotateZ, scale, sub, vec3 } from '../src/sim/math/vec3';
import { computeEntryForecast, entrySteps, nextEntryStep } from '../src/sim/mission/entryForecast';
import { MISSION_PARAMS } from '../src/sim/mission/params';
import { displayPhaseLabel } from '../src/sim/mission/phases';
import { firstIncompleteProcedure, procedureComplete, procedureView } from '../src/sim/mission/procedures';
import { timelineStatus } from '../src/sim/mission/timeline';
import { isWaterAt, trackLatLon } from '../src/sim/mission/trackWater';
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

describe('entrada guiada, paracaídas y amerizaje (etapas 2 y 3)', () => {
  // Before the CM/SM separation (EI − 20 min) of the nominal mission.
  const pre = fly(P, P.nominal.eiMet - 1500);
  const s = flyFrom(pre);
  const e = s.entry!;
  const eiT = s.record.ei!.t;

  it('la misión nominal llega a los de frenado a menos de 10 km del objetivo', () => {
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

  it('da el mismo resultado avanzando en frames desparejos hasta el apagado final', () => {
    let f = pre;
    for (let i = 0; i < 2000 && !f.outcome; i++) f = advance(f, 7.3, Infinity);
    expect(f.outcome?.kind).toBe('success');
    expect(Math.abs(f.outcome!.t - s.outcome!.t)).toBeLessThan(0.01);
    const fs = f.record.splash!;
    const ss = s.record.splash!;
    expect(Math.abs(fs.t - ss.t)).toBeLessThan(0.01);
    expect(Math.abs(fs.speed - ss.speed)).toBeLessThan(1e-6);
    expect(Math.abs(fs.targetMiss - ss.targetMiss)).toBeLessThan(0.01);
    // The raise burn's ~1 ms difference leaves a few mg of propellant between the two runs.
    expect(Math.abs(fs.mass - ss.mass)).toBeLessThan(1e-3);
    expect(Math.abs(f.record.mains!.t - s.record.mains!.t)).toBeLessThan(0.01);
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
      expect(shallow.descent).toBeNull();
      expect(shallow.markers.some((m) => m.eventId === 'E14')).toBe(true);
    });

    it('apenas rasante: el rol inicial va con la sustentación hacia abajo y la captura', () => {
      const slight = flyFrom(aimEntryAt(late, -5.3));
      expect(slight.entry!.guidance.initialBank).toBe(Math.PI);
      expect(slight.outcome?.kind).toBe('success');
      expect(slight.record.splash!.water).toBe(true);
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

describe('paracaídas: áreas por etapa, carga y máscara de agua (etapa 3)', () => {
  it('áreas de arrastre por etapa de [RAY17] unidas por rampas de inflado, con cortadores a los 8 y 16 s', () => {
    const [drogue] = deployChutes('DROGUE', 100);
    const [main] = deployChutes('MAIN', 100);
    expect(chuteArea(drogue, 99)).toBe(0);
    expect(chuteArea(drogue, 100)).toBe(0);
    expect(chuteArea(drogue, 100 + CHUTES.DROGUE.ramps[0])).toBeCloseTo(10.5, 9);
    expect(chuteArea(drogue, 107.9)).toBeCloseTo(10.5, 9);
    expect(chuteArea(drogue, 108 + CHUTES.DROGUE.ramps[1] / 2)).toBeCloseTo((10.5 + 14.7) / 2, 9);
    expect(chuteArea(drogue, 130)).toBeCloseTo(23.2, 9);
    expect(chuteArea(main, 100 + CHUTES.MAIN.ramps[0])).toBeCloseTo(40, 9);
    expect(chuteArea(main, 115)).toBeCloseTo(162, 9);
    expect(chuteArea(main, 200)).toBeCloseTo(CHUTES.MAIN.stages[2], 9);
    // Continuous: no jump at the cutters.
    for (const t of [108, 116]) expect(Math.abs(chuteArea(main, t + 1e-9) - chuteArea(main, t - 1e-9))).toBeLessThan(1e-6);
    const cut: Chute = { ...main, status: 'cut', endedAt: 150 };
    expect(chuteArea(cut, 200)).toBe(0);
    // [CPF]: 24 lines of ≥ 5,000 lb and 80 of ≥ 1,500 lb, ~534 kN on each parachute.
    expect(CHUTES.DROGUE.strength / 1000).toBeCloseTo(534, 0);
    expect(CHUTES.MAIN.strength / 1000).toBeCloseTo(534, 0);
  });

  it('límite del amerizaje: 20 mph con los tres principales y 33 ft/s con dos ([ROD11])', () => {
    const mains = deployChutes('MAIN', 100);
    const lose = (n: number, status: Chute['status']): Chute[] => mains.map((c, i) => (i < n ? { ...c, status, endedAt: 150 } : c));
    expect(SPLASH_MAX_SPEED_TWO_MAINS * 1000).toBeCloseTo(10.058, 3);
    expect(splashLimit(mains)).toBe(SPLASH_MAX_SPEED);
    expect(splashLimit(lose(1, 'cut'))).toBe(SPLASH_MAX_SPEED_TWO_MAINS);
    expect(splashLimit(lose(1, 'broken'))).toBe(SPLASH_MAX_SPEED_TWO_MAINS);
    expect(splashLimit(lose(2, 'broken'))).toBe(SPLASH_MAX_SPEED);
    expect(splashLimit([])).toBe(SPLASH_MAX_SPEED);
    // The drogues do not count as mains.
    expect(splashLimit([...deployChutes('DROGUE', 100), ...lose(2, 'cut')])).toBe(SPLASH_MAX_SPEED);
  });

  it('un principal abierto del todo a la velocidad de los de frenado se rompe; rizado, no', () => {
    // [SPL]: drogues at 23,400 ft and 479 ft/s.
    const rho = airDensity(23400 * 0.0003048);
    const q = 0.5 * rho * (479 * 0.3048) ** 2;
    expect(breaksChute('MAIN', q * CHUTES.MAIN.stages[2])).toBe(true);
    expect(breaksChute('MAIN', q * CHUTES.MAIN.stages[0])).toBe(false);
    expect(breaksChute('DROGUE', q * CHUTES.DROGUE.stages[2])).toBe(false);
  });

  it('máscara de tierra y agua a lo largo de la traza, de la textura de NASA', () => {
    const at = (deg: number): boolean => isWaterAt(deg * (Math.PI / 180));
    // The nominal splashdown (~790 km east of LC‑39B, 28.4° N 72.6° W) is open Atlantic.
    const splash = trackLatLon(P.nominal.landingTarget!.angleDeg * (Math.PI / 180));
    expect(splash.lat).toBeCloseTo(28.39, 1);
    expect(splash.lon).toBeCloseTo(-72.63, 1);
    expect(at(P.nominal.landingTarget!.angleDeg)).toBe(true);
    // The pad, central Florida and the EI sub-point (Mexico) are land; the Gulf of Mexico is water.
    expect(at(0)).toBe(false);
    expect(at(-1)).toBe(false);
    expect(at(-21.25)).toBe(false);
    expect(at(-8)).toBe(true);
    // The coast is ~2 km east of the pad (plan §4.2 and COASTLINE, ±1 km).
    expect(at(0.03)).toBe(true);
  });
});

describe('descenso con paracaídas y amerizaje (etapa 3)', () => {
  const pre = fly(P, P.nominal.eiMet - 1500);
  const s = flyFrom(pre);
  const eiT = s.record.ei!.t;
  const drogue = s.record.drogue!;
  const mains = s.record.mains!;
  const splash = s.record.splash!;
  const ds = s.descent!;

  it('secuencia de [SPL]: ~10 min de la EI a los de frenado, ~1 min a los principales y ~3 min al agua', () => {
    expect((drogue.t - eiT) / 60).toBeGreaterThan(9);
    expect((drogue.t - eiT) / 60).toBeLessThan(12);
    expect((mains.t - drogue.t) / 60).toBeGreaterThan(0.5);
    expect((mains.t - drogue.t) / 60).toBeLessThan(2);
    expect((splash.t - mains.t) / 60).toBeGreaterThan(2);
    expect((splash.t - mains.t) / 60).toBeLessThan(4);
    // [SPL]: EI 19:53, splashdown 20:07.
    expect((splash.t - eiT) / 60).toBeGreaterThan(13);
    expect((splash.t - eiT) / 60).toBeLessThan(16);
    // [FBC15]: cover 1.4 s after its mortars; drogues 1 s later (assumption), near 23,400 ft.
    expect(ds.fbcT! - ds.mortarT).toBeCloseTo(FBC_JETTISON_DELAY, 6);
    expect(ds.drogueT! - ds.fbcT!).toBeCloseTo(DROGUE_DEPLOY_DELAY, 6);
    expect(drogue.t).toBeCloseTo(ds.drogueT!, 9);
    expect(s.log.some((l) => l.text.includes('ft') && Math.abs(l.t - ds.mortarT) < 1e-6)).toBe(true);
    expect(mains.altitude).toBeCloseTo(MAIN_DEPLOY_ALTITUDE, 6);
    expect(splash.t).toBeCloseTo(P.nominal.splashdownMet!, 0);
  });

  it('velocidades de [SPL] y [CPF]: ~146 m/s en los de frenado, < 61 m/s a 5.400 ft y ~7,6 m/s al agua', () => {
    expect(drogue.speed * 1000).toBeGreaterThan(131);
    expect(drogue.speed * 1000).toBeLessThan(161);
    expect(mains.speed * 1000).toBeLessThan(61);
    expect(splash.speed * 1000).toBeGreaterThan(7.6 * 0.97);
    expect(splash.speed * 1000).toBeLessThan(7.6 * 1.03);
    expect(splash.speed).toBeLessThanOrEqual(SPLASH_MAX_SPEED);
    expect(splash.speed).toBeCloseTo(17 * MPH_TO_KMS, 3);
    // Nothing broke in the nominal.
    expect(ds.chutes.every((c) => c.status === 'cut')).toBe(true);
  });

  it('amerriza en el agua a menos de 10 km del objetivo y termina en el apagado final, 15 min después (E15, [PK])', () => {
    expect(splash.water).toBe(true);
    expect(splash.targetMiss).toBeLessThan(LANDING_ACCURACY);
    expect(s.outcome?.kind).toBe('success');
    expect(s.outcome!.t - splash.t).toBeCloseTo(SHUTDOWN_AFTER_SPLASH, 6);
    expect(s.markers.find((m) => m.eventId === 'E15')!.t).toBeCloseTo(splash.t, 9);
    // Afloat it stays on the Earth-fixed point, at sea level, moving with the surface.
    const earth = ephemerisOf(s).earth(s.t);
    expect(length(sub(s.ship.r, earth.r))).toBeCloseTo(R_EARTH, 6);
    expect(length(sub(s.ship.v, airVelocity(s.ship.r, earth)))).toBeLessThan(1e-9);
    for (const key of ['log.riserCut', 'log.bags', 'log.bagsFull', 'log.rcsSafe', 'log.shutdown'] as const) {
      expect(s.log.some((l) => l.t > splash.t - 1e-6 && l.text === tr(key)), key).toBe(true);
    }
    // Upright afloat.
    expect(angleBetween(s.attitude.dir, normalize(sub(s.ship.r, earth.r)))).toBeLessThan(1e-9);
  });

  it('masa al agua contra los 9.299 kg de [ORG]', () => {
    const shed = CHUTES.MAIN.count * CHUTES.MAIN.mass;
    const floating = totalMass(s.vehicle, s.propulsion.prop);
    expect(splash.mass - floating).toBeCloseTo(shed, 6);
    expect(Math.abs(floating - 9299) / 9299).toBeLessThan(0.05);
    expect(floating).toBeCloseTo(P.nominal.floatMass!, 3);
  });

  it('cuelga 7° bajo los de frenado y 28° bajo los principales, alineada con la velocidad horizontal', () => {
    const angleToRiser = (x: SimState): number => {
      const earth = ephemerisOf(x).earth(x.t);
      return angleBetween(x.attitude.dir, normalize(scale(sub(x.ship.v, airVelocity(x.ship.r, earth)), -1)));
    };
    const underDrogues = flyFrom(pre, drogue.t + 30);
    expect(angleToRiser(underDrogues)).toBeCloseTo(HANG_ANGLE_DROGUE, 6);
    const underMains = flyFrom(pre, mains.t + 30);
    expect(angleToRiser(underMains)).toBeCloseTo(HANG_ANGLE_MAIN, 6);
    // Below 1 mm/s of horizontal speed the heading is the one it had: a fixed point, not exact.
    expect(angleBetween(underMains.attitude.dir, descentAxes(underMains)!.x)).toBeLessThan(1e-3);
    // Tilted toward the horizontal velocity (the low edge leads, [CPAS26]), while there is some: with
    // no wind in the model it dies out within half a minute under the mains.
    const early = flyFrom(pre, mains.t + 5);
    const earth = ephemerisOf(early).earth(early.t);
    const up = normalize(sub(early.ship.r, earth.r));
    const vAir = sub(early.ship.v, airVelocity(early.ship.r, earth));
    const horizontal = sub(vAir, scale(up, dot(vAir, up)));
    expect(length(horizontal)).toBeGreaterThan(1e-6);
    const tilt = normalize(sub(early.attitude.dir, scale(up, dot(early.attitude.dir, up))));
    expect(angleBetween(tilt, normalize(horizontal))).toBeLessThan(1e-6);
  });

  it('con la interfaz, el warp baja a ×1 al abrirse los de frenado y el frame termina ahí (D12)', () => {
    let w: SimState = { ...flyFrom(pre, drogue.t - 60), headless: false, clock: { running: true, warp: 10 } };
    for (let i = 0; i < 100 && w.clock.warp === 10 && !w.outcome; i++) w = advance(w, 10, Infinity);
    expect(w.clock.warp).toBe(1);
    expect(w.warpRestore).toBeNull();
    expect(w.t).toBeCloseTo(drogue.t, 6);
    // The cover and the parachutes leave as parts of their own.
    expect(w.debris.some((b) => b.kind === 'FBC')).toBe(true);
  });

  describe('finales de D11', () => {
    const afterMains = flyFrom(pre, mains.t + 0.5);
    /** Takes parachutes out of the cluster (not deployed: still packed, with their mass). */
    const without = (x: SimState, ids: readonly string[]): SimState =>
      produce(x, (d) => {
        d.descent = { ...d.descent!, chutes: d.descent!.chutes.map((c) => (ids.includes(c.id) ? { ...c, status: 'cut', endedAt: d.t } : c)) };
      });

    it('con un principal menos amerriza a ≤ 9,3 m/s y cuenta como amerizaje ([CPF]: tolera perder uno; [ROD11]: ≤ 33 ft/s)', () => {
      const two = flyFrom(without(afterMains, ['MAIN-3']));
      const v = two.record.splash!.speed * 1000;
      expect(v).toBeLessThanOrEqual(9.3);
      expect(v).toBeGreaterThan(7.6 * Math.sqrt(1.4));
      // Above the 20 mph of the full set, below the 33 ft/s allowed under two mains.
      expect(two.record.splash!.speed).toBeGreaterThan(SPLASH_MAX_SPEED);
      expect(two.record.splash!.speed).toBeLessThanOrEqual(SPLASH_MAX_SPEED_TWO_MAINS);
      expect(two.outcome?.kind).toBe('success');
      expect(two.markers.some((m) => m.eventId === 'E15')).toBe(true);
    });

    it('con un solo principal golpea el agua demasiado rápido', () => {
      const one = flyFrom(without(afterMains, ['MAIN-2', 'MAIN-3']));
      expect(one.outcome?.kind).toBe('splash-fast');
      expect(one.record.splash!.speed).toBeGreaterThan(SPLASH_MAX_SPEED_TWO_MAINS);
      expect(one.markers.some((m) => m.eventId === 'E15')).toBe(false);
    });

    it('principales abiertos a la velocidad de los de frenado: se rompen y la cápsula llega rápido al agua', () => {
      const atDrogues = flyFrom(pre, drogue.t + 0.5);
      const forced = produce(atDrogues, (d) => {
        // Mains already fully open, as if deployed long ago (and no main deploy at 5,400 ft).
        const open = deployChutes('MAIN', d.t - 100);
        d.descent = { ...d.descent!, mainT: d.t, chutes: [...d.descent!.chutes, ...open] };
      });
      const next = advance({ ...forced, clock: { running: true, warp: 1 } }, 0.1, Infinity);
      expect(next.descent!.chutes.filter((c) => c.kind === 'MAIN').every((c) => c.status === 'broken')).toBe(true);
      expect(next.log.some((l) => l.level === 'WARNING')).toBe(true);
      const end = flyFrom(next);
      expect(end.outcome?.kind).toBe('chutes-broken');
    });

    it('sobre tierra: fracaso aunque baje con los principales', () => {
      // Moved ~8° west along the track, over Florida, with the same air-relative state.
      const moved = produce(afterMains, (d) => {
        const earth = ephemerisOf(d).earth(d.t);
        const phi = (-8 * Math.PI) / 180;
        d.ship = { r: add(earth.r, rotateZ(sub(d.ship.r, earth.r), phi)), v: add(earth.v, rotateZ(sub(d.ship.v, earth.v), phi)) };
      });
      const land = flyFrom(moved);
      expect(land.outcome?.kind).toBe('land');
      expect(land.record.splash!.water).toBe(false);
      expect(land.record.splash!.speed).toBeLessThanOrEqual(SPLASH_MAX_SPEED);
    });
  });
});

describe('panel y textos de la entrada y el descenso (etapa 4)', () => {
  const pre = fly(P, P.nominal.eiMet - 1500);
  const end = flyFrom(pre);
  const eiT = end.record.ei!.t;
  const ds = end.descent!;
  const splash = end.record.splash!;
  /** Headless states compute neither the forecast nor the link: attached here as the interface does. */
  const withForecast = (x: SimState): SimState => ({ ...x, entryForecast: computeEntryForecast(x, null) });
  const withLink = (x: SimState): SimState => ({ ...x, comms: commsStatus(x.ship.r, x.t, ephemerisOf(x), x.ship.v) });
  const armed = (x: SimState): SimState => ({ ...x, switches: { ...x.switches, pyroArm: true } });
  const altitudeOf = (x: SimState): number => length(sub(x.ship.r, ephemerisOf(x).earth(x.t).r)) - R_EARTH;
  const lastLog = (x: SimState) => x.log[x.log.length - 1];
  const late = flyFrom(pre, P.nominal.eiMet - 900);

  it('el pronóstico del regreso coincide con el vuelo nominal, antes y después de la EI', () => {
    for (const x of [late, flyFrom(pre, eiT + 200)]) {
      const f = computeEntryForecast(x, null)!;
      expect(f.skip).toBe(false);
      expect(f.water).toBe(true);
      expect(f.targetMiss!).toBeLessThan(LANDING_ACCURACY);
      expect(Math.abs(f.drogueT! - ds.drogueT!)).toBeLessThan(15);
      expect(Math.abs(f.mainsT! - ds.mainT!)).toBeLessThan(15);
      expect(Math.abs(f.splashT! - splash.t)).toBeLessThan(15);
      expect(f.splashSpeed! / splash.speed).toBeCloseTo(1, 1);
      // The dashed path runs from the capsule down to the water.
      expect(f.path.length).toBeGreaterThan(50);
      expect(f.path[0].t).toBe(x.t);
      const ids = evaluateAlarms({ ...x, entryForecast: f }).map((a) => a.id);
      expect(ids).not.toContain('skip');
      expect(ids).not.toContain('land');
      expect(ids).not.toContain('landing-miss');
    }
  });

  it('WARNING de rebote predicho antes de una EI demasiado rasante', () => {
    const shallow = withForecast(aimEntryAt(late, -4.7));
    expect(shallow.entryForecast!.skip).toBe(true);
    expect(shallow.entryForecast!.splashT).toBeNull();
    const alarms = evaluateAlarms(shallow);
    expect(alarms.find((a) => a.id === 'skip')?.level).toBe('WARNING');
    expect(alarms.find((a) => a.id === 'skip')?.text).toBe('REBOTE PREDICHO');
  });

  describe('bajo los principales', () => {
    const afterMains = flyFrom(pre, ds.mainT! + 20);
    /** The same air-relative state moved along the track (positive = east). */
    const moved = (deg: number): SimState =>
      produce(afterMains, (d) => {
        const earth = ephemerisOf(d).earth(d.t);
        const phi = deg * DEG;
        d.ship = { r: add(earth.r, rotateZ(sub(d.ship.r, earth.r), phi)), v: add(earth.v, rotateZ(sub(d.ship.v, earth.v), phi)) };
      });

    it('WARNING de contacto con tierra predicho sobre Florida', () => {
      const land = withForecast(moved(-8));
      expect(land.entryForecast!.water).toBe(false);
      expect(evaluateAlarms(land).find((a) => a.id === 'land')?.level).toBe('WARNING');
    });

    it('CAUTION de amerizaje predicho a más de 10 km del objetivo', () => {
      const off = withForecast(moved(0.2));
      expect(off.entryForecast!.water).toBe(true);
      expect(off.entryForecast!.targetMiss!).toBeGreaterThan(LANDING_ACCURACY);
      expect(evaluateAlarms(off).find((a) => a.id === 'landing-miss')?.level).toBe('CAUTION');
      expect(evaluateAlarms(withForecast(afterMains)).some((a) => a.id === 'landing-miss')).toBe(false);
    });
  });

  it('el apagón es su propia CAUTION (no la pérdida de señal detrás de la Luna)', () => {
    const mid = withLink(flyFrom(pre, 0.5 * (end.entry!.blackoutStart! + end.entry!.blackoutEnd!)));
    const alarms = evaluateAlarms(mid);
    expect(alarms.find((a) => a.id === 'blackout')?.level).toBe('CAUTION');
    expect(alarms.some((a) => a.id === 'los')).toBe(false);
    expect(evaluateAlarms(withLink(flyFrom(pre, end.entry!.blackoutEnd! + 5))).some((a) => a.id === 'blackout')).toBe(false);
  });

  it('CAUTION de paracaídas roto', () => {
    const x = produce(flyFrom(pre, ds.drogueT! + 20), (d) => {
      d.descent = { ...d.descent!, chutes: d.descent!.chutes.map((c, i) => (i === 0 ? { ...c, status: 'broken', endedAt: d.t } : c)) };
    });
    expect(evaluateAlarms(x).find((a) => a.id === 'chute-broken')?.level).toBe('CAUTION');
    expect(evaluateAlarms(flyFrom(pre, ds.drogueT! + 20)).some((a) => a.id === 'chute-broken')).toBe(false);
  });

  describe('palancas de respaldo (D6)', () => {
    it('sin Pyro Arm no hacen nada', () => {
      const x = flyFrom(pre, ds.mortarT - 10);
      const y = fireDrogueDeploy(x);
      expect(y.descent).toBeNull();
      expect(lastLog(y).text).toBe(tr('cmd.pyroSafeBackup'));
    });

    it('Drogue Deploy: sin efecto sobre 35.000 ft; más abajo dispara los morteros antes de tiempo', () => {
      const high = armed(flyFrom(pre, eiT + 200));
      expect(altitudeOf(high)).toBeGreaterThan(CPAS_ENABLE_ALTITUDE);
      const a = fireDrogueDeploy(high);
      expect(a.descent).toBeNull();
      expect(lastLog(a).level).toBe('CAUTION');
      expect(a.switches.pyroArm).toBe(true);
      const low = armed(flyFrom(pre, ds.mortarT - 10));
      expect(altitudeOf(low)).toBeLessThan(CPAS_ENABLE_ALTITUDE);
      const b = fireDrogueDeploy(low);
      expect(b.descent!.mortarT).toBe(low.t);
      expect(b.switches.pyroArm).toBe(false);
      expect(b.log.some((l) => l.level === 'WARNING' && l.text.startsWith('Drogue Deploy (respaldo)'))).toBe(true);
      const f = flyFrom(b);
      expect(f.descent!.drogueT!).toBeLessThan(ds.drogueT!);
      expect(f.outcome?.kind).toBe('success');
    });

    it('Main Deploy: sin efecto con la cubierta puesta; antes de los de frenado los principales se rompen', () => {
      const covered = armed(flyFrom(pre, ds.mortarT + 0.5));
      expect(lastLog(fireMainDeploy(covered)).text).toBe(tr('log.bk.mainCover'));
      // Right after the cover leaves (~154 m/s): reefed mains, and the second stage breaks their lines.
      const early = fireMainDeploy(armed(flyFrom(pre, ds.mortarT + 1.6)));
      expect(early.descent!.mainT).toBe(early.t);
      expect(early.switches.pyroArm).toBe(false);
      expect(flyFrom(early).outcome?.kind).toBe('chutes-broken');
      // Under the drogues the mains survive and the capsule splashes down as in the nominal.
      const under = fireMainDeploy(armed(flyFrom(pre, ds.drogueT! + 20)));
      expect(under.descent!.chutes.filter((c) => c.kind === 'DROGUE').every((c) => c.status === 'cut')).toBe(true);
      expect(flyFrom(under).outcome?.kind).toBe('success');
    });

    it('Riser Cut en el aire corta todo; a flote, Upright Deploy adelanta las bolsas', () => {
      const cut = fireRiserCut(armed(flyFrom(pre, ds.mainT! + 60)));
      expect(cut.descent!.chutes.some((c) => c.status === 'open')).toBe(false);
      expect(flyFrom(cut).outcome?.kind).toBe('splash-fast');
      const afloat = armed(flyFrom(pre, splash.t + 20));
      expect(afloat.descent!.bagsAt).toBeCloseTo(splash.t + BAGS_START, 6);
      const bags = fireRiserCut(afloat);
      expect(bags.descent!.bagsAt).toBe(afloat.t);
      expect(lastLog(bags).text).toBe(tr('log.bk.bags'));
      expect(lastLog(fireRiserCut(armed(bags))).text).toBe(tr('log.bk.bagsLate'));
    });
  });

  it('Houston habla en la entrada y el descenso, y calla durante el apagón', () => {
    const feed = capcomFeed(end);
    const has = (part: string): boolean => feed.some((m) => m.text.includes(part));
    expect(has('go para la separación CM/SM')).toBe(true);
    expect(has('encendido de elevación con los propulsores')).toBe(true);
    expect(has('Buen encendido de elevación')).toBe(true);
    expect(has('los perdemos por el plasma')).toBe(true);
    expect(has('los tenemos de vuelta después del apagón')).toBe(true);
    expect(has('vemos 2 paracaídas de frenado')).toBe(true);
    expect(has('vemos 3 paracaídas principales')).toBe(true);
    expect(has('¡Amerizaje!')).toBe(true);
    expect(has('RCS del módulo de tripulación en seguro')).toBe(true);
    expect(has('apagado final')).toBe(true);
    const { blackoutStart, blackoutEnd } = end.entry!;
    expect(feed.some((m) => m.t >= blackoutStart! && m.t <= blackoutEnd!)).toBe(false);
  });

  it('procedimiento ENTRY de solo lectura, fases DESCENSO y A FLOTE y próximo paso del regreso', () => {
    const during = flyFrom(pre, eiT + 200);
    expect(firstIncompleteProcedure(during)).toBe('ENTRY');
    const view = procedureView(during, 'ENTRY');
    expect(view.steps.every((st) => st.kind === 'AUTO')).toBe(true);
    expect(view.steps.slice(0, 3).every((st) => st.done)).toBe(true);
    expect(view.steps[3].done).toBe(false);
    expect(procedureComplete(during, 'ENTRY')).toBe(false);
    expect(procedureComplete(end, 'ENTRY')).toBe(true);
    expect(nextEntryStep(during)?.id).toBe('AOS');

    expect(displayPhaseLabel(during.t, during.phase, during.descent)).toBe('ENTRADA');
    const chutes = flyFrom(pre, ds.drogueT! + 5);
    expect(displayPhaseLabel(chutes.t, chutes.phase, chutes.descent)).toBe('DESCENSO');
    expect(nextEntryStep(chutes)?.id).toBe('DROGUE_2');
    const afloat = flyFrom(pre, splash.t + 20);
    expect(displayPhaseLabel(afloat.t, afloat.phase, afloat.descent)).toBe('A FLOTE');
    expect(nextEntryStep(afloat)?.id).toBe('BAGS');
    // After the end, every step is done with its actual MET.
    expect(entrySteps(end).every((st) => st.done && st.t !== null)).toBe(true);
    expect(nextEntryStep(end)).toBeNull();
  });

  it('Mission.Tl: E15 predicho por el pronóstico hasta el amerizaje y real después', () => {
    const during = withForecast(flyFrom(pre, eiT + 200));
    const e15 = timelineStatus(during).find((r) => r.id === 'E15')!;
    expect(e15.predicted).toBe(true);
    expect(e15.time).toBe(during.entryForecast!.splashT);
    const after = timelineStatus(end).find((r) => r.id === 'E15')!;
    expect(after.done).toBe(true);
    expect(after.time).toBeCloseTo(splash.t, 6);
    expect(tr('ev.E15.name')).toBe('Amerizaje');
    // 35,000 ft, the altitude below which the parachute sequence can be commanded ([FBC15]).
    expect(CPAS_ENABLE_ALTITUDE / FT_TO_KM).toBeCloseTo(35000, 6);
  });
});
