import { evaluateAlarms } from './alarms';
import { Axes, alignedAxes, axesFrom, fromFrame, lvlh, rotateAxes, rotationBetween } from './attitude';
import { ATMOSPHERE_TOP, airDensity, airVelocity } from './atmosphere';
import { DeltaV, ZERO_DV, burnDirection, dvMagnitude, referenceBody } from './burns';
import { commsStatus, losClearance, networkForAltitude } from './comms';
import {
  ATTITUDE_SLEW_RATE,
  ATTITUDE_TOLERANCE,
  BAGS_FULL,
  BAGS_START,
  BURN_LEAD_TIME,
  BURN_WINDOW_TOLERANCE,
  CHUTES,
  CM_RAISE_LEAD_TIME,
  CM_RAISE_MAX_DURATION,
  CM_RAISE_NOMINAL_DURATION,
  CM_SEP_LEAD_TIME,
  CM_SEP_PROMPT_LEAD_TIME,
  CPAS_ENABLE_ALTITUDE,
  CUBESAT_DEPLOYMENTS,
  CUBESAT_DEPLOY_SPEED,
  DROGUE_BALLISTIC,
  DROGUE_DEPLOY_ALTITUDE,
  DROGUE_DEPLOY_DELAY,
  DROGUE_TO_SPLASHDOWN_RANGE,
  EARTH_MOON_DISTANCE,
  EI_TO_SPLASHDOWN_RANGE,
  ENTRY_CORRIDOR,
  ENTRY_GUIDANCE_CYCLE,
  FBCP_MASS,
  FBC_BALLISTIC,
  FBC_JETTISON_DELAY,
  FBC_MASS,
  FBC_MORTAR_LEAD,
  GM_EARTH,
  G_CURVE_EMERGENCY,
  ICPS_DISPOSAL_DV,
  LOST_DISTANCE,
  MAIN_BALLISTIC,
  MAIN_DEPLOY_ALTITUDE,
  MET_E6_PROX_OPS_END,
  MET_E6_PROX_OPS_START,
  MET_ICPS_DISPOSAL,
  RCS_SAFE_AFTER_SPLASH,
  REEF_CUTTERS,
  RHC_RATE,
  R_EARTH,
  SHUTDOWN_AFTER_SPLASH,
} from './constants';
import {
  Chute,
  ChuteKind,
  afloatState,
  breaksChute,
  chuteBreaks,
  chuteLoad,
  chutesMass,
  deployChutes,
  earthFixedPoint,
  hangAngle,
  hangAxes,
  hangingFrom,
  splashLimit,
  totalChuteArea,
} from './descent';
import { airRelative, cmAero, entryForces, exceedsCurve, liftDirection, liftFrame, trimAxis } from './entry';
import { ENTRY_TERMINAL, Monitor, SimEvent, SimEventType, integrateWithEvents } from './events';
import { formatDvMs, formatMet, formatNumber } from './format';
import { tr } from './i18n';
import { perigeeRadiusForEntry } from './guidance';
import { ShipState, integrate } from './integrator';
import { Vec3, add, cross, distance, dot, length, normalize, scale, sub } from './math/vec3';
import { ASCENT_SEQUENCE, airPathTangent, ascentDirection } from './mission/ascent';
import { isPostTli } from './mission/phases';
import { COUNTDOWN, MET_ALS } from './mission/countdown';
import { computeEntryForecast, forecastStale } from './mission/entryForecast';
import { bankAt, groundAngle, groundDistance, groundPoint, guidanceCycle, rampEnd, rampToward } from './mission/entryGuidance';
import { MANEUVER_TITLE, firstIncompleteProcedure, isManeuverId, procedureComplete } from './mission/procedures';
import { EventId, eventNumber } from './mission/timeline';
import { isWaterAt } from './mission/trackWater';
import { earthElements, orbitElements, timeToEntry } from './orbit';
import { PowerInput, forces, makeDrag, makePower } from './power';
import { Prediction, entryInterfaceOf, periluneOf, propagate, sampleInterval } from './propagate';
import { PropSystem, SYSTEM_ENGINE, burnBlocker } from './propulsion';
import {
  Alarm,
  BurnId,
  Debris,
  DebrisKind,
  LogLevel,
  Maneuver,
  ManeuverId,
  Outcome,
  SimState,
  ephemerisOf,
  initialEntry,
  padState,
} from './state';
import {
  ENGINES,
  EngineId,
  G0,
  MASS,
  PropLoad,
  SRB_SEPARATION_SPEED,
  TANK,
  TANK_COUNT,
  burnDuration,
  dvForDuration,
  totalMass,
} from './vehicle';

/** Working copy of a state: mutated locally and returned as a new state. */
export type Draft = { -readonly [K in keyof SimState]: SimState[K] };

const DAY = 86400;
const Z: Vec3 = { x: 0, y: 0, z: 1 };
/** Once crossed, the entry interface is not detected again (the capsule's physics goes on). */
const IGNORE_EI: ReadonlySet<SimEventType> = new Set<SimEventType>(['ei']);
/** Cap on integrator sub-steps per call, so the browser does not freeze. */
export const DEFAULT_MAX_STEPS = 1500;

export function logTo(d: Draft, level: LogLevel, text: string, eventId?: EventId): void {
  d.log = [...d.log, { t: d.t, level, text, eventId }];
}

function mark(d: Draft, eventId: EventId, r: Vec3, t: number): void {
  if (d.markers.some((m) => m.eventId === eventId)) return;
  d.markers = [...d.markers, { eventId, n: eventNumber(eventId), t, r }];
}

function pushTrail(d: Draft, t: number, s: ShipState): void {
  const eph = ephemerisOf(d);
  const earth = eph.earth(t).r;
  const alt = distance(s.r, earth) - R_EARTH;
  const los = losClearance(s.r, earth, eph.moon(t).r) < 0;
  const sepAt = d.record.icpsSepAt;
  d.trail.push({
    t,
    r: s.r,
    alt,
    phase: d.phase,
    net: los ? 'LOS' : networkForAltitude(alt),
    prox: sepAt !== null && t >= sepAt && t <= MET_E6_PROX_OPS_END,
  });
  // With engines firing the trajectory changes fast: sample more often.
  const natural = sampleInterval(s, t, eph);
  const entering = d.entry !== null && d.entry.eiT !== null;
  d.trailNextT = t + (d.phase === 'ASCENSO' || entering ? Math.min(3, natural) : d.burn ? Math.min(10, natural) : natural);
}

export function setManeuver(d: Draft, id: ManeuverId, patch: Partial<Maneuver>): void {
  d.maneuvers = { ...d.maneuvers, [id]: { ...d.maneuvers[id], ...patch } };
}

function autoPause(d: Draft): void {
  if (d.switches.autoPause && !d.headless) d.clock = { running: false, warp: 1 };
}

const setProp = (d: Draft, prop: readonly number[]): void => {
  const next = Array.from({ length: TANK_COUNT }, (_, i) => prop[i] ?? 0) as unknown as PropLoad;
  d.propulsion = { ...d.propulsion, prop: next };
};

// ---------- Forces and attitude ----------

/** Available translation thrusters: the service module's or, without it, the capsule's. */
export const thcEngine = (s: SimState): EngineId => (s.vehicle.cmSeparated ? 'CMRCS' : 'RCS');

/** Engines firing at this instant. */
export function runningEngines(s: SimState): EngineId[] {
  const engines: EngineId[] = s.phase === 'ASCENSO' ? [...s.ascentEngines] : [];
  if (s.burn) engines.push(SYSTEM_ENGINE[s.burn.system]);
  if (s.thc !== 0 && s.vehicle.icpsSeparated) {
    const e = thcEngine(s);
    if (!engines.includes(e)) engines.push(e);
  }
  return engines;
}

/**
 * Description of the non-gravitational forces in the current state, or null if the spacecraft
 * is coasting outside the atmosphere. Used by the integrator and the instruments.
 */
export function powerInputOf(s: SimState): PowerInput | null {
  const eph = ephemerisOf(s);
  const engines = runningEngines(s);
  if (engines.length === 0 && distance(s.ship.r, eph.earth(s.t).r) - R_EARTH > ATMOSPHERE_TOP + 20) return null;
  const hold = s.attitude.dir;
  const fixed = s.burn?.fixedDir ?? null;
  const direction =
    s.phase === 'ASCENSO'
      ? ascentDirection(s.params.ascent, s.ascentTan, eph)
      : s.burn && s.attitude.mode === 'AUTO'
        ? fixed
          ? () => fixed
          : burnDirection(s.burn.dv, eph)
        : () => hold;
  // A burn on a translation system thrusts forward; otherwise the RCS follows the hand controller.
  const rcsSign = s.burn && (s.burn.system === 'RCS' || s.burn.system === 'CM') ? 1 : s.thc;
  const entry = s.vehicle.cmSeparated ? s.entry : null;
  // From the drogue deploy on the capsule hangs from its parachutes (the chutes' list is immutable).
  const chutes = s.descent?.drogueT != null ? s.descent.chutes : null;
  return {
    eph,
    cfg: s.vehicle,
    engines,
    direction,
    srbIgnition: 0,
    gLimit: s.params.ascent.gLimit,
    rcsSign,
    // The heat is integrated from EI on: there the guidance cycles keep the steps short, and above
    // it the error control (on position and velocity only) would take long steps through a flux
    // that grows exponentially.
    entry: entry
      ? {
          bank: (t: number) => bankAt(entry.bank, t),
          heat: entry.eiT !== null,
          chutes: chutes ? (t: number) => totalChuteArea(chutes, t) : undefined,
        }
      : undefined,
  };
}

/**
 * Capsule attitude in the descent, set by physics rather than by the DAP: hanging from its
 * parachutes (descent.ts, hangAxes), tilted toward the horizontal velocity under the mains with the
 * DAP in AUTO ([CPAS26]: the RCS keeps the capsule aligned with it so it knifes into the water) and
 * keeping its heading otherwise; afloat, upright (the bags, stable 1). Null before the drogues.
 */
