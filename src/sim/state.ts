import { airVelocity } from './atmosphere';
import { Ephemeris, createKeplerEphemeris } from './bodies';
import { DeltaV, ZERO_DV } from './burns';
import { CommsStatus, commsStatus } from './comms';
import { DescentState } from './descent';
import { EARTH_ROTATION_IN_PLANE, LAUNCH_SITE_HEIGHT, R_EARTH } from './constants';
import { tr } from './i18n';
import { ShipState } from './integrator';
import { Vec3, add, distance, vec3 } from './math/vec3';
import { COUNT_START } from './mission/countdown';
import { BankRamp, EntryGuidance, INITIAL_GUIDANCE } from './mission/entryGuidance';
import type { EntryForecast } from './mission/entryForecast';
import { MissionParams } from './mission/params';
import { Phase } from './mission/phases';
import { EventId } from './mission/timeline';
import { EntryInterface, Perilune, Prediction } from './propagate';
import { INITIAL_PROPULSION, PropSystem, PropulsionState } from './propulsion';
import { CONFIG_AT_LIFTOFF, EngineId, VehicleConfig } from './vehicle';


export type LogLevel = 'INFO' | 'EVENT' | 'CAUTION' | 'WARNING';

export interface LogEntry {
  readonly t: number;
  readonly level: LogLevel;
  readonly text: string;
  readonly eventId?: EventId;
}

/** Numbered marker left on the trail when an event occurs. */
export interface Marker {
  readonly eventId: EventId;
  readonly n: number;
  readonly t: number;
  readonly r: Vec3;
}

export type TrailNet = 'NSN' | 'DSN' | 'LOS';

export interface TrailPoint {
  readonly t: number;
  readonly r: Vec3;
  /** Altitude above Earth (km). */
  readonly alt: number;
  readonly phase: Phase;
  readonly net: TrailNet;
  /** During the proximity operations demo (E6). */
  readonly prox: boolean;
}

export type ManeuverId = 'E7' | 'E8' | 'E9' | 'E10' | 'E12' | 'MAN';
export type ProcedureId = 'LAUNCH' | 'SEP_ICPS' | ManeuverId | 'SEP_CM' | 'ENTRY';
export type ManeuverStatus = 'pending' | 'committed' | 'burning' | 'done' | 'missed';

export interface Maneuver {
  readonly id: ManeuverId;
  readonly eventId: EventId | null;
  readonly system: PropSystem;
  /** Ignition instant. null = fires when actuated. */
  readonly tig: number | null;
  /** Planned Δv (editable in advanced mode). */
  readonly dv: DeltaV;
  /** Axis adjusted by the ΔV± keys and by guidance. */
  readonly axis: keyof DeltaV;
  readonly confirmed: boolean;
  /** Guidance has already computed the Δv (corrections only). */
  readonly computed: boolean;
  readonly status: ManeuverStatus;
  /** Number of times executed (corrections are repeatable). */
  readonly executions: number;
  readonly lastExecutedAt: number | null;
}

export interface AutoBurn {
  readonly id: 'E4' | 'E5';
  readonly met: number;
  readonly dv: DeltaV;
  /** Fixed inertial attitude during the burn (see BurnParams.hold). */
  readonly hold: boolean;
  readonly status: 'pending' | 'burning' | 'done' | 'cancelled';
}

/** Burn in progress: the engine thrusts until `tEnd` (or until it is cut off or runs out of propellant). */
/** Burns in space: the ICPS's automatic ones, the crew maneuvers and the capsule's raise burn (CMR). */
export type BurnId = 'E4' | 'E5' | ManeuverId | 'CMR';

export interface ActiveBurn {
  readonly id: BurnId;
  readonly system: PropSystem;
  readonly tStart: number;
  readonly tEnd: number;
  /** Requested ideal Δv (km/s) and its split in the local frame: sets the thrust direction. */
  readonly dv: DeltaV;
  /** Mass and tank propellant at ignition (kg), to measure the delivered Δv. */
  readonly massStart: number;
  readonly propStart: number;
  /** Fixed inertial thrust direction (burns with `hold`), or null if it follows the local frame. */
  readonly fixedDir: Vec3 | null;
}

