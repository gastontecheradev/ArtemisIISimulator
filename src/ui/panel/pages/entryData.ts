import { powerInputOf } from '../../../sim/advance';
import { airVelocity, machNumber } from '../../../sim/atmosphere';
import { R_EARTH } from '../../../sim/constants';
import { formatNumber } from '../../../sim/format';
import { cmHeatFlux } from '../../../sim/entry';
import { rangeToTarget } from '../../../sim/mission/entryForecast';
import { EntryPhase, bankAt, wrapAngle } from '../../../sim/mission/entryGuidance';
import { dot, length, normalize, sub } from '../../../sim/math/vec3';
import { forces } from '../../../sim/power';
import { SimState, ephemerisOf } from '../../../sim/state';
import type { UiKey } from '../../i18n';

const DEG = 180 / Math.PI;

/** Where the entry guidance is: coasting to EI, one of its phases, or stopped under the parachutes. */
export type GuidanceState = 'coast' | EntryPhase | 'chutes' | 'afloat';

/** Text of each guidance state (Flt.Entry and the PFD). */
export const GUIDANCE_KEY: Readonly<Record<GuidanceState, UiKey>> = {
  coast: 'fe.g.coast',
  initial: 'fe.g.initial',
  npc: 'fe.g.npc',
  ballistic: 'fe.g.ballistic',
  terminal: 'fe.g.terminal',
  chutes: 'fe.g.chutes',
  afloat: 'fe.g.afloat',
};

/**
 * A bank in degrees as the panel writes it: L or R of lift up, by the sign of the lift frame's side
 * (positive = R: the frame's side, v × up, is to the right of the velocity seen from above).
 */
export const bankText = (deg: number | null): string =>
  deg === null ? '---' : `${deg < -0.5 ? 'L' : deg > 0.5 ? 'R' : ''}${formatNumber(Math.abs(deg), 0)}`;

export interface EntryReadings {
  /** Altitude (km), air-relative speed (km/s) and Mach. */
  readonly altitude: number;
  readonly vAir: number;
  readonly mach: number;
  /** Vertical speed (m/s) and inertial flight-path angle (deg) relative to Earth's center. */
  readonly hdot: number;
  readonly fpa: number;
  /** Sensed load along the capsule's axis now and the highest flown (g). */
  readonly g: number;
  readonly gMax: number;
  /** Actual and commanded bank (deg, ±180; null when the guidance does not command one). */
  readonly bank: number | null;
  readonly bankCmd: number | null;
  readonly guidance: GuidanceState;
  /** Ground distance to the landing target and lateral offset of the aim point (km). */
  readonly range: number | null;
  readonly lateral: number | null;
  /** Stagnation heat flux now and its peak (W/cm²), heat absorbed (kJ/cm²). */
  readonly flux: number;
  readonly fluxMax: number;
  readonly heat: number;
  /** The plasma blackout is on now. */
  readonly blackout: boolean;
}

/** Readings of the return for Flt.Entry and the PFD (from E13 on). */
export function entryReadings(s: SimState): EntryReadings {
  const earth = ephemerisOf(s).earth(s.t);
  const rRel = sub(s.ship.r, earth.r);
  const vRel = sub(s.ship.v, earth.v);
  const altitude = length(rRel) - R_EARTH;
  const vAir = length(sub(s.ship.v, airVelocity(s.ship.r, earth)));
  const hdot = dot(normalize(rRel), vRel);
  const speed = length(vRel);
  const input = powerInputOf(s);
  const f = input ? forces(input, s.t, s.ship.r, s.ship.v, s.propulsion.prop) : null;
  const e = s.entry;
  const ds = s.descent;
  const guidance: GuidanceState = ds?.fixed ? 'afloat' : ds ? 'chutes' : !e || e.eiT === null ? 'coast' : e.guidance.phase;
  const steering = guidance !== 'chutes' && guidance !== 'afloat';
  return {
    altitude,
    vAir,
    mach: altitude < 150 ? machNumber(Math.max(0, altitude), vAir) : NaN,
    hdot: ds?.fixed ? 0 : hdot * 1000,
    fpa: ds?.fixed || speed < 1e-6 ? 0 : Math.asin(Math.max(-1, Math.min(1, hdot / speed))) * DEG,
    g: f?.gx ?? 0,
    gMax: e?.gMax ?? 0,
    bank: e && steering ? wrapAngle(bankAt(e.bank, s.t)) * DEG : null,
    bankCmd: e && e.eiT !== null && steering ? wrapAngle(e.guidance.command) * DEG : null,
    guidance,
    range: rangeToTarget(s),
    lateral: e && e.eiT !== null && steering ? e.guidance.lateral : null,
    flux: altitude < 150 && !ds ? cmHeatFlux(Math.max(0, altitude), vAir) : 0,
    fluxMax: e?.fluxMax ?? 0,
    heat: (e?.heat ?? 0) / 1000,
    blackout: s.comms.los && s.comms.cause === 'PLASMA',
  };
}