export function descentAxes(s: SimState): Axes | null {
  const ds = s.descent;
  if (!ds || !s.vehicle.cmSeparated) return null;
  const earth = ephemerisOf(s).earth(s.t);
  const up = normalize(sub(s.ship.r, earth.r));
  if (ds.fixed) {
    const y = sub(s.attitude.pitchAxis, scale(up, dot(s.attitude.pitchAxis, up)));
    return axesFrom(up, length(y) > 1e-6 ? y : cross(up, Z));
  }
  const kind = hangingFrom(ds.chutes);
  if (!kind) return null;
  const vAir = sub(s.ship.v, airVelocity(s.ship.r, earth));
  const horizontal = sub(vAir, scale(up, dot(vAir, up)));
  // Below 1 mm/s of horizontal speed the heading is kept. With no wind in the model the horizontal
  // speed is already a few cm/s when the mains open and dies out within half a minute.
  const heading = kind === 'MAIN' && s.attitude.mode === 'AUTO' && length(horizontal) > 1e-6 ? horizontal : null;
  const h = hangAxes(up, vAir, hangAngle(kind), heading, s.attitude.dir);
  return axesFrom(h.x, h.y);
}

/**
 * Capsule attitude at trim (after E13): the nose (+X) π − α away from the backward air flow, tilted
 * toward the lift of the current bank angle; +Y perpendicular to the velocity and the lift, so the
 * body rolls with the bank.
 */
export function entryAxes(s: SimState): Axes {
  const earth = ephemerisOf(s).earth(s.t);
  const rRel = sub(s.ship.r, earth.r);
  const vAir = sub(s.ship.v, airVelocity(s.ship.r, earth));
  const f = liftFrame(rRel, vAir);
  const bank = s.entry ? bankAt(s.entry.bank, s.t) : 0;
  const alpha = cmAero(Math.max(0, length(rRel) - R_EARTH), length(vAir)).alpha;
  return axesFrom(trimAxis(f, bank, alpha), cross(f.v, liftDirection(f, bank)));
}

/** Δv of the burn the autopilot has to orient the spacecraft for, if any. */
function attitudeTargetDv(s: SimState): DeltaV | null {
  if (s.burn) return s.burn.dv;
  for (const id of ['E4', 'E5'] as const) {
    const ab = s.autoBurns[id];
    if (ab.status === 'pending' && ab.met - s.t <= BURN_LEAD_TIME && !s.vehicle.icpsSeparated) return ab.dv;
  }
  const id = s.proc.activeId;
  if (!isManeuverId(id)) return null;
  const m = s.maneuvers[id];
  if (dvMagnitude(m.dv) === 0 || m.status === 'done') return null;
  if (m.status === 'committed') return m.dv;
  if (m.tig !== null) return s.t >= m.tig - BURN_LEAD_TIME ? m.dv : null;
  return m.confirmed || m.computed ? m.dv : null;
}

/**
 * Attitude commanded by guidance: the rocket's during ascent, the upcoming burn's,
 * prograde or, with the capsule alone, retrograde (heat shield forward for entry).
 */
export function commandedDirection(s: SimState): Vec3 {
  const eph = ephemerisOf(s);
  if (s.phase === 'ASCENSO') return ascentDirection(s.params.ascent, s.ascentTan, eph)(s.t, s.ship.r, s.ship.v);
  if (s.burn?.fixedDir) return s.burn.fixedDir;
  // After E13 the spacecraft axis (the capsule's nose) points backwards: the heat shield, at the
  // base, faces the flow at the trim angle of attack, as in the real entry.
  if (s.vehicle.cmSeparated && !s.burn) return (descentAxes(s) ?? entryAxes(s)).x;
  const dv = attitudeTargetDv(s);
  if (dv) return burnDirection(dv, eph)(s.t, s.ship.r, s.ship.v);
  return normalize(sub(s.ship.v, referenceBody(s.ship, s.t, eph).v));
}

/**
 * Cruise: the DAP in AUTO is only holding the spacecraft prograde (1) or, with the capsule alone,
 * retrograde (−1), with no burn in progress or upcoming, no translation and outside the
 * ascent. Returns 0 in any other case. The views use it to draw the spacecraft
 * along its trail: "prograde" is relative to the reference body, which does not match
 * the trail tangent in the rotating frame nor, near the Moon, in the inertial one.
 */
export function cruiseSense(s: SimState): 1 | -1 | 0 {
  if (s.phase === 'ASCENSO' || s.attitude.mode !== 'AUTO' || s.burn || s.thc !== 0) return 0;
  // Inside the atmosphere the drawing follows the real (trim) attitude.
  if (s.vehicle.cmSeparated) return s.entry?.eiT != null ? 0 : -1;
  return attitudeTargetDv(s) === null ? 1 : 0;
}

/** Body frame of the spacecraft (X thrust axis, Y pitch axis, Z = X × Y). */
export function attitudeAxes(s: SimState): Axes {
  return { x: s.attitude.dir, y: s.attitude.pitchAxis, z: cross(s.attitude.dir, s.attitude.pitchAxis) };
}

/** LVLH frame relative to the reference body (the Moon inside its sphere of influence, Earth elsewhere). */
export function lvlhOf(s: SimState): Axes {
  return lvlh(s.ship.r, s.ship.v, referenceBody(s.ship, s.t, ephemerisOf(s)));
}

/**
 * Full commanded frame. In LVLH, the attitude captured when the mode was selected, carried
 * along with the local frame. Otherwise, the guidance direction with no roll or yaw relative
 * to LVLH (what the DAP in AUTO flies, and what the PFD shows as the target in INRTL and MAN).
 */
export function commandedAxes(s: SimState): Axes {
  const L = lvlhOf(s);
  const hold = s.attitude.lvlhHold;
  if (s.attitude.mode === 'LVLH' && hold) return axesFrom(fromFrame(L, hold.x), fromFrame(L, hold.y));
  if (s.vehicle.cmSeparated && !s.burn) return descentAxes(s) ?? entryAxes(s);
  return alignedAxes(commandedDirection(s), L, s.attitude.pitchAxis);
}

/** Angular velocity commanded by the RHC (inertial frame, rad/s): body rates about Y, Z and X. */
function rhcRate(s: SimState): Vec3 {
  const b = attitudeAxes(s);
  const r = s.attitude.rhc;
  return scale(add(add(scale(b.y, r.pitch), scale(b.z, r.yaw)), scale(b.x, r.roll)), RHC_RATE);
}

/**
 * Body rates (rad/s) the attitude is turning at: roll about X, pitch about Y, yaw about Z.
 * Kinematic model: the RHC rate in MAN, the slew rate while the DAP reorients, zero otherwise
 * (the slow turn that tracks the local frame is not shown).
 */
export function bodyRates(s: SimState): { roll: number; pitch: number; yaw: number } {
  const b = attitudeAxes(s);
  let w: Vec3 = ZERO_VEC;
  if (s.attitude.mode === 'MAN') w = rhcRate(s);
  else if (s.attitude.mode !== 'INRTL' && s.phase !== 'ASCENSO' && !s.burn) {
    const { axis, angle } = rotationBetween(b, commandedAxes(s));
    if (angle > ATTITUDE_TOLERANCE) w = scale(axis, ATTITUDE_SLEW_RATE);
  }
  return { roll: dot(w, b.x), pitch: dot(w, b.y), yaw: dot(w, b.z) };
}

const ZERO_VEC: Vec3 = { x: 0, y: 0, z: 0 };

/** Advances the attitude `dt` seconds according to the autopilot mode. */
function updateAttitude(d: Draft, dt: number): void {
  const a = d.attitude;
  // Hanging from the parachutes or afloat, the attitude is physical, whatever the DAP mode.
  const hang = descentAxes(d);
  if (hang) {
    d.attitude = { ...a, dir: hang.x, pitchAxis: hang.y };
    return;
  }
  if (a.mode === 'INRTL') return;
  const body = attitudeAxes(d);
  if (a.mode === 'MAN') {
    // Constant body rates: the rotation axis is fixed in the body, so one rotation is exact.
    const w = rhcRate(d);
    const rate = length(w);
    if (rate > 0) {
      const next = rotateAxes(body, scale(w, 1 / rate), rate * dt);
      d.attitude = { ...a, dir: next.x, pitchAxis: next.y };
    }
    return;
  }
  const cmd = commandedAxes(d);
  const { axis, angle } = rotationBetween(body, cmd);
  // Under thrust the attitude is the thrust's; inside the atmosphere the capsule flies at trim,
  // and the bank rates are those of the guidance (the bank ramp).
  const locked = d.phase === 'ASCENSO' || d.burn !== null || (d.entry !== null && d.entry.eiT !== null);
  if (locked || angle <= ATTITUDE_SLEW_RATE * dt) {
    if (angle > 1e-9) d.attitude = { ...a, dir: cmd.x, pitchAxis: cmd.y };
    return;
  }
  const next = rotateAxes(body, axis, ATTITUDE_SLEW_RATE * dt);
  d.attitude = { ...a, dir: next.x, pitchAxis: next.y };
}

// ---------- Jettisoned parts ----------


/**
 * Releases a part with a relative velocity (m/s) along an axis and sideways.
 * The booster separation velocities come from their published separation
 * motors; the rest, and the ballistic coefficients (Cd·A/m, in m²/kg), are
 * ASSUMPTIONS: orders of magnitude, not published data.
 */
function spawnDebris(
  d: Draft,
  kind: DebrisKind,
  id: string,
  /** Relative velocity (m/s): along the axis and sideways. */
  speed: readonly [number, number],
  /** Where the part's center sits relative to the spacecraft's center (m): along the axis and sideways. */
  offset: readonly [number, number],
  ballistic: number,
  from: { readonly ship: ShipState; readonly dir: Vec3 } = { ship: d.ship, dir: d.attitude.dir },
  name?: string,
): void {
  if (d.headless) return;
  const dir = from.dir;
  const side = normalize(cross(Z, dir));
  const r = add(from.ship.r, add(scale(dir, offset[0] / 1e3), scale(side, offset[1] / 1e3)));
  const v = add(from.ship.v, add(scale(dir, speed[0] / 1000), scale(side, speed[1] / 1000)));
  d.debris = [...d.debris, { id, kind, name, ship: { r, v }, t: d.t, hNext: 0.5, ballistic, since: d.t, dir }];
}