export interface Switches {
  readonly mainArm: boolean;
  readonly auxArm: boolean;
  /**
   * Pyrotechnic master arm, as the "Pyro Master Arm" of Orion's pyro panel: the
   * separation switches (ICPS SEP, CM/SM SEP) only act with it up.
   */
  readonly pyroArm: boolean;
  /** The automatic crew performs the manual steps at their nominal time. */
  readonly autoCrew: boolean;
  /** Automatic pause before each crew action. */
  readonly autoPause: boolean;
}
export type SwitchName = keyof Switches;

/**
 * Digital autopilot (DAP), with the attitude modes of Orion's PFD (Auto, LVLH, Intl):
 * - AUTO: guidance orients the spacecraft (prograde in cruise, burn attitude during maneuvers).
 * - LVLH: holds the attitude relative to the local horizon, so it turns with the orbit.
 * - INRTL: holds the current inertial attitude.
 * - MAN: the crew rotates the spacecraft with the rotational hand controller (RHC); taking
 *   the RHC out of detent selects it.
 */
export type DapMode = 'AUTO' | 'LVLH' | 'INRTL' | 'MAN';

/** Rotation axes of the hand controller. */
export type RotAxis = 'pitch' | 'yaw' | 'roll';

export interface Attitude {
  /** Body +X axis (unit, inertial frame): where the engines thrust. */
  readonly dir: Vec3;
  /**
   * Body +Y axis, the pitch axis (unit, perpendicular to `dir`). With zero roll and yaw
   * relative to LVLH it points against the orbital angular momentum (−z in the model plane).
   */
  readonly pitchAxis: Vec3;
  readonly mode: DapMode;
  /** Rotational hand controller deflection on each axis: −1, 0 or +1. */
  readonly rhc: Readonly<Record<RotAxis, number>>;
  /** LVLH mode: body X and Y axes as components in the LVLH frame, captured when it was selected. */
  readonly lvlhHold: { readonly x: Vec3; readonly y: Vec3 } | null;
}

export const RHC_CENTERED: Readonly<Record<RotAxis, number>> = { pitch: 0, yaw: 0, roll: 0 };

export interface ProcState {
  readonly activeId: ProcedureId;
  /** Step chosen with Jump to Step; null = follows the first pending step. */
  readonly cursor: number | null;
  /** Steps skipped with Skip, as "PROC:index". */
  readonly skipped: readonly string[];
  /** Advanced mode: allows editing the planned Δv. */
  readonly advanced: boolean;
}

export type AlarmLevel = 'WARNING' | 'CAUTION';
export interface Alarm {
  readonly id: string;
  readonly level: AlarmLevel;
  readonly text: string;
  readonly since: number;
  readonly acked: boolean;
}

export interface ApsisRecord {
  readonly type: 'periapsis' | 'apoapsis';
  readonly t: number;
  /** Radius from Earth's center (km). */
  readonly radius: number;
  /** Specific energy relative to Earth (km²/s²). */
  readonly energy: number;
}

export interface EntryRecord extends EntryInterface {
  /** Osculating perigee at EI (km from the center): the one it would have without atmosphere. */
  readonly rp: number;
  readonly energy: number;
}

export type OutcomeKind =
  | 'success'
  /** The capsule climbed back above entry interface: it skipped off the atmosphere. */
  | 'entry-skip'
  /** The flown load exceeded the NASA‑STD‑3001 emergency curve. */
  | 'entry-g'
  | 'entry-no-sep'
  | 'reentry-early'
  | 'crash'
  /** The capsule touched land (the mask along the ground track): Orion only lands on water. */
  | 'land'
  /** It reached the water faster than its limit (splashLimit in descent.ts), with no parachute broken. */
  | 'splash-fast'
  /** It reached the water too fast after one or more parachutes broke. */
  | 'chutes-broken'
  | 'moon-impact'
  | 'lost';

export interface Outcome {
  readonly kind: OutcomeKind;
  readonly t: number;
  readonly text: string;
}

