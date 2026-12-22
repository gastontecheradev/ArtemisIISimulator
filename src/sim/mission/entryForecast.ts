/**
 * Forecast of the capsule's return for the panel (stage 4 of the entry plan): where and when the
 * drogues, the mains and the splashdown will come, the predicted path for the map, and the flags of
 * the entry alarms (predicted skip-out, predicted landing on land, predicted miss). It flies the
 * entry guidance's own predictor (the same point-mass model and bank profile) down to the drogue
 * altitude, and a fall under the parachutes from there (descent.ts, predictFall). Derived data: it
 * never feeds back into the physics.
 *
 * Also the list of steps of the return (separation to final shutdown) that the Flt.Entry page, the
 * ENTRY procedure and the status bar show, each done (with its MET) or predicted.
 */
import { airRelative } from '../entry';
import {
  BAGS_FULL,
  BAGS_START,
  CM_RAISE_LEAD_TIME,
  CM_SEP_LEAD_TIME,
  DROGUE_DEPLOY_ALTITUDE,
  DROGUE_TO_SPLASHDOWN_RANGE,
  EI_ALTITUDE,
  FBCP_MASS,
  FBC_JETTISON_DELAY,
  FBC_MASS,
  FBC_MORTAR_LEAD,
  FT_TO_KM,
  GM_EARTH,
  MAIN_DEPLOY_ALTITUDE,
  RCS_SAFE_AFTER_SPLASH,
  REEF_CUTTERS,
  R_EARTH,
  SHUTDOWN_AFTER_SPLASH,
} from '../constants';
import { Chute, deployChutes, predictFall } from '../descent';
import { formatNumber } from '../format';
import { tr } from '../i18n';
import { Vec3, add, cross, dot, length, normalize, scale, sub } from '../math/vec3';
import { orbitElements, timeToDescendTo, timeToEntry } from '../orbit';
import { TrajectoryPoint } from '../propagate';
import type { SimState } from '../state';
import { ephemerisOf } from '../state';
import { totalMass } from '../vehicle';
import { EntryGuidance, GuidanceInput, INITIAL_GUIDANCE, groundAngle, groundDistance, groundPoint, guidanceCycle, predictEntry, wrapAngle } from './entryGuidance';
import { isWaterAt } from './trackWater';

export interface EntryForecast {
  /** MET it was computed at, and what it depends on besides the time (recomputed when that changes). */
  readonly t: number;
  readonly key: string;
  /** The guidance cycle the forecast flew (its warm start next time): before EI, the one at entry interface. */
  readonly guidance: EntryGuidance | null;
  /** The predicted trajectory climbs back out of the atmosphere (skip-out). */
  readonly skip: boolean;
  /** Before EI: the predicted load exceeds the NASA‑STD‑3001 return-crew curve. */
  readonly gWarn: boolean;
  /** Predicted METs of the drogue deploy, the main deploy and the splashdown (null if they do not come). */
  readonly drogueT: number | null;
  readonly mainsT: number | null;
  readonly splashT: number | null;
  /** Predicted speed at the surface (km/s). */
  readonly splashSpeed: number | null;
  /** Predicted splashdown point (ground angle, rad), its distance to the landing target (km) and whether it is water. */
  readonly splashAngle: number | null;
  readonly targetMiss: number | null;
  readonly water: boolean | null;
  /** Predicted path (inertial, km) for the map's dashed line. */
  readonly path: readonly TrajectoryPoint[];
}

/** The forecast is recomputed every FORECAST_INTERVAL s of mission time (or when its key changes). */
export const FORECAST_INTERVAL = 2;

const Z: Vec3 = { x: 0, y: 0, z: 1 };

/** Landing target (ground angle, rad): the entry's (set at EI) or, before it, the nominal one of params.json. */
export function landingTargetAngle(s: SimState): number | null {
  if (s.entry?.target != null) return s.entry.target;
  const n = s.params.nominal.landingTarget;
  return n ? (n.angleDeg * Math.PI) / 180 : null;
}

/** What the forecast depends on besides the time. */
export function forecastKey(s: SimState): string {
  const ds = s.descent;
  const open = ds ? ds.chutes.filter((c) => c.status === 'open').map((c) => c.id).join(',') : '';
  return [s.entry?.eiT !== null, ds?.mortarT, ds?.fbcT, ds?.drogueT, ds?.mainT, open, s.burn?.id ?? '', s.record.cmRaise ? 1 : 0].join('|');
}