/** [SLS] ICPS disposal burn: a small retrograde impulse on the already-jettisoned stage (assumed Δv). */
function icpsDisposalBurn(d: Draft): void {
  const icps = d.debris.find((b) => b.kind === 'ICPS');
  logTo(d, 'INFO', tr('log.icpsDisposal'));
  if (!icps) return;
  const eph = ephemerisOf(d);
  const prograde = normalize(sub(icps.ship.v, eph.earth(icps.t).v));
  const ship = { r: icps.ship.r, v: sub(icps.ship.v, scale(prograde, ICPS_DISPOSAL_DV / 1000)) };
  d.debris = d.debris.map((b) => (b === icps ? { ...b, ship, hNext: 0.5 } : b));
}

/** [SLS] Release of a CubeSat from the adapter that stayed with the ICPS. */
function deployCubesat(d: Draft, i: number): void {
  const { name } = CUBESAT_DEPLOYMENTS[i];
  const icps = d.debris.find((b) => b.kind === 'ICPS');
  logTo(d, 'INFO', tr('log.cubesat', { name }));
  if (!icps) return;
  // They exit through the adapter, forward relative to the stage, each one slightly sideways.
  const sideways = [0.6, -0.6, 0.3, -0.3][i] * CUBESAT_DEPLOY_SPEED;
  // 26 kg, 0.37 × 0.24 m face and Cd ≈ 2.2 (ASSUMPTION for the ballistic coefficient).
  spawnDebris(d, 'CUBESAT', `CUBESAT-${i}`, [CUBESAT_DEPLOY_SPEED, sideways], [8, 0], 7.5e-3, { ship: icps.ship, dir: icps.dir }, name);
}

/** Propagates the jettisoned parts up to the current instant (gravity + drag). */
function advanceDebris(d: Draft): void {
  if (d.debris.length === 0) return;
  const eph = ephemerisOf(d);
  const next: Debris[] = [];
  for (const b of d.debris) {
    let cur = b;
    let gone = false;
    // The step budget grows with the lag, to catch up after a long advance.
    let budget = Math.max(400, Math.ceil((d.t - cur.t) / 2));
    while (cur.t < d.t && budget > 0 && !gone) {
      const res = integrateWithEvents(cur.ship, cur.t, d.t, eph, { power: makeDrag(eph, cur.ballistic), hInit: cur.hNext, maxSteps: budget });
      budget -= res.steps;
      cur = { ...cur, ship: res.state, t: res.t, hNext: res.hNext };
      if (!res.terminal) break;
      if (res.terminal.type === 'surface' || res.terminal.type === 'moon-impact') gone = true;
      else {
        // It crossed entry interface: keeps falling. A short segment without events avoids re-detecting the crossing.
        const step = integrate(cur.ship, cur.t, cur.t + 1, eph, { power: makeDrag(eph, cur.ballistic), hInit: 0.2 });
        cur = { ...cur, ship: step.state, t: step.t, hNext: 0.2 };
      }
    }
    if (distance(cur.ship.r, eph.earth(cur.t).r) > LOST_DISTANCE) continue;
    if (gone) {
      // Both boosters fall together: a single notice (also for the parachutes of a kind).
      const repeated = (cur.kind === 'DROGUE' || cur.kind === 'MAIN') && !cur.id.endsWith('-1');
      if (cur.id !== 'SRB-R' && cur.kind !== 'FAIRING' && !repeated) {
        const at = d.t;
        d.t = cur.t;
        logTo(d, 'INFO', tr(`fall.${cur.kind}` as const, { name: cur.name ?? cur.id }));
        d.t = at;
      }
      continue;
    }
    next.push(cur);
  }
  d.debris = next;
}

// ---------- Burns ----------

const burnTitle = (id: BurnId): string => (id === 'E4' || id === 'E5' || id === 'CMR' ? tr(`burn.${id}`) : MANEUVER_TITLE[id]);

/**
 * Fires an engine to deliver the requested Δv. The burn lasts as long as that
 * engine, with the current mass, takes to deliver that Δv; it shuts down on its own at the end (see `endBurn`).
 * Returns false (and logs it) if it is inhibited.
 */
export function startBurn(
  d: Draft,
  id: BurnId,
  system: PropSystem,
  dv: DeltaV,
  eventId: EventId | null,
  hold = false,
  /** Fixed inertial thrust direction (overrides `dv`'s components; `dv` still gives the magnitude). */
  dir: Vec3 | null = null,
): boolean {
  const title = burnTitle(id);
  const mag = dvMagnitude(dv);
  const blocker = d.burn ? tr('burn.blockerOther') : mag <= 0 ? tr('burn.blockerZero') : burnBlocker(system, mag, d.propulsion, d.vehicle);
  if (blocker) {
    logTo(d, 'WARNING', tr('burn.inhibited', { title, reason: blocker }));
    return false;
  }
  const engine = ENGINES[SYSTEM_ENGINE[system]];
  const mass = totalMass(d.vehicle, d.propulsion.prop);
  const duration = burnDuration(engine, mass, mag);
  const fixedDir = dir ?? (hold ? burnDirection(dv, ephemerisOf(d))(d.t, d.ship.r, d.ship.v) : null);
  d.burn = { id, system, tStart: d.t, tEnd: d.t + duration, dv, massStart: mass, propStart: d.propulsion.prop[engine.tank], fixedDir };
  d.hNext = Math.min(d.hNext, 1);
  pushTrail(d, d.t, d.ship);
  if (eventId) mark(d, eventId, d.ship.r, d.t);
  logTo(
    d,
    'EVENT',
    tr('burn.ignition', { prefix: eventId ? `${eventId} · ` : '', title, system, dv: formatDvMs(mag), dur: formatNumber(duration, 0) }),
    eventId ?? undefined,
  );
  return true;
}

/** Shuts down the engine of the burn in progress and records what it delivered. */
export function endBurn(d: Draft, reason: 'complete' | 'cutoff'): void {
  const b = d.burn;
  if (!b) return;
  const engine = ENGINES[SYSTEM_ENGINE[b.system]];
  const mass = totalMass(d.vehicle, d.propulsion.prop);
  // Ideal Δv delivered (rocket equation with the mass actually consumed).
  const delivered = ((G0 * engine.ispVac) / 1000) * Math.log(b.massStart / mass);
  const p = d.propulsion;
  d.propulsion =
    b.system === 'ICPS'
      ? { ...p, icpsDvUsed: p.icpsDvUsed + delivered, icpsBurns: p.icpsBurns + 1 }
      : b.system === 'CM' || b.system === 'RCS'
        ? { ...p, orionDvUsed: p.orionDvUsed + delivered, rcsDvUsed: p.rcsDvUsed + delivered }
        : b.system === 'MAIN'
        ? { ...p, orionDvUsed: p.orionDvUsed + delivered, mainDvUsed: p.mainDvUsed + delivered, mainBurns: p.mainBurns + 1 }
          : { ...p, orionDvUsed: p.orionDvUsed + delivered, auxDvUsed: p.auxDvUsed + delivered, auxBurns: p.auxBurns + 1 };
  d.burn = null;
  pushTrail(d, d.t, d.ship);
  d.predictionDirty = true;
  const planned = dvMagnitude(b.dv);
  const short = delivered < planned - 1e-4;
  const why = tr(reason === 'cutoff' ? 'burn.cutoffManual' : short ? 'burn.depleted' : 'burn.complete');
  logTo(d, short ? 'CAUTION' : 'INFO', tr('burn.end', { id: b.id, why, dv: formatDvMs(delivered), dur: formatNumber(d.t - b.tStart, 0) }));
  if (b.id === 'CMR') return;
  if (b.id === 'E4' || b.id === 'E5') {
    d.autoBurns = { ...d.autoBurns, [b.id]: { ...d.autoBurns[b.id], status: 'done' } };
    d.phase = b.id === 'E4' ? 'ORBITA_BAJA' : 'ORBITA_ALTA';
    return;
  }
  const m = d.maneuvers[b.id];
  const done = { executions: m.executions + 1, lastExecutedAt: d.t };
  if (m.tig === null) {
    // Corrections and the manual maneuver are repeatable: they go back to blank.
    setManeuver(d, b.id, { ...done, status: 'pending', confirmed: false, computed: false, dv: ZERO_DV });
  } else {
    setManeuver(d, b.id, { ...done, status: 'done' });
  }
  // The guard closes on its own after the burn.
  d.switches = { ...d.switches, mainArm: b.system === 'MAIN' ? false : d.switches.mainArm, auxArm: b.system === 'AUX' ? false : d.switches.auxArm };
  if (b.id === 'E9') {
    d.phase = 'TRANSITO_IDA';
    d.record = { ...d.record, tliAt: d.t };
  }
}

/** Fires the crew maneuver `id` with its planned Δv. */
export function executeManeuver(d: Draft, id: ManeuverId): boolean {
  const m = d.maneuvers[id];
  if (!startBurn(d, id, m.system, m.dv, m.eventId)) {
    if (m.status === 'committed') setManeuver(d, id, { status: 'pending' });
    return false;
  }
  setManeuver(d, id, { status: 'burning' });
  return true;
}

// ---------- Separations ----------

function separateSrb(d: Draft): void {
  d.vehicle = { ...d.vehicle, srbSeparated: true };
  const p = d.propulsion.prop;
  setProp(d, [0, p[1], p[2], p[3], p[4]]);
  // The 8 separation motors of each booster push it sideways (~7 m/s); the rest is the thrust of the RS‑25s that keep firing.
  spawnDebris(d, 'SRB', 'SRB-L', [-1, SRB_SEPARATION_SPEED], [-20, 6.3], 1.0e-4);
  spawnDebris(d, 'SRB', 'SRB-R', [-1, -SRB_SEPARATION_SPEED], [-20, -6.3], 1.0e-4);
  mark(d, 'E2', d.ship.r, d.t);
  logTo(d, 'EVENT', tr('log.srbSep'), 'E2');
}