export interface MissionRecord {
  readonly apsides: readonly ApsisRecord[];
  readonly perilune: Perilune | null;
  readonly ei: EntryRecord | null;
  readonly tliAt: number | null;
  readonly icpsSepAt: number | null;
  readonly cmSepAt: number | null;
  /** State at E3 (core stage separation): inertial velocity and flight-path angle. */
  readonly insertion: {
    readonly t: number;
    readonly altitude: number;
    /** Inertial velocity (km/s). */
    readonly speed: number;
    /** Velocity relative to the rotating Earth (km/s): the one published in the ascent tables. */
    readonly speedRel: number;
    readonly fpaDeg: number;
  } | null;
  /** Maximum dynamic pressure of the ascent (Pa) and when it occurred. */
  readonly maxQ: { readonly t: number; readonly q: number; readonly logged: boolean } | null;
  /** CM raise burn (EI − 16 min): when, the Δv the closed loop asked for and its duration. */
  readonly cmRaise: {
    readonly t: number;
    /** Ideal Δv along the local horizontal (km/s; negative = backwards). */
    readonly dv: number;
    readonly duration: number;
    /**
     * Perigee error (km) the nominal 18 s burn would leave against the one of the target EI angle:
     * what the free-return tuning nulls, so the closed loop needs ~18 s in the nominal.
     */
    readonly miss18: number;
  } | null;
  /** Drogue deploy (the mortars, ~1 s after the forward bay cover jettison). */
  readonly drogue: {
    readonly t: number;
    /** Ground distance to the aim point of the drogues and to the landing target (km). */
    readonly aimMiss: number;
    readonly targetMiss: number;
    /** Speed relative to the air (km/s). */
    readonly speed: number;
  } | null;
  /** Drogue cut and main deploy: when, speed relative to the air (km/s) and altitude (km). */
  readonly mains: { readonly t: number; readonly speed: number; readonly altitude: number } | null;
  /** Contact with the water (E15) or the ground. */
  readonly splash: {
    readonly t: number;
    /** Speed relative to the air, which is the water's (km/s). */
    readonly speed: number;
    /** Ground distance to the landing target (km). */
    readonly targetMiss: number;
    /** Mass at contact, with the mains still attached (kg). */
    readonly mass: number;
    readonly water: boolean;
  } | null;
}

/** The capsule's entry, from the CM/SM separation (E13) on. */
export interface EntryState {
  /** MET of the entry interface (null before it): the guidance cycles run at eiT + n·cycle. */
  readonly eiT: number | null;
  /** Index of the next guidance cycle. */
  readonly cycle: number;
  readonly guidance: EntryGuidance;
  /** Bank angle (rad): a ramp toward the last command. */
  readonly bank: BankRamp;
  /** Landing target and aim point of the drogue deploy (ground angles, rad), set at EI. */
  readonly target: number | null;
  readonly aim: number | null;
  /** Sensed X-axis load at each guidance cycle (g). */
  readonly gHistory: readonly number[];
  readonly gMax: number;
  readonly gMaxT: number;
  /** Heat absorbed at the stagnation point since EI (J/cm²): integrated with the state. */
  readonly heat: number;
  /** Highest stagnation heat flux at a cycle (W/cm²) and when. */
  readonly fluxMax: number;
  readonly fluxMaxT: number;
  /** Radio blackout (plasma): start and end. */
  readonly blackoutStart: number | null;
  readonly blackoutEnd: number | null;
}

export type DebrisKind = 'SRB' | 'LAS' | 'FAIRING' | 'CORE' | 'ICPS' | 'SM' | 'CUBESAT' | 'FBC' | 'DROGUE' | 'MAIN';

/** Part jettisoned from the spacecraft: follows its own trajectory (gravity and drag). */
export interface Debris {
  readonly id: string;
  readonly kind: DebrisKind;
  /** Name for the log and labels (the CubeSats have their own names). */
  readonly name?: string;
  readonly ship: ShipState;
  /** Instant up to which it has been propagated. */
  readonly t: number;
  readonly hNext: number;
  /** Inverse ballistic coefficient Cd·A/m (m²/kg). */
  readonly ballistic: number;
  /** MET of the jettison. */
  readonly since: number;
  /** Longitudinal axis it had when jettisoned (for drawing it). */
  readonly dir: Vec3;
}

