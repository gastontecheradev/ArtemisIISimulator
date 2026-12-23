import {
  BANK_RATE,
  BANK_REVERSAL_RATE,
  DROGUE_DEPLOY_ALTITUDE,
  EARTH_ROTATION_IN_PLANE,
  EI_ALTITUDE,
  ENTRY_BALLISTIC_RANGE,
  ENTRY_BANK_PROFILE,
  ENTRY_GUIDANCE_CYCLE,
  ENTRY_G_LIMIT,
  ENTRY_INITIAL_ROLL_HDOT,
  ENTRY_LATERAL_CORRIDOR,
  ENTRY_TERMINAL_SPEED,
  GM_EARTH,
  G_CURVE_RETURN,
  R_EARTH,
} from '../constants';
import { airRelative, entryForces, exceedsCurve, liftFrame } from '../entry';
import { Vec3, dot, length, normalize } from '../math/vec3';

/**
 * Simplified PredGuid ([A1E]): the entry guidance of Orion, as a numerical predictor-corrector.
 * - Initial roll: bank 0° (full lift up) until the vertical speed rises above −700 ft/s.
 * - Predictor-corrector: a point-mass model with the same atmosphere and aerodynamics and only
 *   Earth's gravity is flown ahead (fixed-step RK4) to the drogue altitude, and the bank magnitude
 *   is adjusted by secant to null the range error to the aim point. A fixed number of iterations
 *   with a warm start from the previous cycle, so the output is continuous in the state. The
 *   predictor flies a bank magnitude linear in the speed, from the unknown at the current speed to a
 *   fixed final value (ENTRY_BANK_PROFILE, an assumption: PredGuid's internal profile is not public).
 *   With a constant magnitude the capsule glided high and plunged late (a second load peak of ~6 g).
 * - Ballistic: the bank profile is frozen with less than 100 nmi to go. Terminal: from 1,000 ft/s
 *   the heading is held to the drogues.
 * - Lateral: the bank sign flips when the target's lateral offset leaves a corridor that narrows
 *   with speed (as Apollo's).
 * - G-limiter: full lift up while descending with more load than ENTRY_G_LIMIT.
 * Everything is a pure function of the state at the cycle instant.
 */

export type EntryPhase = 'initial' | 'npc' | 'ballistic' | 'terminal';

const TWO_PI = 2 * Math.PI;
export const wrapAngle = (a: number): number => a - TWO_PI * Math.round(a / TWO_PI);

/**
 * Angle of a position relative to Earth's center, measured on the model plane east of the launch
 * pad and fixed to the rotating Earth (radians). The pad is at 0.
 */
export const groundAngle = (rRel: Vec3, t: number): number =>
  Math.atan2(-rRel.x, rRel.y) - EARTH_ROTATION_IN_PLANE * t;

/** Unit vector, relative to Earth's center, of the Earth-fixed point at that ground angle at instant t. */
export function groundPoint(angle: number, t: number): Vec3 {
  const a = angle + EARTH_ROTATION_IN_PLANE * t;
  return { x: -Math.sin(a), y: Math.cos(a), z: 0 };
}

/** Great-circle distance on the ground (km) between a position relative to Earth and a ground point. */
export const groundDistance = (rRel: Vec3, point: Vec3): number =>
  R_EARTH * Math.acos(Math.max(-1, Math.min(1, dot(normalize(rRel), point))));

/** Bank magnitude profile: `mag0` (rad) at speed `v0` (km/s), linear in speed to the fixed final value. */
export interface BankProfile {
  readonly mag0: number;
  readonly v0: number;
}

const clampMag = (m: number): number => Math.max(0, Math.min(Math.PI, m));

/** Bank magnitude of a profile at an air-relative speed (km/s). */
export function profileMag(p: BankProfile, speed: number): number {
  const vf = ENTRY_BANK_PROFILE.finalSpeed;
  const mf = (ENTRY_BANK_PROFILE.finalDeg * Math.PI) / 180;
  if (p.v0 <= vf) return clampMag(p.mag0);
  const u = Math.max(0, Math.min(1, (speed - vf) / (p.v0 - vf)));
  return clampMag(mf + (p.mag0 - mf) * u);
}