function jettisonLas(d: Draft): void {
  d.vehicle = { ...d.vehicle, lasJettisoned: true };
  spawnDebris(d, 'LAS', 'LAS', [45, 12], [49, 0], 2.8e-3);
  spawnDebris(d, 'FAIRING', 'FAIRING', [-4, -10], [40, 0], 2e-2);
  logTo(d, 'EVENT', tr('log.las'), 'E2');
}

function separateCore(d: Draft): void {
  const eph = ephemerisOf(d);
  d.vehicle = { ...d.vehicle, coreSeparated: true };
  const p = d.propulsion.prop;
  spawnDebris(d, 'CORE', 'CORE', [-1.5, 0], [-45, 0], 5.5e-4);
  setProp(d, [p[0], 0, p[2], p[3], p[4]]);
  d.phase = 'INSERCION';
  d.ascentEngines = [];
  const el = earthElements(d.ship, d.t, eph);
  const speedRel = length(sub(d.ship.v, airVelocity(d.ship.r, eph.earth(d.t))));
  d.record = { ...d.record, insertion: { t: d.t, altitude: el.r - R_EARTH, speed: el.speed, speedRel, fpaDeg: el.fpaDeg } };
  mark(d, 'E3', d.ship.r, d.t);
  logTo(d, 'EVENT', tr('log.coreSep', { alt: formatNumber(el.r - R_EARTH, 1), speed: formatNumber(el.speed, 3) }), 'E3');
  d.predictionDirty = true;
}

export function separateIcps(d: Draft): void {
  if (d.vehicle.icpsSeparated) return;
  if (d.burn?.system === 'ICPS') endBurn(d, 'cutoff');
  d.vehicle = { ...d.vehicle, icpsSeparated: true };
  d.record = { ...d.record, icpsSepAt: d.t };
  // The pyro master arm goes back to safe after firing (as the guards used to close on their own).
  d.switches = { ...d.switches, pyroArm: false };
  spawnDebris(d, 'ICPS', 'ICPS', [-0.6, 0], [-11, 0], 5e-3);
  const p = d.propulsion.prop;
  setProp(d, [p[0], p[1], 0, p[3], p[4]]);
  mark(d, 'E6', d.ship.r, d.t);
  logTo(d, 'EVENT', tr('log.icpsSep'), 'E6');
  for (const id of ['E4', 'E5'] as const) {
    if (d.autoBurns[id].status === 'pending') {
      d.autoBurns = { ...d.autoBurns, [id]: { ...d.autoBurns[id], status: 'cancelled' } };
      logTo(d, 'WARNING', tr('log.icpsBurnCancelled', { id }));
    }
  }
  d.predictionDirty = true;
}

export function separateCm(d: Draft): void {
  if (d.vehicle.cmSeparated) return;
  if (d.burn && d.burn.system !== 'ICPS') endBurn(d, 'cutoff');
  d.vehicle = { ...d.vehicle, cmSeparated: true };
  d.record = { ...d.record, cmSepAt: d.t };
  d.entry = initialEntry(d.t);
  d.switches = { ...d.switches, pyroArm: false, mainArm: false, auxArm: false };
  d.thc = 0;
  spawnDebris(d, 'SM', 'SM', [-1.2, 0], [-4.3, 0], 1.7e-3);
  const p = d.propulsion.prop;
  setProp(d, [p[0], p[1], p[2], 0, p[4]]);
  mark(d, 'E13', d.ship.r, d.t);
  logTo(d, 'EVENT', tr('log.cmSep'), 'E13');
}

// ---------- Entry ----------

/**
 * CM raise burn ([SPL]: EI − 16 min), closed loop on the EI angle ([A1E]): the capsule's RCS
 * thrusts along the local horizontal for as long as it takes to leave the two-body EI angle at
 * the corridor target. The service module, separated 4 min before, stays on the steeper path
 * that the tuning gives the stack. The burn is capped at CM_RAISE_MAX_DURATION (an assumption).
 */
function cmRaiseBurn(d: Draft): void {
  if (d.burn || d.record.cmRaise || !d.vehicle.cmSeparated) return;
  const tEi = timeToEntry(d);
  // Too late to finish it before EI (a late manual separation): no burn.
  if (!(tEi > CM_RAISE_MAX_DURATION + 60)) return;
  const earth = ephemerisOf(d).earth(d.t);
  const rRel = sub(d.ship.r, earth.r);
  const vRel = sub(d.ship.v, earth.v);
  const up = normalize(rRel);
  const horizontal = normalize(sub(vRel, scale(up, dot(vRel, up))));
  const rpMiss = (dv: number): number => {
    const el = orbitElements(rRel, add(vRel, scale(horizontal, dv)), GM_EARTH);
    return el.rp - perigeeRadiusForEntry(el.energy, ENTRY_CORRIDOR.target);
  };
  const engine = ENGINES.CMRCS;
  const mass = totalMass(d.vehicle, d.propulsion.prop);
  const dv18 = dvForDuration(engine, mass, CM_RAISE_NOMINAL_DURATION);
  // Secant on the two-body perigee, which is almost linear in such a small Δv.
  let a = 0;
  let fa = rpMiss(a);
  let b = dv18;
  let fb = rpMiss(b);
  for (let i = 0; i < 10 && Math.abs(fb) > 1e-7 && fb !== fa; i++) {
    const c = b - (fb * (b - a)) / (fb - fa);
    a = b;
    fa = fb;
    b = c;
    fb = rpMiss(c);
  }
  const dvMax = dvForDuration(engine, mass, CM_RAISE_MAX_DURATION);
  const dv = Math.max(-dvMax, Math.min(dvMax, b));
  d.record = { ...d.record, cmRaise: { t: d.t, dv, duration: burnDuration(engine, mass, Math.abs(dv)), miss18: rpMiss(dv18) } };
  if (Math.abs(dv) < 1e-7) return;
  startBurn(d, 'CMR', 'CM', { prograde: Math.abs(dv), normal: 0, radial: 0 }, null, false, scale(horizontal, Math.sign(dv)));
}

/**
 * One entry guidance cycle (every ENTRY_GUIDANCE_CYCLE s from EI): samples the sensed load, runs the
 * guidance and starts the bank ramp toward the new command. Ends the mission if the flown load
 * exceeds the NASA‑STD‑3001 emergency curve.
 */
function entryCycle(d: Draft): void {
  const e = d.entry;
  if (!e || e.eiT === null || e.aim === null) return;
  const earth = ephemerisOf(d).earth(d.t);
  const rRel = sub(d.ship.r, earth.r);
  const vRel = sub(d.ship.v, earth.v);
  const mass = totalMass(d.vehicle, d.propulsion.prop);
  const f = entryForces(rRel, airRelative(rRel, vRel), mass);
  const gHistory = [...e.gHistory, f.gx];
  const g = guidanceCycle({ rRel, vRel, t: d.t, mass, aim: e.aim, gx: f.gx, gHistory, prev: e.guidance });
  const peak = f.gx > e.gMax;
  const hot = f.heatFlux > e.fluxMax;
  d.entry = {
    ...e,
    cycle: e.cycle + 1,
    guidance: g,
    bank: rampToward(bankAt(e.bank, d.t), g.command, d.t),
    gHistory,
    gMax: peak ? f.gx : e.gMax,
    gMaxT: peak ? d.t : e.gMaxT,
    fluxMax: hot ? f.heatFlux : e.fluxMax,
    fluxMaxT: hot ? d.t : e.fluxMaxT,
  };
  if (!g.converged && e.guidance.converged) logTo(d, 'WARNING', tr('log.entryNoSolution'));
  if (g.limiting && !e.guidance.limiting) logTo(d, 'CAUTION', tr('log.gLimiter', { g: formatNumber(f.gx, 1) }));
  if (exceedsCurve(gHistory, ENTRY_GUIDANCE_CYCLE, G_CURVE_EMERGENCY)) {
    logTo(d, 'WARNING', tr('log.gEmergency'));
    finish(d, 'entry-g', tr('out.gLoad', { g: formatNumber(Math.max(e.gMax, f.gx), 1) }));
  }
}

// ---------- Descent under parachutes and splashdown ----------

/** Altitude (km) and air-relative velocity of the capsule now. */
function airState(d: Draft): { rRel: Vec3; vAir: Vec3; altitude: number } {
  const earth = ephemerisOf(d).earth(d.t);
  const rRel = sub(d.ship.r, earth.r);
  return { rRel, vAir: sub(d.ship.v, airVelocity(d.ship.r, earth)), altitude: length(rRel) - R_EARTH };
}

/** Dynamic pressure (Pa) on a ship state. */
function dynamicPressure(s: ShipState, t: number, eph: ReturnType<typeof ephemerisOf>): number {
  const earth = eph.earth(t);
  const rho = airDensity(length(sub(s.r, earth.r)) - R_EARTH);
  const v = length(sub(s.v, airVelocity(s.r, earth))) * 1000;
  return 0.5 * rho * v * v;
}

/** Releases mass from the capsule (kg): the forward bay cover, a cut or broken parachute. */
function shed(d: Draft, kg: number): void {
  d.vehicle = { ...d.vehicle, cmShed: d.vehicle.cmShed + kg };
}

const chuteName = (c: Chute): string => tr(c.kind === 'MAIN' ? 'chute.main' : 'chute.drogue', { n: c.id.slice(-1) });

/** Releases a parachute as a falling part, from the end of its risers (~30 m drogues, ~70 m mains, [TEX19]). */
function releaseChute(d: Draft, c: Chute): void {
  const main = c.kind === 'MAIN';
  spawnDebris(d, main ? 'MAIN' : 'DROGUE', c.id, [0, 0], [main ? 70 : 30, 0], main ? MAIN_BALLISTIC : DROGUE_BALLISTIC);
}