export function forecastStale(s: SimState): boolean {
  const f = s.entryForecast;
  return !f || s.t - f.t >= FORECAST_INTERVAL || s.t < f.t || f.key !== forecastKey(s);
}

/** Down and east components of an air-relative velocity (km/s) at a position relative to Earth's center. */
function downEast(rRel: Vec3, vAir: Vec3): { vDown: number; vEast: number; east: Vec3 } {
  const up = normalize(rRel);
  const east = normalize(cross(Z, up));
  return { vDown: -dot(vAir, up), vEast: dot(vAir, east), east };
}

interface RelState {
  readonly t: number;
  readonly rRel: Vec3;
  readonly vRel: Vec3;
}

/** Points of the coast drawn on the map before EI. */
const COAST_SAMPLES = 24;

/**
 * Two-body coast (Lagrange coefficients) from a descending state down to entry interface, on the
 * inbound branch: above the atmosphere the predictor's model is two-body gravity, so this is the
 * same path, without integrating twenty minutes of it at the predictor's step. Null if the
 * osculating orbit does not come down to entry interface (its perigee is above it).
 */
function coastToEi(from: RelState, sample: (t: number, rRel: Vec3) => void): RelState | null {
  const rEi = R_EARTH + EI_ALTITUDE;
  const r0 = length(from.rRel);
  if (r0 <= rEi) return from;
  const el = orbitElements(from.rRel, from.vRel, GM_EARTH);
  if (!Number.isFinite(timeToDescendTo(el, rEi, GM_EARTH))) return null;
  const h = length(cross(from.rRel, from.vRel));
  const p = (h * h) / GM_EARTH;
  // True anomaly on the inbound branch (negative) at a radius, from e·cos ν = p/r − 1.
  const nu = (r: number): number => -Math.acos(Math.max(-1, Math.min(1, (p / r - 1) / el.e)));
  const nu0 = nu(r0);
  const at = (r: number): RelState => {
    const dnu = nu(r) - nu0;
    const c = Math.cos(dnu);
    const f = 1 - (r / p) * (1 - c);
    const g = (r * r0 * Math.sin(dnu)) / h;
    const fdot = (GM_EARTH / h) * Math.tan(dnu / 2) * ((1 - c) / p - 1 / r0 - 1 / r);
    const gdot = 1 - (r0 / p) * (1 - c);
    const dt = r >= r0 ? 0 : timeToDescendTo(el, r, GM_EARTH);
    return {
      t: from.t + dt,
      rRel: add(scale(from.rRel, f), scale(from.vRel, g)),
      vRel: add(scale(from.rRel, fdot), scale(from.vRel, gdot)),
    };
  };
  for (let i = 1; i < COAST_SAMPLES; i++) {
    const x = at(r0 + ((rEi - r0) * i) / COAST_SAMPLES);
    sample(x.t, x.rRel);
  }
  return at(rEi);
}

/** Most guidance cycles the forecast runs on one state to converge, and the miss (km) it accepts. */
const CONVERGE_CYCLES = 6;
const CONVERGE_TOLERANCE = 0.5;

/**
 * Runs the guidance cycle on one state until its predictor-corrector settles (the guidance itself
 * does one cycle every 2 s, and from a cold start takes a few to get there).
 */
function convergedGuidance(input: GuidanceInput): EntryGuidance {
  let g = guidanceCycle(input);
  for (let i = 1; i < CONVERGE_CYCLES && g.converged && (g.miss === null || Math.abs(g.miss) > CONVERGE_TOLERANCE); i++) {
    g = guidanceCycle({ ...input, prev: g });
  }
  return g;
}

const unsettled = (g: EntryGuidance): boolean =>
  (g.phase === 'initial' || g.phase === 'npc') && g.converged && (g.miss === null || Math.abs(g.miss) > CONVERGE_TOLERANCE);

/** Inertial position of a point at a ground angle and altitude (km) at MET t. */
function inertialAt(s: SimState, angle: number, altitude: number, t: number): Vec3 {
  return add(ephemerisOf(s).earth(t).r, scale(groundPoint(angle, t), R_EARTH + altitude));
}

/**
 * Forecast of the return from the current state: from the CM/SM separation until splashdown (null
 * before E13, afloat and after the end). `prev` gives the warm start of the guidance before EI.
 */