export interface EntryPrediction {
  /** Range error at the drogue altitude (km): positive = beyond the aim point. */
  readonly miss: number;
  /** Sensed X-axis load (g) every PREDICT_STEP seconds. */
  readonly g: readonly number[];
  /** The predicted trajectory climbs back above entry interface. */
  readonly skip: boolean;
  /** MET where the prediction ends: the drogue altitude or, if it never gets there, the prediction's limit. */
  readonly tEnd: number;
}

/** Called at every step of the predictor with the MET and the state relative to Earth's center (km, km/s). */
export type PredictionStep = (t: number, rRel: Vec3, vRel: Vec3) => void;

/** Fixed step of the predictor (s): the same as the guidance cycle, so its loads line up with the flown ones. */
const PREDICT_STEP = ENTRY_GUIDANCE_CYCLE;
/** Longest prediction (s): a skip-out that does not come back within this counts as long. */
const PREDICT_MAX = 3600;

type Y = readonly [number, number, number, number, number, number];

/** Acceleration of the predictor's point mass (km/s²) and its sensed load (g). */
function predictorDerivative(y: Y, mass: number, bank: (speed: number) => number): { d: Y; gx: number } {
  const r = { x: y[0], y: y[1], z: y[2] };
  const v = { x: y[3], y: y[4], z: y[5] };
  const rn = length(r);
  const k = -GM_EARTH / (rn * rn * rn);
  let ax = k * r.x;
  let ay = k * r.y;
  let az = k * r.z;
  let gx = 0;
  const vAir = airRelative(r, v);
  const f = entryForces(r, vAir, mass);
  if (f.drag > 0) {
    const lf = liftFrame(r, vAir);
    const dragK = -f.drag / 1000;
    const liftK = (f.lift * Math.cos(bank(length(vAir)))) / 1000;
    ax += dragK * lf.v.x + liftK * lf.up.x;
    ay += dragK * lf.v.y + liftK * lf.up.y;
    az += dragK * lf.v.z + liftK * lf.up.z;
    gx = f.gx;
  }
  return { d: [v.x, v.y, v.z, ax, ay, az], gx };
}

const axpy = (y: Y, h: number, d: Y): Y => [y[0] + h * d[0], y[1] + h * d[1], y[2] + h * d[2], y[3] + h * d[3], y[4] + h * d[4], y[5] + h * d[5]];

/**
 * Flies the point-mass model from a state relative to Earth's center (km, km/s) with a bank
 * magnitude profile (only its vertical component of lift: the reversals average the lateral part
 * out) down to the drogue altitude, and measures the range error to the aim point (a ground angle).
 * With `initialRoll` (a bank, rad), the bank stays there until the vertical speed rises above the
 * initial-roll threshold, as the guidance flies it. With `gridT0` (the MET of the first guidance
 * cycle), the first step is shortened so the steps fall on the guidance's cycles: the end of the
 * initial roll is checked once per step, as the guidance checks it once per cycle, and a
 * prediction started between two cycles would otherwise end the roll up to a step apart (at the
 * bottom of the pull-up that is ~100 km of range).
 */