/** Ends parachutes (cut or broken) at the current instant: off the list of open ones, mass shed, released. */
function endChutes(d: Draft, ids: readonly string[], status: 'cut' | 'broken'): Chute[] {
  const ds = d.descent;
  if (!ds) return [];
  const ended: Chute[] = [];
  const chutes = ds.chutes.map((c) => {
    if (c.status !== 'open' || !ids.includes(c.id)) return c;
    const e: Chute = { ...c, status, endedAt: d.t };
    ended.push(e);
    return e;
  });
  d.descent = { ...ds, chutes };
  shed(d, chutesMass(ended));
  for (const c of ended) releaseChute(d, c);
  return ended;
}

/** Breaks every open parachute whose load is at or above the strength of its lines ([CPF], D6). */
function checkChuteLoads(d: Draft, only?: string): void {
  const ds = d.descent;
  if (!ds || ds.fixed) return;
  const q = dynamicPressure(d.ship, d.t, ephemerisOf(d));
  for (const c of ds.chutes) {
    if (c.status !== 'open' || (only && c.id !== only)) continue;
    const load = chuteLoad(c, d.t, q);
    if (!breaksChute(c.kind, load) && c.id !== only) continue;
    endChutes(d, [c.id], 'broken');
    logTo(d, 'WARNING', tr('log.chuteBroken', { name: chuteName(c), kn: formatNumber(load / 1000, 0), max: formatNumber(CHUTES[c.kind].strength / 1000, 0) }));
  }
}

/** [FBC15] Forward bay cover mortars: its three parachutes leave; the guidance stops. */
function fireMortars(d: Draft): void {
  if (d.descent || !d.vehicle.cmSeparated) return;
  d.descent = { mortarT: d.t, fbcT: null, drogueT: null, mainT: null, chutes: [], fixed: null, bagsAt: null };
  const { altitude } = airState(d);
  logTo(d, 'INFO', tr('log.fbcMortar', { ft: formatNumber(altitude / 0.0003048, 0) }));
}

/** [FBC15] Forward bay cover jettison, 1.4 s after its parachutes' mortars. */
function jettisonFbc(d: Draft): void {
  const ds = d.descent;
  if (!ds || ds.fbcT !== null) return;
  d.descent = { ...ds, fbcT: d.t };
  shed(d, FBC_MASS + 3 * FBCP_MASS);
  // ASSUMPTION: pushed off along the capsule's axis at ~10 m/s by its thrusters.
  spawnDebris(d, 'FBC', 'FBC', [10, 0], [1.5, 0], FBC_BALLISTIC);
  logTo(d, 'INFO', tr('log.fbcJettison'));
}

/** Drogue mortars, DROGUE_DEPLOY_DELAY after the cover: both drogues, reefed; the warp down to ×1 (D12). */
function deployDrogues(d: Draft): void {
  const ds = d.descent;
  // Not after a backup Main Deploy fired in the second between the cover and the drogues.
  if (!ds || ds.drogueT !== null || ds.mainT !== null) return;
  d.descent = { ...ds, drogueT: d.t, chutes: [...ds.chutes, ...deployChutes('DROGUE', d.t)] };
  const e = d.entry;
  const { rRel, vAir, altitude } = airState(d);
  const aimMiss = e?.aim != null ? groundDistance(rRel, groundPoint(e.aim, d.t)) : NaN;
  const targetMiss = e?.target != null ? groundDistance(rRel, groundPoint(e.target, d.t)) : NaN;
  const speed = length(vAir);
  d.record = { ...d.record, drogue: { t: d.t, aimMiss, targetMiss, speed } };
  logTo(d, 'EVENT', tr('log.drogues', { ft: formatNumber(altitude / 0.0003048, 0), v: formatNumber(speed * 1000, 0), miss: formatNumber(targetMiss, 1) }));
  if (!d.headless && d.clock.warp > 1) {
    // D12 of the entry plan: down to ×1 when the drogues open, without coming back on its own.
    d.clock = { ...d.clock, warp: 1 };
    d.warpRestore = null;
  }
}

/** [SPL] At 5,400 ft the drogues are cut and the pilots pull out the three mains, reefed. */
function deployMains(d: Draft): void {
  const ds = d.descent;
  if (!ds || ds.mainT !== null) return;
  const cut = endChutes(d, ds.chutes.filter((c) => c.kind === 'DROGUE').map((c) => c.id), 'cut');
  const cur = d.descent ?? ds;
  d.descent = { ...cur, mainT: d.t, chutes: [...cur.chutes, ...deployChutes('MAIN', d.t)] };
  const { vAir, altitude } = airState(d);
  d.record = { ...d.record, mains: { t: d.t, speed: length(vAir), altitude } };
  logTo(d, 'EVENT', tr(cut.length > 0 ? 'log.mains' : 'log.mainsNoDrogue', { ft: formatNumber(altitude / 0.0003048, 0), v: formatNumber(length(vAir) * 1000, 0) }));
}

/** Log line when the reefing cutters of a kind of parachute fire (stage 1 → 2 → fully open). */
function disreef(d: Draft, kind: ChuteKind, stage: number): void {
  if (!d.descent?.chutes.some((c) => c.kind === kind && c.status === 'open')) return;
  logTo(d, 'INFO', tr(`log.disreef.${kind}.${stage}` as 'log.disreef.DROGUE.1'));
}

// ---------- Backup switches of the descent (pyro placard, D6) ----------

const altitudeFt = (km: number): string => formatNumber(km / 0.0003048, 0);

/** The backup switch fired: the pyro master arm goes back to safe, as after a separation. */
function backupFired(d: Draft): void {
  d.switches = { ...d.switches, pyroArm: false };
}

/**
 * Drogue Deploy (backup): fires the forward bay cover mortars now, so the cover goes 1.4 s later and
 * the drogues 1 s after it, as in the automatic sequence; the guidance stops. Only after EI and below
 * CPAS_ENABLE_ALTITUDE ([FBC15], 35,000 ft): above, no effect. Once the sequence has started, no effect.
 * Early and fast, the drogues may break (their load against their lines, D6).
 */
export function backupDrogueDeploy(d: Draft): void {
  const { altitude } = airState(d);
  if (!d.vehicle.cmSeparated || !d.entry || d.entry.eiT === null || altitude > CPAS_ENABLE_ALTITUDE) {
    logTo(d, 'CAUTION', tr('log.bk.drogueHigh', { ft: altitudeFt(CPAS_ENABLE_ALTITUDE) }));
    return;
  }
  if (d.descent) {
    logTo(d, 'INFO', tr('log.bk.drogueLate'));
    return;
  }
  logTo(d, 'WARNING', tr('log.bk.drogue', { ft: altitudeFt(altitude) }));
  fireMortars(d);
  backupFired(d);
}

/**
 * Main Deploy (backup): cuts the drogues and pulls out the three mains now, reefed, at whatever
 * altitude: high and fast they may break (D6). It needs the forward bay cover off (the mains are
 * packed under it): before, no effect.
 */
export function backupMainDeploy(d: Draft): void {
  const ds = d.descent;
  if (!ds || ds.fbcT === null) {
    logTo(d, 'CAUTION', tr('log.bk.mainCover'));
    return;
  }
  if (ds.fixed || ds.mainT !== null) {
    logTo(d, 'INFO', tr('log.bk.mainLate'));
    return;
  }
  logTo(d, 'WARNING', tr('log.bk.main', { ft: altitudeFt(airState(d).altitude) }));
  deployMains(d);
  backupFired(d);
}

/**
 * Riser Cut / Upright Deploy (backup). In the air it cuts the risers of every open parachute: the
 * capsule falls free until the automatic main deploy at 5,400 ft, if the mains are still packed, or
 * to the surface. Afloat it inflates the uprighting bags now if they have not started. ASSUMPTION:
 * the bags are only enabled after splashdown (in the air the switch only cuts risers).
 */
export function backupRiserCut(d: Draft): void {
  const ds = d.descent;
  if (ds?.fixed) {
    if (ds.bagsAt !== null && d.t >= ds.bagsAt) {
      logTo(d, 'INFO', tr('log.bk.bagsLate'));
      return;
    }
    d.descent = { ...ds, bagsAt: d.t };
    logTo(d, 'INFO', tr('log.bk.bags'));
    backupFired(d);
    return;
  }
  const open = ds?.chutes.filter((c) => c.status === 'open') ?? [];
  if (open.length === 0) {
    logTo(d, 'CAUTION', tr('log.bk.riserNone'));
    return;
  }
  endChutes(d, open.map((c) => c.id), 'cut');
  logTo(d, 'WARNING', tr('log.bk.riser', { ft: altitudeFt(airState(d).altitude) }));
  backupFired(d);
}

/**
 * Contact with the surface of the capsule alone (E15, D11): on the water at no more than
 * splashLimit (20 mph, or 33 ft/s under two mains) it floats (the mains are cut, [CPAS26]);
 * faster, or on land (the mask along the ground track, mission/trackWater.ts), the mission fails.
 */
function touchdown(d: Draft): void {
  const { rRel, vAir } = airState(d);
  const angle = groundAngle(rRel, d.t);
  const water = isWaterAt(angle);
  const speed = length(vAir);
  const e = d.entry;
  const targetMiss = e?.target != null ? groundDistance(rRel, groundPoint(e.target, d.t)) : NaN;
  const mass = totalMass(d.vehicle, d.propulsion.prop);
  d.record = { ...d.record, splash: { t: d.t, speed, targetMiss, mass, water } };
  const v = formatNumber(speed * 1000, 1);
  const miss = formatNumber(targetMiss, 1);
  if (!water) {
    logTo(d, 'WARNING', tr('log.land', { v }));
    finish(d, 'land', tr('out.land', { v }));
    return;
  }
  const limit = splashLimit(d.descent?.chutes ?? []);
  if (speed > limit) {
    const broken = d.descent?.chutes.some((c) => c.status === 'broken') ?? false;
    logTo(d, 'WARNING', tr('log.splashFast', { v }));
    finish(d, broken ? 'chutes-broken' : 'splash-fast', tr(broken ? 'out.chutesBroken' : 'out.splashFast', { v, max: formatNumber(limit * 1000, 1) }));
    return;
  }
  mark(d, 'E15', d.ship.r, d.t);
  logTo(d, 'EVENT', tr('log.e15', { v, miss }), 'E15');
  const ds = d.descent;
  if (ds) {
    const mains = ds.chutes.filter((c) => c.status === 'open').map((c) => c.id);
    if (endChutes(d, mains, 'cut').length > 0) logTo(d, 'INFO', tr('log.riserCut'));
    d.descent = { ...(d.descent ?? ds), fixed: earthFixedPoint(rRel, d.t), bagsAt: d.t + BAGS_START };
  } else {
    d.descent = { mortarT: d.t, fbcT: null, drogueT: null, mainT: null, chutes: [], fixed: earthFixedPoint(rRel, d.t), bagsAt: d.t + BAGS_START };
  }
  d.ship = afloatState(d.descent.fixed ?? rRel, d.t, ephemerisOf(d));
}