export function computeEntryForecast(s: SimState, prev: EntryForecast | null): EntryForecast | null {
  const e = s.entry;
  const ds = s.descent;
  if (!s.vehicle.cmSeparated || !e || s.outcome || ds?.fixed) return null;
  const eph = ephemerisOf(s);
  const earth = eph.earth(s.t);
  const rRel = sub(s.ship.r, earth.r);
  const vRel = sub(s.ship.v, earth.v);
  const mass = totalMass(s.vehicle, s.propulsion.prop);
  const target = landingTargetAngle(s);
  const key = forecastKey(s);
  const path: TrajectoryPoint[] = [];
  const coverMass = ds?.fbcT != null ? 0 : FBC_MASS + 3 * FBCP_MASS;

  const finish = (
    from: RelState,
    chutes: readonly Chute[],
    mainsPending: boolean,
    extra: Partial<EntryForecast>,
  ): EntryForecast => {
    const altitude = length(from.rRel) - R_EARTH;
    const angle0 = groundAngle(from.rRel, from.t);
    const { vDown, vEast } = downEast(from.rRel, airRelative(from.rRel, from.vRel));
    const fall = predictFall({ t: from.t, altitude, vDown, vEast, mass: mass - coverMass, chutes, mainsPending }, (t, h, x) =>
      path.push({ t, r: inertialAt(s, angle0 + x / R_EARTH, h, t) }),
    );
    const splashAngle = angle0 + fall.drift / R_EARTH;
    return {
      t: s.t,
      key,
      guidance: null,
      skip: false,
      gWarn: false,
      drogueT: null,
      mainsT: fall.mainsT ?? ds?.mainT ?? null,
      splashT: fall.surfaceT,
      splashSpeed: fall.speed,
      splashAngle,
      targetMiss: target === null ? null : R_EARTH * Math.abs(wrapAngle(splashAngle - target)),
      water: isWaterAt(splashAngle),
      path,
      ...extra,
    };
  };

  if (ds) {
    // Under parachutes (or between the mortars and the drogues): the fall from here.
    const drogueT = ds.drogueT ?? (ds.mainT === null ? ds.mortarT + FBC_MORTAR_LEAD : null);
    const pending = ds.drogueT === null && ds.mainT === null ? deployChutes('DROGUE', ds.mortarT + FBC_MORTAR_LEAD) : [];
    path.push({ t: s.t, r: s.ship.r });
    return finish({ t: s.t, rRel, vRel }, [...ds.chutes, ...pending], ds.mainT === null, { drogueT });
  }

  // Guided entry, or before EI: the guidance's predictor down to the drogue altitude.
  const aim = e.aim ?? (target === null ? null : target - DROGUE_TO_SPLASHDOWN_RANGE / R_EARTH);
  if (aim === null) return null;
  const skipped = (guidance: EntryGuidance | null, gWarn: boolean): EntryForecast => ({
    t: s.t,
    key,
    guidance,
    skip: true,
    gWarn,
    drogueT: null,
    mainsT: null,
    splashT: null,
    splashSpeed: null,
    splashAngle: null,
    targetMiss: null,
    water: null,
    path,
  });
  path.push({ t: s.t, r: s.ship.r });
  let start: RelState = { t: s.t, rRel, vRel };
  let guidance: EntryGuidance;
  // Steps on the guidance's cycles (from EI), as its own predictions; not for a profile the
  // forecast solved itself between two cycles, which it flies as it solved it.
  let grid: number | null = e.eiT;
  if (e.eiT === null) {
    // Before EI: coast to entry interface and run there the cycle the guidance will start with.
    const atEi = coastToEi(start, (t, r) => path.push({ t, r: add(eph.earth(t).r, r) }));
    if (!atEi) return skipped(null, false);
    start = atEi;
    guidance = convergedGuidance({ ...atEi, mass, aim, gx: 0, gHistory: [], prev: prev?.guidance ?? INITIAL_GUIDANCE });
  } else {
    // In the entry: the guidance's own profile, settled here while its first cycles still look for it.
    guidance = e.guidance;
    if (unsettled(guidance)) {
      const warm = prev?.guidance && prev.guidance.phase === guidance.phase ? prev.guidance : guidance;
      guidance = convergedGuidance({ rRel, vRel, t: s.t, mass, aim, gx: 0, gHistory: [], prev: warm });
      grid = null;
    }
  }
  const initialRoll = guidance.phase === 'initial' ? guidance.initialBank : null;
  let last: RelState | null = null;
  let n = 0;
  const pred = predictEntry(start.rRel, start.vRel, start.t, mass, guidance.profile, aim, initialRoll, (t, r, v) => {
    last = { t, rRel: r, vRel: v };
    // Every other step (4 s) is enough for the map.
    if (n++ % 2 === 1) path.push({ t, r: add(eph.earth(t).r, r) });
  }, grid);
  const gWarn = e.eiT === null && guidance.gWarn;
  const end = last as RelState | null;
  if (pred.skip || !end) return skipped(guidance, gWarn);
  // The drogue point at the drogue altitude, on the ground angle the predictor measured.
  const drogueAngle = aim + pred.miss / R_EARTH;
  const drogueR = scale(groundPoint(drogueAngle, pred.tEnd), R_EARTH + DROGUE_DEPLOY_ALTITUDE);
  return finish({ t: pred.tEnd, rRel: drogueR, vRel: end.vRel }, deployChutes('DROGUE', pred.tEnd), true, {
    guidance,
    gWarn,
    drogueT: pred.tEnd,
  });
}