export function predictEntry(
  rRel: Vec3,
  vRel: Vec3,
  t0: number,
  mass: number,
  profile: BankProfile,
  aim: number,
  initialRoll: number | null = null,
  onStep?: PredictionStep,
  gridT0: number | null = null,
): EntryPrediction {
  let rolling = initialRoll !== null;
  const rollBank = initialRoll ?? 0;
  const bank = (speed: number): number => (rolling ? rollBank : profileMag(profile, speed));
  let y: Y = [rRel.x, rRel.y, rRel.z, vRel.x, vRel.y, vRel.z];
  let t = t0;
  let angle = groundAngle(rRel, t0);
  // Ground angle still to fly to the aim point; decreases as the capsule moves east.
  let toGo = wrapAngle(aim - angle);
  let alt = length(rRel) - R_EARTH;
  let below = alt < EI_ALTITUDE;
  let skip = false;
  const g: number[] = [];
  const offGrid = gridT0 === null ? 0 : PREDICT_STEP - ((((t0 - gridT0) % PREDICT_STEP) + PREDICT_STEP) % PREDICT_STEP);
  let h = offGrid > 1e-6 && offGrid < PREDICT_STEP - 1e-6 ? offGrid : PREDICT_STEP;
  while (t - t0 < PREDICT_MAX) {
    if (rolling) {
      const rn = Math.hypot(y[0], y[1], y[2]);
      if ((y[0] * y[3] + y[1] * y[4] + y[2] * y[5]) / rn > ENTRY_INITIAL_ROLL_HDOT) rolling = false;
    }
    const k1 = predictorDerivative(y, mass, bank);
    const k2 = predictorDerivative(axpy(y, h / 2, k1.d), mass, bank);
    const k3 = predictorDerivative(axpy(y, h / 2, k2.d), mass, bank);
    const k4 = predictorDerivative(axpy(y, h, k3.d), mass, bank);
    const next: Y = [0, 1, 2, 3, 4, 5].map((i) => y[i] + (h / 6) * (k1.d[i] + 2 * k2.d[i] + 2 * k3.d[i] + k4.d[i])) as unknown as Y;
    t += h;
    g.push(k1.gx);
    const r = { x: next[0], y: next[1], z: next[2] };
    if (onStep) onStep(t, r, { x: next[3], y: next[4], z: next[5] });
    const newAngle = groundAngle(r, t);
    const dAngle = wrapAngle(newAngle - angle);
    const newAlt = length(r) - R_EARTH;
    if (newAlt <= DROGUE_DEPLOY_ALTITUDE) {
      const u = (alt - DROGUE_DEPLOY_ALTITUDE) / Math.max(1e-9, alt - newAlt);
      toGo -= u * dAngle;
      return { miss: -toGo * R_EARTH, g, skip, tEnd: t - (1 - u) * h };
    }
    if (newAlt > EI_ALTITUDE && below && newAlt > alt) skip = true;
    if (newAlt < EI_ALTITUDE) below = true;
    toGo -= dAngle;
    angle = newAngle;
    alt = newAlt;
    y = next;
    h = PREDICT_STEP;
  }
  return { miss: -toGo * R_EARTH, g, skip: true, tEnd: t };
}

export interface BankSolution {
  /** Bank magnitude at the current speed (radians, 0 = full lift up, π = full lift down). */
  readonly mag: number;
  /** d(miss)/d(magnitude) from the last secant (km/rad), for the next cycle's warm start. */
  readonly slope: number | null;
  readonly prediction: EntryPrediction;
  /** false if no magnitude reaches the aim point (saturated at full lift up or down). */
  readonly converged: boolean;
}

/** Secant corrections per cycle (fixed, plus a finite difference when there is no usable slope). */
const NPC_ITERATIONS = 2;
/** A prediction this close (km) needs no correction. */
const NPC_TOLERANCE = 0.2;
/** Largest change of magnitude per correction (rad), so a bad slope cannot throw it across. */
const NPC_MAX_STEP = 0.6;
/** Beyond this miss (km) at full lift up or down, there is no solution. */
const NPC_SATURATED = 5;

/**
 * Solves the bank magnitude at the current speed (the start of the profile) that puts the drogue
 * point on the aim point, from a warm start.
 */