/** Monitors of the descent for the next segment: only while they apply. */
function descentMonitors(d: Draft): Monitor[] {
  if (!d.vehicle.cmSeparated || !d.entry || d.entry.eiT === null) return [];
  const ds = d.descent;
  if (!ds) {
    // h + lead·ḣ through the drogue altitude: the mortars fire so the drogues leave near it.
    return [
      {
        g: (s, t, eph) => {
          const earth = eph.earth(t);
          const rel = sub(s.r, earth.r);
          const r = length(rel);
          return r - R_EARTH + (FBC_MORTAR_LEAD * dot(rel, sub(s.v, earth.v))) / r - DROGUE_DEPLOY_ALTITUDE;
        },
        falling: 'mortar',
      },
    ];
  }
  if (ds.fixed) return [];
  const list: Monitor[] = [];
  if (ds.drogueT !== null && ds.mainT === null) {
    list.push({ g: (s, t, eph) => length(sub(s.r, eph.earth(t).r)) - R_EARTH - MAIN_DEPLOY_ALTITUDE, falling: 'main-deploy' });
  }
  for (const c of ds.chutes) {
    if (c.status !== 'open') continue;
    const strength = CHUTES[c.kind].strength;
    list.push({ g: (s, t, eph) => chuteLoad(c, t, dynamicPressure(s, t, eph)) - strength, rising: 'chute-load', tag: c.id });
  }
  return list;
}

function finish(d: Draft, kind: Outcome['kind'], text: string): void {
  d.outcome = { kind, t: d.t, text };
  d.clock = { running: false, warp: 1 };
  d.prediction = null;
  d.burn = null;
  d.ascentEngines = [];
  d.thc = 0;
}

function handleEvent(d: Draft, ev: SimEvent): void {
  const eph = ephemerisOf(d);
  const at = d.t;
  d.t = ev.t; // the log carries the exact instant of the event
  switch (ev.type) {
    case 'periapsis':
    case 'apoapsis': {
      const el = earthElements(ev.state, ev.t, eph);
      d.record = {
        ...d.record,
        apsides: [...d.record.apsides.slice(-49), { type: ev.type, t: ev.t, radius: el.r, energy: el.energy }],
      };
      if (!isPostTli(d.phase) && d.phase !== 'ASCENSO') {
        logTo(d, 'INFO', tr(ev.type === 'periapsis' ? 'log.perigee' : 'log.apogee', { alt: formatNumber(el.r - R_EARTH, 0) }));
      }
      break;
    }
    case 'perilune': {
      const p = periluneOf(ev, eph);
      if (!d.record.perilune || p.altitude < d.record.perilune.altitude) d.record = { ...d.record, perilune: p };
      mark(d, 'E11', ev.state.r, ev.t);
      logTo(d, 'EVENT', tr('log.flyby', { alt: formatNumber(p.altitude, 0) }), 'E11');
      break;
    }
    case 'soi-enter':
      d.phase = 'SOBREVUELO';
      logTo(d, 'INFO', tr('log.soiEnter'));
      break;
    case 'soi-exit':
      d.phase = 'REGRESO';
      mark(d, 'E12', ev.state.r, ev.t);
      logTo(d, 'INFO', tr('log.soiExit'), 'E12');
      break;
    case 'los':
      logTo(d, 'CAUTION', tr('log.los'));
      break;
    case 'aos':
      logTo(d, 'INFO', tr('log.aos'));
      break;
    case 'net-dsn':
      logTo(d, 'INFO', tr('log.netDsn'));
      break;
    case 'net-nsn':
      logTo(d, 'INFO', tr('log.netNsn'));
      break;
    case 'moon-impact':
      logTo(d, 'WARNING', tr('log.moonImpact'));
      finish(d, 'moon-impact', tr('out.moonImpact'));
      break;
    case 'surface':
      if (d.vehicle.cmSeparated && d.record.ei && isPostTli(d.phase)) {
        touchdown(d);
        break;
      }
      logTo(d, 'WARNING', tr('log.surface'));
      finish(d, 'crash', tr('out.crash'));
      break;
    case 'mortar':
      fireMortars(d);
      break;
    case 'main-deploy':
      deployMains(d);
      break;
    case 'chute-load':
      checkChuteLoads(d, ev.tag);
      break;
    case 'ei': {
      const el = earthElements(ev.state, ev.t, eph);
      const ei = entryInterfaceOf(ev, eph);
      d.record = { ...d.record, ei: { ...ei, rp: el.rp, energy: el.energy } };
      const postTli = isPostTli(d.phase);
      d.phase = 'ENTRADA';
      mark(d, 'E14', ev.state.r, ev.t);
      const data = tr('log.eiData', { fpa: formatNumber(ei.fpaDeg, 2), v: formatNumber(ei.speed, 3) });
      logTo(d, 'EVENT', tr('log.ei', { data }), 'E14');
      if (!postTli) {
        finish(d, 'reentry-early', tr('out.reentryEarly'));
      } else if (!d.vehicle.cmSeparated || !d.entry) {
        finish(d, 'entry-no-sep', tr('out.noSep'));
      } else {
        // EI is no longer the end: the guidance starts and aims at the landing target (the nominal
        // one in params.json, fixed to the Earth; without it, 3,148 km past this EI).
        const rRel = sub(ev.state.r, eph.earth(ev.t).r);
        const nominal = d.params.nominal.landingTarget;
        const target = nominal ? (nominal.angleDeg * Math.PI) / 180 : groundAngle(rRel, ev.t) + EI_TO_SPLASHDOWN_RANGE / R_EARTH;
        d.entry = { ...d.entry, eiT: ev.t, target, aim: target - DROGUE_TO_SPLASHDOWN_RANGE / R_EARTH };
        if (d.stopAtEi) {
          d.clock = { ...d.clock, running: false };
        } else if (!d.headless && d.clock.warp > 10) {
          // D12 of the entry plan: down to ×10 at EI (the whole entry lasts ~10 min), without coming back on its own.
          d.clock = { ...d.clock, warp: 10 };
          d.warpRestore = null;
        }
      }
      break;
    }
    case 'ei-exit': {
      // Terminal only for the capsule alone: it climbed back above EI after entering.
      if (!d.vehicle.cmSeparated || !d.record.ei) break;
      const ei = d.record.ei;
      const data = tr('log.eiData', { fpa: formatNumber(ei.fpaDeg, 2), v: formatNumber(ei.speed, 3) });
      logTo(d, 'WARNING', tr('log.skipOut'));
      finish(d, 'entry-skip', tr('out.skip', { data }));
      break;
    }
    case 'blackout': {
      const e = d.entry;
      if (!e || e.eiT === null || e.blackoutStart !== null) break;
      d.entry = { ...e, blackoutStart: ev.t };
      logTo(d, 'CAUTION', tr('log.blackout'));
      break;
    }
    case 'blackout-end': {
      const e = d.entry;
      if (!e || e.blackoutStart === null || e.blackoutEnd !== null) break;
      d.entry = { ...e, blackoutEnd: ev.t };
      logTo(d, 'INFO', tr('log.blackoutEnd', { min: formatNumber((ev.t - e.blackoutStart) / 60, 1) }));
      break;
    }
  }
  if (!d.outcome) d.t = at;
}

interface Breakpoint {
  readonly t: number;
  readonly key: string;
  readonly apply: (d: Draft) => void;
}