export interface SimState {
  readonly params: MissionParams;
  /** Mission elapsed time (MET) in seconds. */
  readonly t: number;
  readonly ship: ShipState;
  /** Step suggested by the integrator to continue. */
  readonly hNext: number;
  readonly phase: Phase;
  readonly clock: { readonly running: boolean; readonly warp: number };
  /** Warp to restore after an automatic slowdown (null if none is in progress). */
  readonly warpRestore: number | null;
  readonly vehicle: VehicleConfig;
  readonly propulsion: PropulsionState;
  /** Rocket engines firing during the ascent. */
  readonly ascentEngines: readonly EngineId[];
  /** Pitch tangent when linear-tangent guidance starts (null before that). */
  readonly ascentTan: number | null;
  /** Burn in progress in space. */
  readonly burn: ActiveBurn | null;
  readonly attitude: Attitude;
  /** Translational hand controller (THC) along the spacecraft axis: −1, 0 or +1. */
  readonly thc: number;
  readonly switches: Switches;
  readonly maneuvers: Readonly<Record<ManeuverId, Maneuver>>;
  readonly autoBurns: Readonly<Record<'E4' | 'E5', AutoBurn>>;
  readonly proc: ProcState;
  /** Keys of one-shot triggers already consumed. */
  readonly oneShots: readonly string[];
  readonly comms: CommsStatus;
  readonly prediction: Prediction | null;
  readonly predictionDirty: boolean;
  readonly alarms: readonly Alarm[];
  readonly log: readonly LogEntry[];
  readonly markers: readonly Marker[];
  /** Flown trail. Points are only appended (buffer shared between states). */
  readonly trail: TrailPoint[];
  readonly trailNextT: number;
  readonly debris: readonly Debris[];
  readonly record: MissionRecord;
  /** The capsule's entry (null before E13). */
  readonly entry: EntryState | null;
  /** The descent under parachutes and afloat (null before the forward bay cover mortars). */
  readonly descent: DescentState | null;
  /** Forecast of the return for the panel, the map and the alarms (derived; null before E13 and afloat). */
  readonly entryForecast: EntryForecast | null;
  readonly outcome: Outcome | null;
  /** Without prediction, alarms or jettisoned parts: for scripts and tests. */
  readonly headless: boolean;
  /** The clock stops at entry interface (the tuning flights, which do not need the entry). */
  readonly stopAtEi: boolean;
}

const ephCache = new Map<number, Ephemeris>();
/** Mission ephemeris (depends only on the lunar phase in the parameters). */
export function ephemerisOf(state: { readonly params: MissionParams }): Ephemeris {
  const deg = state.params.moonAngle0Deg;
  let eph = ephCache.get(deg);
  if (!eph) {
    if (ephCache.size > 64) ephCache.clear();
    eph = createKeplerEphemeris((deg * Math.PI) / 180);
    ephCache.set(deg, eph);
  }
  return eph;
}

export const altitudeOf = (state: SimState): number =>
  distance(state.ship.r, ephemerisOf(state).earth(state.t).r) - R_EARTH;

function maneuver(
  id: ManeuverId,
  eventId: EventId | null,
  system: PropSystem,
  tig: number | null,
  dv: DeltaV,
  axis: keyof DeltaV,
): Maneuver {
  return { id, eventId, system, tig, dv, axis, confirmed: false, computed: false, status: 'pending', executions: 0, lastExecutedAt: null };
}

export interface InitOptions {
  headless?: boolean;
  autoCrew?: boolean;
  stopAtEi?: boolean;
}

/** Entry state at the CM/SM separation: bank at 0° (full lift up) and nothing flown yet. */
export function initialEntry(t: number): EntryState {
  return {
    eiT: null,
    cycle: 0,
    guidance: INITIAL_GUIDANCE,
    bank: { t, from: 0, to: 0, rate: 1 },
    target: null,
    aim: null,
    gHistory: [],
    gMax: 0,
    gMaxT: t,
    heat: 0,
    fluxMax: 0,
    fluxMaxT: t,
    blackoutStart: null,
    blackoutEnd: null,
  };
}

/** Initial MET: T‑10 min, when the ground launch sequencer starts the terminal count. */
export const INITIAL_MET = COUNT_START;

/**
 * Position and velocity of the rocket on the pad at instant `t`: on Earth's +y axis
 * at MET 0, rotating east with Earth's rotation. The point is where the boosters' aft
 * skirts rest, on the support posts of the Mobile Launcher deck (LAUNCH_SITE_HEIGHT).
 */