export function solveBank(
  rRel: Vec3,
  vRel: Vec3,
  t: number,
  mass: number,
  aim: number,
  warm: { readonly mag: number; readonly slope: number | null },
  initialRoll: number | null = null,
): BankSolution {
  const v0 = length(airRelative(rRel, vRel));
  const f = (m: number): EntryPrediction => predictEntry(rRel, vRel, t, mass, { mag0: m, v0 }, aim, initialRoll);
  let m = clampMag(warm.mag);
  let p = f(m);
  let slope = warm.slope !== null && warm.slope < 0 ? warm.slope : null;
  for (let i = 0; i < NPC_ITERATIONS && Math.abs(p.miss) > NPC_TOLERANCE; i++) {
    if (slope === null) {
      const dm = m < Math.PI / 2 ? 0.1 : -0.1;
      const q = f(m + dm);
      const s = (q.miss - p.miss) / dm;
      slope = Number.isFinite(s) && s < 0 ? s : null;
      if (slope === null) {
        // Not monotonic here (a skip-out, typically): step toward less lift if long, more if short.
        const next = clampMag(m + (p.miss > 0 ? NPC_MAX_STEP : -NPC_MAX_STEP));
        if (next === m) break;
        m = next;
        p = f(m);
        continue;
      }
    }
    let next = clampMag(m - p.miss / slope);
    next = Math.max(m - NPC_MAX_STEP, Math.min(m + NPC_MAX_STEP, next));
    if (Math.abs(next - m) < 1e-9) break;
    const q = f(next);
    const s = (q.miss - p.miss) / (next - m);
    if (Number.isFinite(s) && s < 0) slope = s;
    m = next;
    p = q;
  }
  const saturated = (m <= 1e-9 && p.miss < -NPC_SATURATED) || (m >= Math.PI - 1e-9 && p.miss > NPC_SATURATED);
  return { mag: m, slope, prediction: p, converged: !saturated };
}

export interface EntryGuidance {
  readonly phase: EntryPhase;
  /** Bank profile of the last predictor-corrector solution: its memory for the warm start, frozen at the end. */
  readonly profile: BankProfile;
  readonly slope: number | null;
  /** Side of the lift: +1 toward `side` of the lift frame, −1 the other way. */
  readonly sign: 1 | -1;
  /** Bank of the initial roll (rad): 0 (lift up) or π (lift down, when lift up would overshoot). */
  readonly initialBank: number;
  /** Commanded bank (rad, in (−π, π]). */
  readonly command: number;
  readonly reversals: number;
  /** The predictor-corrector found a solution (false = full lift up or down and a warning). */
  readonly converged: boolean;
  /** The g-limiter overrides the magnitude this cycle. */
  readonly limiting: boolean;
  /** Last predicted range error at the drogue point (km). */
  readonly miss: number | null;
  /** Ground distance to the aim point (km). */
  readonly range: number;
  /** Lateral offset of the aim point from the velocity plane (km). */
  readonly lateral: number;
  /** The flown plus predicted load exceeds the NASA‑STD‑3001 return-crew curve. */
  readonly gWarn: boolean;
}

/** Guidance before the first cycle. The magnitude is only the first guess of the predictor-corrector. */
export const INITIAL_GUIDANCE: EntryGuidance = {
  phase: 'initial',
  profile: { mag0: (100 * Math.PI) / 180, v0: 11 },
  slope: null,
  sign: 1,
  initialBank: 0,
  command: 0,
  reversals: 0,
  converged: true,
  limiting: false,
  miss: null,
  range: 0,
  lateral: 0,
  gWarn: false,
};

export interface GuidanceInput {
  /** State relative to Earth's center (km, km/s, non-rotating axes). */
  readonly rRel: Vec3;
  readonly vRel: Vec3;
  readonly t: number;
  readonly mass: number;
  /** Aim point (ground angle, rad). */
  readonly aim: number;
  /** Sensed X-axis load now (g). */
  readonly gx: number;
  /** Load flown so far, one sample per cycle (g). */
  readonly gHistory: readonly number[];
  readonly prev: EntryGuidance;
}