/** Pending time triggers (each one is consumed only once). */
function breakpoints(d: Draft): Breakpoint[] {
  const list: Breakpoint[] = [];
  const once = (key: string, t: number, apply: (d: Draft) => void): void => {
    if (!d.oneShots.includes(key)) list.push({ t, key, apply });
  };
  if (d.phase === 'ASCENSO') {
    const S = ASCENT_SEQUENCE;
    // Terminal count [CNT]: the main milestones go to the log, the warp drops to ×1 when the
    // automated launch sequencer takes over (to watch the launch, as before E4 and E5) and the
    // RS‑25s start held down on the pad.
    for (const m of COUNTDOWN) {
      if (m.met >= 0 || !m.log) continue;
      const log = m.log;
      once(`cd:${m.id}`, m.met, (x) => {
        if (m.id === 'RS25') x.ascentEngines = ['RS25'];
        if (m.met === MET_ALS && !x.headless && !x.switches.autoCrew && x.clock.warp > 1) {
          x.clock = { ...x.clock, warp: 1 };
          x.warpRestore = null;
        }
        logTo(x, m.id === 'RS25' ? 'EVENT' : 'INFO', tr(log));
      });
    }
    // Only splits the hold-down: the RS‑25 power schedule changes slope at T‑1 s (see rs25PowerLevel).
    once('asc:rs25full', -1, () => undefined);
    once('asc:liftoff', 0, (x) => {
      // T‑0: the boosters ignite, the umbilicals release and the rocket starts to climb.
      x.ascentEngines = ['SRB', 'RS25'];
      mark(x, 'E1', x.ship.r, 0);
      logTo(x, 'EVENT', tr('log.liftoff'), 'E1');
    });
    once('asc:pitch', S.pitchStart, (x) => {
      logTo(x, 'INFO', tr('log.pitch'));
      // Tower cleared: back to the warp that was waiting for the liftoff to be watched at ×1
      // (slowForLiftoff, the demonstration mode), unless the crew changed it.
      if (x.warpRestore !== null && x.clock.warp === 1) x.clock = { ...x.clock, warp: x.warpRestore };
      x.warpRestore = null;
    });
    // Only splits the segment: the guidance law changes form at this instant.
    once('asc:turn', S.pitchEnd, () => undefined);
    once('asc:burnout', S.srbBurnout, (x) => {
      x.ascentEngines = x.ascentEngines.filter((e) => e !== 'SRB');
      logTo(x, 'INFO', tr('log.srbBurnout'));
    });
    once('asc:srb', S.srbSeparation, separateSrb);
    once('asc:lt', S.linearTangentStart, (x) => {
      x.ascentTan = airPathTangent(x.ship.r, x.ship.v, x.t, ephemerisOf(x));
    });
    once('asc:las', S.lasJettison, jettisonLas);
    once('asc:meco', S.meco, (x) => {
      x.ascentEngines = [];
      const left = x.propulsion.prop[TANK.CORE];
      logTo(x, 'EVENT', tr('log.meco', { pct: formatNumber((100 * left) / MASS.coreProp, 1) }));
    });
    once('asc:core', S.coreSeparation, separateCore);
  }
  if (d.burn) {
    const b = d.burn;
    once(`end:${b.id}:${b.tStart}`, b.tEnd, (x) => endBurn(x, 'complete'));
  }
  for (const id of ['E4', 'E5'] as const) {
    const ab = d.autoBurns[id];
    // Past ignition it returns on its own to the previous warp, unless the crew changed it.
    once(`unwarp:${id}`, ab.met + 20, (x) => {
      if (x.warpRestore !== null && x.clock.warp === 10) x.clock = { ...x.clock, warp: x.warpRestore };
      x.warpRestore = null;
    });
    if (ab.status !== 'pending') continue;
    once(`warp:${id}`, ab.met - 30, (x) => {
      // With the automatic crew (demo mode) it does not slow down: nobody has to watch the burn.
      if (x.headless || x.switches.autoCrew || x.clock.warp <= 10) return;
      x.warpRestore = x.clock.warp;
      x.clock = { ...x.clock, warp: 10 };
    });
    once(`burn:${id}`, ab.met, (x) => {
      const ok = startBurn(x, id, 'ICPS', x.autoBurns[id].dv, id, x.autoBurns[id].hold);
      x.autoBurns = { ...x.autoBurns, [id]: { ...x.autoBurns[id], status: ok ? 'burning' : 'cancelled' } };
    });
  }
  once('e6:start', MET_E6_PROX_OPS_START, (x) => {
    if (x.vehicle.icpsSeparated) return;
    if (x.switches.autoCrew) {
      separateIcps(x);
    } else {
      x.proc = { ...x.proc, activeId: 'SEP_ICPS', cursor: null };
      logTo(x, 'INFO', tr('log.e6Window'));
      autoPause(x);
    }
  });
  once('e6:end', MET_E6_PROX_OPS_END, (x) => {
    if (x.vehicle.icpsSeparated) logTo(x, 'INFO', tr('log.e6End'));
  });
  if (d.vehicle.icpsSeparated && !d.headless) {
    once('icps:disposal', MET_ICPS_DISPOSAL, icpsDisposalBurn);
    CUBESAT_DEPLOYMENTS.forEach((c, i) => once(`cubesat:${i}`, c.met, (x) => deployCubesat(x, i)));
  }
  for (const id of ['E7', 'E8', 'E9'] as const) {
    const m = d.maneuvers[id];
    if (m.tig === null || m.status === 'done' || m.status === 'burning') continue;
    const title = MANEUVER_TITLE[id];
    once(`lead:${id}`, m.tig - BURN_LEAD_TIME, (x) => {
      if (x.switches.autoCrew) return;
      x.proc = { ...x.proc, activeId: id, cursor: null };
      logTo(x, 'INFO', tr('log.lead', { id, title, s: BURN_LEAD_TIME }));
      autoPause(x);
    });
    once(`tig:${id}`, m.tig, (x) => {
      const cur = x.maneuvers[id];
      if (cur.status === 'committed' || x.switches.autoCrew) executeManeuver(x, id);
      else logTo(x, 'CAUTION', tr('log.tigNoFire', { id, title, tig: formatMet(cur.tig ?? 0) }));
    });
    once(`miss:${id}`, m.tig + BURN_WINDOW_TOLERANCE, (x) => {
      const cur = x.maneuvers[id];
      if (cur.status === 'done' || cur.status === 'burning') return;
      setManeuver(x, id, { status: 'missed' });
      logTo(x, 'WARNING', tr('log.windowLost', { id, title }));
    });
  }
  const tli = d.record.tliAt;
  if (tli !== null) {
    once('e10:mark', tli + DAY, (x) => {
      mark(x, 'E10', x.ship.r, x.t);
      logTo(x, 'INFO', tr('log.e10'), 'E10');
    });
  }
  // Return to Earth: the automatic crew's CM/SM separation (EI − 20 min) and the CM raise burn
  // (EI − 16 min). Their instants are fixed points of the predicted time to EI: each segment ends
  // at the current estimate and they fire within a millisecond of it, whatever the frames.
  if (isPostTli(d.phase) && !d.record.ei) {
    const tEi = timeToEntry(d);
    if (Number.isFinite(tEi)) {
      const at = (lead: number): number => {
        const tb = d.t + tEi - lead;
        return tb - d.t < 1e-3 ? d.t : tb;
      };
      if (d.switches.autoCrew && !d.vehicle.cmSeparated) once('cm:auto', at(CM_SEP_LEAD_TIME), separateCm);
      if (d.vehicle.cmSeparated && !d.record.cmRaise) once('cm:raise', at(CM_RAISE_LEAD_TIME), cmRaiseBurn);
    }
  }
  // Entry guidance: a cycle every ENTRY_GUIDANCE_CYCLE s from EI until the mortars fire, and a split
  // where the bank ramp ends.
  const e = d.entry;
  const ds = d.descent;
  if (e && e.eiT !== null) {
    if (!ds) once(`entry:${e.cycle}`, e.eiT + e.cycle * ENTRY_GUIDANCE_CYCLE, entryCycle);
    const end = rampEnd(e.bank);
    if (end > d.t) once(`bank:${e.bank.t}`, end, () => undefined);
  }
  // Descent: the cover and the drogues after the mortars, the reefing cutters, and the splits where
  // the parachutes' fill ramps change slope. Afloat: the bags, the RCS safing and the final shutdown.
  if (ds && !ds.fixed) {
    once('fbc:jettison', ds.mortarT + FBC_JETTISON_DELAY, jettisonFbc);
    once('drogue:deploy', ds.mortarT + FBC_JETTISON_DELAY + DROGUE_DEPLOY_DELAY, deployDrogues);
    for (const c of ds.chutes) for (const tb of chuteBreaks(c)) once(`chute:${c.id}:${tb}`, tb, () => undefined);
    for (const kind of ['DROGUE', 'MAIN'] as const) {
      const t0 = kind === 'DROGUE' ? ds.drogueT : ds.mainT;
      if (t0 === null) continue;
      REEF_CUTTERS.forEach((tc, k) => once(`reef:${kind}:${k + 1}`, t0 + tc, (x) => disreef(x, kind, k + 1)));
    }
  } else if (ds?.fixed) {
    const ts = d.record.splash?.t ?? d.t;
    const bags = ds.bagsAt ?? ts + BAGS_START;
    once('float:bags', bags, (x) => logTo(x, 'INFO', tr('log.bags')));
    once('float:bagsFull', bags + BAGS_FULL - BAGS_START, (x) => logTo(x, 'INFO', tr('log.bagsFull')));
    once('float:rcs', ts + RCS_SAFE_AFTER_SPLASH, (x) => logTo(x, 'INFO', tr('log.rcsSafe')));
    once('float:shutdown', ts + SHUTDOWN_AFTER_SPLASH, (x) => {
      const sp = x.record.splash;
      logTo(x, 'EVENT', tr('log.shutdown'));
      finish(
        x,
        'success',
        tr('out.success', {
          miss: formatNumber(sp?.targetMiss ?? NaN, 1),
          v: formatNumber((sp?.speed ?? 0) * 1000, 1),
          g: formatNumber(x.entry?.gMax ?? 0, 1),
        }),
      );
    });
  }
  return list;
}

/** State-dependent triggers (altitude, distance, dynamic pressure), evaluated between segments. */
function stateTriggers(d: Draft, input: PowerInput | null): void {
  const eph = ephemerisOf(d);
  const el = earthElements(d.ship, d.t, eph);
  if (d.phase === 'ASCENSO' && input) {
    // Max Q: logged once the dynamic pressure has started to drop.
    const q = forces(input, d.t, d.ship.r, d.ship.v, d.propulsion.prop).q;
    const peak = d.record.maxQ;
    if (!peak || q > peak.q) {
      d.record = { ...d.record, maxQ: { t: d.t, q, logged: false } };
    } else if (!peak.logged && peak.q > 5000 && q < 0.97 * peak.q) {
      d.record = { ...d.record, maxQ: { ...peak, logged: true } };
      logTo(d, 'INFO', tr('log.maxQ', { q: formatNumber(peak.q / 1000, 1), met: formatMet(peak.t) }));
    }
  }
  if (el.r > LOST_DISTANCE) {
    logTo(d, 'WARNING', tr('log.lost'));
    finish(d, 'lost', tr('out.lost'));
    return;
  }
  if (!isPostTli(d.phase) || d.vehicle.cmSeparated || el.radialSpeed >= 0) return;
  // Time to entry interface from the osculating orbit (valid near Earth).
  const tEi = timeToEntry(d);
  if (tEi <= CM_SEP_PROMPT_LEAD_TIME && !d.oneShots.includes('cm:prompt')) {
    d.oneShots = [...d.oneShots, 'cm:prompt'];
    // Logged also with the automatic crew: Houston's go for the separation hangs from it.
    logTo(d, 'INFO', tr('log.cmPrompt', { min: formatNumber(tEi / 60, 0) }));
    if (!d.switches.autoCrew) {
      d.proc = { ...d.proc, activeId: 'SEP_CM', cursor: null };
      autoPause(d);
    }
  }
}