export function padState(t: number, eph: Ephemeris): ShipState {
  const earth = eph.earth(t);
  const a = EARTH_ROTATION_IN_PLANE * t;
  const radius = R_EARTH + LAUNCH_SITE_HEIGHT;
  const r = add(earth.r, vec3(-radius * Math.sin(a), radius * Math.cos(a), 0));
  return { r, v: airVelocity(r, earth) };
}

/**
 * Initial state: the full rocket on the pad at T‑10 min, with the terminal count starting.
 * The RS‑25s start at T‑6.36 s and the boosters ignite at T‑0 (see the countdown breakpoints
 * in advance.ts).
 */
export function createInitialState(params: MissionParams, opts: InitOptions = {}): SimState {
  const eph = ephemerisOf({ params });
  const ship = padState(INITIAL_MET, eph);
  const b = params.burns;
  return {
    params,
    t: INITIAL_MET,
    ship,
    hNext: 0.05,
    phase: 'ASCENSO',
    clock: { running: false, warp: 1 },
    warpRestore: null,
    vehicle: CONFIG_AT_LIFTOFF,
    propulsion: INITIAL_PROPULSION,
    ascentEngines: [],
    ascentTan: null,
    burn: null,
    // On the pad the rocket points up (pitch 90° in LVLH), with no roll or yaw.
    attitude: { dir: vec3(0, 1, 0), pitchAxis: vec3(0, 0, -1), mode: 'AUTO', rhc: RHC_CENTERED, lvlhHold: null },
    thc: 0,
    switches: {
      mainArm: false,
      auxArm: false,
      pyroArm: false,
      autoCrew: opts.autoCrew ?? false,
      autoPause: true,
    },
    maneuvers: {
      E7: maneuver('E7', 'E7', b.E7.system, b.E7.met, b.E7.dv, 'prograde'),
      E8: maneuver('E8', 'E8', b.E8.system, b.E8.met, b.E8.dv, 'prograde'),
      E9: maneuver('E9', 'E9', b.E9.system, b.E9.met, b.E9.dv, 'prograde'),
      E10: maneuver('E10', 'E10', 'AUX', null, ZERO_DV, 'radial'),
      E12: maneuver('E12', 'E12', 'AUX', null, ZERO_DV, 'radial'),
      MAN: maneuver('MAN', null, 'MAIN', null, ZERO_DV, 'prograde'),
    },
    autoBurns: {
      E4: { id: 'E4', met: b.E4.met, dv: b.E4.dv, hold: b.E4.hold ?? false, status: 'pending' },
      E5: { id: 'E5', met: b.E5.met, dv: b.E5.dv, hold: b.E5.hold ?? false, status: 'pending' },
    },
    proc: { activeId: 'LAUNCH', cursor: null, skipped: [], advanced: false },
    oneShots: [],
    comms: commsStatus(ship.r, INITIAL_MET, eph),
    prediction: null,
    predictionDirty: false,
    alarms: [],
    log: [{ t: INITIAL_MET, level: 'EVENT', text: tr('log.pad'), eventId: 'E1' }],
    markers: [],
    trail: [{ t: INITIAL_MET, r: ship.r, alt: LAUNCH_SITE_HEIGHT, phase: 'ASCENSO', net: 'NSN', prox: false }],
    trailNextT: 0,
    debris: [],
    record: {
      apsides: [],
      perilune: null,
      ei: null,
      tliAt: null,
      icpsSepAt: null,
      cmSepAt: null,
      insertion: null,
      maxQ: null,
      cmRaise: null,
      drogue: null,
      mains: null,
      splash: null,
    },
    entry: null,
    descent: null,
    entryForecast: null,
    outcome: null,
    headless: opts.headless ?? false,
    stopAtEi: opts.stopAtEi ?? false,
  };
}

// --- Store ---

export type Listener = () => void;

export interface Store {
  getState(): SimState;
  /** Applies a pure state → state function and notifies. */
  dispatch(fn: (s: SimState) => SimState): void;
  subscribe(listener: Listener): () => void;
}

export function createStore(initial: SimState): Store {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    getState: () => state,
    dispatch(fn) {
      const next = fn(state);
      if (next !== state) {
        state = next;
        listeners.forEach((l) => l());
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