// ---------- Steps of the return ----------

export type EntryStepId =
  | 'SEP'
  | 'RAISE'
  | 'EI'
  | 'BLACKOUT'
  | 'AOS'
  | 'MORTAR'
  | 'FBC'
  | 'DROGUE'
  | 'DROGUE_2'
  | 'DROGUE_3'
  | 'MAINS'
  | 'MAINS_2'
  | 'MAINS_3'
  | 'SPLASH'
  | 'BAGS'
  | 'BAGS_FULL'
  | 'RCS'
  | 'OFF';

export interface EntryStep {
  readonly id: EntryStepId;
  /** Done (actual MET in `t`) or still to come (predicted MET in `t`, or null if it is not expected). */
  readonly done: boolean;
  readonly t: number | null;
}

/** Order of the steps (the trigger of each one is in the texts `ent.trig.<id>`). */
export const ENTRY_STEP_IDS: readonly EntryStepId[] = [
  'SEP',
  'RAISE',
  'EI',
  'BLACKOUT',
  'AOS',
  'MORTAR',
  'FBC',
  'DROGUE',
  'DROGUE_2',
  'DROGUE_3',
  'MAINS',
  'MAINS_2',
  'MAINS_3',
  'SPLASH',
  'BAGS',
  'BAGS_FULL',
  'RCS',
  'OFF',
];

/** Steps of the return with their actual or predicted MET. Before E13 the times come from the time to EI. */
export function entrySteps(s: SimState): EntryStep[] {
  const r = s.record;
  const e = s.entry;
  const ds = s.descent;
  const f = s.entryForecast;
  const nominal = s.params.nominal;
  // EI: actual, or predicted from the osculating orbit near the Earth, or the nominal.
  const eiPred = r.ei ? r.ei.t : Number.isFinite(timeToEntry(s)) ? s.t + timeToEntry(s) : nominal.eiMet;
  const sinceEi = (nominalMet: number | undefined): number | null =>
    nominalMet === undefined ? null : eiPred + (nominalMet - nominal.eiMet);
  const drogueT = ds?.drogueT ?? f?.drogueT ?? (f ? null : sinceEi(nominal.drogueMet));
  const mainsT = ds?.mainT ?? f?.mainsT ?? (f ? null : sinceEi(nominal.mainsMet));
  // A splashdown that counts (on the water and not too fast): the mission goes on afloat.
  const splash = r.splash && (s.outcome === null || s.outcome.kind === 'success') ? r.splash.t : null;
  const splashT = splash ?? f?.splashT ?? (f ? null : sinceEi(nominal.splashdownMet));
  const afloat = ds?.fixed != null && splash !== null;
  const bagsAt = ds?.bagsAt ?? (splashT === null ? null : splashT + BAGS_START);
  const step = (id: EntryStepId, done: boolean, t: number | null): EntryStep => ({ id, done, t });
  const at = (base: number | null, dt: number): number | null => (base === null ? null : base + dt);
  const reef = (t0: number | null, k: number, open: boolean): EntryStep => {
    const t = at(t0, REEF_CUTTERS[k]);
    return step(k === 0 ? 'DROGUE_2' : 'DROGUE_3', open && t !== null && s.t >= t, t);
  };
  const drogueOut = ds?.drogueT != null;
  const mainsOut = ds?.mainT != null;
  return [
    step('SEP', s.vehicle.cmSeparated, r.cmSepAt ?? eiPred - CM_SEP_LEAD_TIME),
    step('RAISE', r.cmRaise !== null, r.cmRaise?.t ?? eiPred - CM_RAISE_LEAD_TIME),
    step('EI', r.ei !== null, eiPred),
    step('BLACKOUT', e?.blackoutStart != null, e?.blackoutStart ?? sinceEi(nominal.blackoutStart)),
    step('AOS', e?.blackoutEnd != null, e?.blackoutEnd ?? sinceEi(nominal.blackoutEnd)),
    step('MORTAR', ds != null, ds?.mortarT ?? at(drogueT, -FBC_MORTAR_LEAD)),
    step('FBC', ds?.fbcT != null, ds?.fbcT ?? (ds ? ds.mortarT + FBC_JETTISON_DELAY : at(drogueT, -FBC_MORTAR_LEAD + FBC_JETTISON_DELAY))),
    step('DROGUE', drogueOut, drogueT),
    reef(drogueT, 0, drogueOut),
    reef(drogueT, 1, drogueOut),
    step('MAINS', mainsOut, mainsT),
    { ...reef(mainsT, 0, mainsOut), id: 'MAINS_2' },
    { ...reef(mainsT, 1, mainsOut), id: 'MAINS_3' },
    step('SPLASH', splash !== null, splashT),
    step('BAGS', afloat && bagsAt !== null && s.t >= bagsAt, bagsAt),
    step('BAGS_FULL', afloat && bagsAt !== null && s.t >= bagsAt + BAGS_FULL - BAGS_START, at(bagsAt, BAGS_FULL - BAGS_START)),
    step('RCS', afloat && s.t >= (splash ?? Infinity) + RCS_SAFE_AFTER_SPLASH, at(splashT, RCS_SAFE_AFTER_SPLASH)),
    step('OFF', s.outcome?.kind === 'success', at(splashT, SHUTDOWN_AFTER_SPLASH)),
  ];
}