/**
 * Maximum length of an integration segment. It is shortened when something state-dependent
 * has to be evaluated often: the final approach to Earth (CM/SM separation),
 * manual attitude control and the ascent (Max Q).
 */
function maxChunk(d: Draft): number {
  // On the pad nothing depends on the state: the count's breakpoints split the hold-down.
  if (d.t < 0) return Infinity;
  const rhc = d.attitude.rhc;
  if (d.attitude.mode === 'MAN' && (rhc.pitch !== 0 || rhc.yaw !== 0 || rhc.roll !== 0)) return 1;
  if ((d.burn || d.thc !== 0) && d.attitude.mode !== 'AUTO') return 2;
  if (d.phase === 'ASCENSO') return 5;
  if (!isPostTli(d.phase) || d.vehicle.cmSeparated) return Infinity;
  const el = earthElements(d.ship, d.t, ephemerisOf(d));
  if (el.radialSpeed >= 0 || el.r > 80000) return 1800;
  return timeToEntry(d) < 2 * CM_SEP_PROMPT_LEAD_TIME ? 20 : 120;
}

/**
 * Countdown: the rocket is held down on the pad until T‑0. It follows the pad and only the
 * propellant changes once the RS‑25s start (their flow is linear in time between breakpoints,
 * so Simpson's rule integrates it exactly). Before that nothing is consumed.
 */
function holdDown(d: Draft, until: number): void {
  const eph = ephemerisOf(d);
  const input = powerInputOf(d);
  const t0 = d.t;
  const t1 = Math.min(until, 0);
  if (input && input.engines.length > 0 && t1 > t0) {
    const n = Math.max(2, 2 * Math.ceil((t1 - t0) / 0.1));
    const h = (t1 - t0) / n;
    const used = new Array<number>(TANK_COUNT).fill(0);
    for (let i = 0; i <= n; i++) {
      const t = t0 + i * h;
      const w = i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2;
      const f = forces(input, t, d.ship.r, d.ship.v, d.propulsion.prop);
      for (let k = 0; k < TANK_COUNT; k++) used[k] += w * f.dprop[k];
    }
    setProp(d, d.propulsion.prop.map((p, k) => Math.max(0, p + (h / 3) * used[k])));
  }
  d.t = t1;
  d.ship = padState(t1, eph);
}

/** Computes the predicted trajectory (without future burns) from the current state. */
export function predict(d: SimState): Prediction {
  const eph = ephemerisOf(d);
  const el = earthElements(d.ship, d.t, eph);
  const bound = !isPostTli(d.phase) && el.ra < 0.5 * EARTH_MOON_DISTANCE;
  const duration = bound ? Math.min(1.02 * el.period, 12 * DAY) : 12 * DAY;
  return propagate(d.ship, d.t, duration, eph, { rtol: 1e-10 });
}

function predictionStale(d: Draft): boolean {
  const p = d.prediction;
  if (!p) return true;
  // During a burn the trajectory changes all the time: it is refreshed every 20 s of mission time.
  if (d.burn && d.t - p.t0 > 20) return true;
  return p.end === 'horizon' && d.t > p.t0 + 0.5 * (p.tEnd - p.t0);
}

function mergeAlarms(d: Draft): void {
  const active = evaluateAlarms(d);
  const next: Alarm[] = [];
  for (const c of active) {
    const prev = d.alarms.find((a) => a.id === c.id);
    if (prev) {
      next.push(prev);
    } else {
      next.push({ ...c, since: d.t, acked: false });
      // The LOS and the blackout are already in the log as communications events.
      if (c.id !== 'los' && c.id !== 'blackout') logTo(d, c.level, tr('log.alarm', { level: c.level, text: c.text }));
    }
  }
  if (next.length !== d.alarms.length || next.some((a, i) => a !== d.alarms[i])) d.alarms = next;
}

/**
 * Recomputes derived data (communications, prediction, alarms, active procedure).
 * Called at the end of every advance and every command.
 */
export function finalize(d: Draft, prev: SimState): SimState {
  const eph = ephemerisOf(d);
  d.comms = commsStatus(d.ship.r, d.t, eph, d.ship.v);
  if (!d.headless) {
    advanceDebris(d);
    // Inside the atmosphere a gravity-only prediction means nothing: none after EI.
    if (d.record.ei) d.prediction = null;
    else if (!d.outcome && d.phase !== 'ASCENSO' && (d.predictionDirty || predictionStale(d))) {
      d.prediction = predict(d);
      d.predictionDirty = false;
    }
    // From E13 to splashdown: the forecast of the return (guidance predictor and fall under parachutes).
    if (d.vehicle.cmSeparated && !d.outcome && !d.descent?.fixed) {
      if (forecastStale(d)) d.entryForecast = computeEntryForecast(d, d.entryForecast);
    } else if (d.entryForecast) {
      d.entryForecast = null;
    }
    mergeAlarms(d);
  }
  const active = d.proc.activeId;
  if (active !== 'MAN' && procedureComplete(d, active) && !procedureComplete(prev, active)) {
    d.proc = { ...d.proc, activeId: firstIncompleteProcedure(d) ?? active, cursor: null };
  }
  return d;
}

/** Applies a local mutation to a copy of the state and recomputes derived data. */
export function produce(state: SimState, fn: (d: Draft) => void): SimState {
  const d: Draft = { ...state };
  fn(d);
  return finalize(d, state);
}

/**
 * Advances the simulation `dtSim` seconds of mission time: integrates in segments between
 * triggers (engine ignition and cutoff, separations, windows), processes the
 * detected events, moves the attitude and records the trail.
 * If `maxSteps` runs out, it advances less than requested.
 */
export function advance(state: SimState, dtSim: number, maxSteps = DEFAULT_MAX_STEPS): SimState {
  if (!state.clock.running || state.outcome || dtSim <= 0) return state;
  return produce(state, (d) => {
    const eph = ephemerisOf(d);
    const target = d.t + dtSim;
    let budget = maxSteps;
    // A trigger that slows the warp down ends the frame there: the rest of the frame was
    // requested at the old speed (at ×10000 it would skip the whole launch).
    const warp0 = d.clock.warp;
    while (d.t < target && budget > 0 && d.clock.running && d.clock.warp >= warp0 && !d.outcome) {
      const bp = breakpoints(d).reduce<Breakpoint | null>((a, b) => (!a || b.t < a.t ? b : a), null);
      if (bp && bp.t <= d.t) {
        d.oneShots = [...d.oneShots, bp.key];
        bp.apply(d);
        continue;
      }
      const tb = Math.min(target, bp ? bp.t : Infinity, d.t + maxChunk(d));
      if (d.t < 0) {
        holdDown(d, tb);
        budget -= 1;
        continue;
      }
      const fixed = d.descent?.fixed;
      if (fixed) {
        // Afloat: the capsule moves with the Earth's surface; nothing to integrate.
        d.t = tb;
        d.ship = afloatState(fixed, tb, eph);
        if (tb >= d.trailNextT) pushTrail(d, tb, d.ship);
        updateAttitude(d, 0);
        budget -= 1;
        continue;
      }
      // A parachute already loaded past its lines breaks before integrating on.
      checkChuteLoads(d);
      const input = powerInputOf(d);
      const t0 = d.t;
      // With the capsule's aerodynamics the heat absorbed goes along as one more state component.
      const withHeat = input?.entry?.heat && d.entry ? [...d.propulsion.prop, d.entry.heat] : null;
      const res = integrateWithEvents(d.ship, d.t, tb, eph, {
        hInit: d.hNext,
        maxSteps: budget,
        power: input ? makePower(input) : undefined,
        prop: input ? (withHeat ?? d.propulsion.prop) : undefined,
        terminal: d.vehicle.cmSeparated ? ENTRY_TERMINAL : undefined,
        ignore: d.record.ei ? IGNORE_EI : undefined,
        extra: descentMonitors(d),
        onSample: (t, s) => {
          if (t >= d.trailNextT) pushTrail(d, t, s);
        },
      });
      budget -= res.steps;
      d.ship = res.state;
      d.t = res.t;
      d.hNext = res.hNext;
      if (input) {
        const rcs = ENGINES[thcEngine(d)];
        const before = d.propulsion.prop[rcs.tank];
        setProp(d, res.prop);
        if (withHeat && d.entry) d.entry = { ...d.entry, heat: res.prop[TANK_COUNT] ?? d.entry.heat };
        // Propellant spent by RCS translation also counts as Orion Δv.
        if (d.thc !== 0 && !d.burn && before > res.prop[rcs.tank]) {
          const m1 = totalMass(d.vehicle, d.propulsion.prop);
          const dv = ((G0 * rcs.ispVac) / 1000) * Math.log((m1 + before - res.prop[rcs.tank]) / m1);
          d.propulsion = { ...d.propulsion, rcsDvUsed: d.propulsion.rcsDvUsed + dv, orionDvUsed: d.propulsion.orionDvUsed + dv };
          d.predictionDirty = true;
        }
      }
      for (const ev of res.events) {
        handleEvent(d, ev);
        if (d.outcome) break;
      }
      if (d.outcome) break;
      updateAttitude(d, d.t - t0);
      stateTriggers(d, input);
      // A terminal event that did not end the mission (the entry interface of the capsule) goes on.
      if (!res.complete && !res.terminal) break;
    }
    // Triggers that fall exactly at the end of the segment.
    while (d.clock.running && !d.outcome) {
      const due = breakpoints(d).filter((b) => b.t <= d.t).sort((a, b) => a.t - b.t)[0];
      if (!due) break;
      d.oneShots = [...d.oneShots, due.key];
      due.apply(d);
    }
  });
}