/** One guidance cycle: the new phase and bank command from the state at the cycle instant. */
export function guidanceCycle(input: GuidanceInput): EntryGuidance {
  const { rRel, vRel, t, mass, aim, prev } = input;
  const vAir = airRelative(rRel, vRel);
  const speed = length(vAir);
  const hdot = dot(normalize(rRel), vRel);
  const frame = liftFrame(rRel, vAir);
  const aimPoint = groundPoint(aim, t);
  const lateral = R_EARTH * dot(aimPoint, frame.side);
  const range = groundDistance(rRel, aimPoint);

  let phase = prev.phase;
  let sign = prev.sign;
  if (phase === 'initial' && hdot > ENTRY_INITIAL_ROLL_HDOT) {
    phase = 'npc';
    sign = lateral < 0 ? -1 : 1;
  }
  if (phase === 'npc' && range < ENTRY_BALLISTIC_RANGE) phase = 'ballistic';
  if (phase !== 'terminal' && speed < ENTRY_TERMINAL_SPEED) phase = 'terminal';

  let profile = prev.profile;
  let slope = prev.slope;
  let converged = prev.converged;
  let miss = prev.miss;
  let initialBank = prev.initialBank;
  let predicted: readonly number[] = [];
  if (phase === 'initial' || phase === 'npc') {
    // During the initial roll the profile is already solved (with the roll in the prediction), as a
    // warm start for the first corrected cycle and for the load prediction.
    const warm = { mag: profileMag(profile, speed), slope };
    let sol = solveBank(rRel, vRel, t, mass, aim, warm, phase === 'initial' ? initialBank : null);
    if (phase === 'initial' && initialBank === 0 && !sol.converged && sol.prediction.miss > 0) {
      // As in Apollo: if holding lift up overshoots even with full lift down afterward (a shallow
      // entry, which would skip out), the initial roll goes lift down, and stays there.
      initialBank = Math.PI;
      sol = solveBank(rRel, vRel, t, mass, aim, warm, initialBank);
    }
    profile = { mag0: sol.mag, v0: speed };
    slope = sol.slope;
    converged = sol.converged;
    miss = sol.prediction.miss;
    predicted = sol.prediction.g;
  }
  const mag = profileMag(profile, speed);

  let reversals = prev.reversals;
  if (phase !== 'initial') {
    const c = ENTRY_LATERAL_CORRIDOR;
    const corridor = c.base + c.slope * (speed / c.refSpeed) ** 2;
    if (Math.abs(lateral) > corridor && Math.sign(lateral) !== sign) {
      sign = sign === 1 ? -1 : 1;
      reversals++;
    }
  }
  const lifting = phase !== 'initial' || initialBank !== 0;
  const limiting = lifting && input.gx > ENTRY_G_LIMIT && hdot < 0;
  const command = limiting ? 0 : phase === 'initial' ? initialBank : sign * mag;
  const gWarn = exceedsCurve([...input.gHistory, ...predicted], ENTRY_GUIDANCE_CYCLE, G_CURVE_RETURN);
  return { phase, profile, slope, sign, initialBank, command, reversals, converged, limiting, miss, range, lateral, gWarn };
}

// ---------- Bank angle between commands ----------

/** The bank moves toward the command at a fixed rate from `t` (rad; unwrapped, continuous). */
export interface BankRamp {
  readonly t: number;
  readonly from: number;
  readonly to: number;
  readonly rate: number;
}

export const bankAt = (b: BankRamp, t: number): number => {
  const d = b.to - b.from;
  return b.from + Math.sign(d) * Math.min(Math.abs(d), b.rate * Math.max(0, t - b.t));
};

/** Instant the ramp reaches its command. */
export const rampEnd = (b: BankRamp): number => b.t + Math.abs(b.to - b.from) / b.rate;

/**
 * Ramp from the current bank to a command along the shorter way: a reversal from a small bank
 * goes through lift up, from a large one through lift down, as in Apollo. 15°/s in a reversal and
 * 10°/s otherwise ([A1E]).
 */
export function rampToward(current: number, command: number, t: number): BankRamp {
  const to = command + TWO_PI * Math.round((current - command) / TWO_PI);
  const now = wrapAngle(current);
  const reversal = Math.abs(now) > 1e-6 && Math.abs(command) > 1e-6 && Math.sign(now) !== Math.sign(command);
  return { t, from: current, to, rate: reversal ? BANK_REVERSAL_RATE : BANK_RATE };
}