/** Trigger of a step as the panel writes it (from the constants: altitudes, delays, leads). */
export function entryStepTrigger(id: EntryStepId): string {
  const ft = (km: number): string => `${formatNumber(km / FT_TO_KM, 0)} ft`;
  const sec = (x: number, sign: '+' | '−'): string => `${sign}${formatNumber(x, x % 1 === 0 ? 0 : 1)} s`;
  const min = (x: number): string => `+${formatNumber(x / 60, 0)} min`;
  switch (id) {
    case 'SEP':
      return `EI−${formatNumber(CM_SEP_LEAD_TIME / 60, 0)} min`;
    case 'RAISE':
      return `EI−${formatNumber(CM_RAISE_LEAD_TIME / 60, 0)} min`;
    case 'EI':
      return ft(EI_ALTITUDE);
    case 'BLACKOUT':
    case 'AOS':
      return tr('ent.trig.plasma');
    case 'MORTAR':
      return sec(FBC_MORTAR_LEAD, '−');
    case 'FBC':
      return sec(FBC_JETTISON_DELAY, '+');
    case 'DROGUE':
      return ft(DROGUE_DEPLOY_ALTITUDE);
    case 'MAINS':
      return ft(MAIN_DEPLOY_ALTITUDE);
    case 'DROGUE_2':
    case 'MAINS_2':
      return sec(REEF_CUTTERS[0], '+');
    case 'DROGUE_3':
    case 'MAINS_3':
      return sec(REEF_CUTTERS[1], '+');
    case 'SPLASH':
      return tr('ent.trig.water');
    case 'BAGS':
      return min(BAGS_START);
    case 'BAGS_FULL':
      return min(BAGS_FULL);
    case 'RCS':
      return min(RCS_SAFE_AFTER_SPLASH);
    case 'OFF':
      return min(SHUTDOWN_AFTER_SPLASH);
  }
}

/** Next step of the return still to come (null when all are done, or once the mission ended). */
export function nextEntryStep(s: SimState): EntryStep | null {
  if (s.outcome) return null;
  return entrySteps(s).find((x) => !x.done) ?? null;
}

/** Ground distance (km) from the capsule to the landing target now (null without a target). */
export function rangeToTarget(s: SimState): number | null {
  const target = landingTargetAngle(s);
  if (target === null) return null;
  const rRel = sub(s.ship.r, ephemerisOf(s).earth(s.t).r);
  return groundDistance(rRel, groundPoint(target, s.t));
}
