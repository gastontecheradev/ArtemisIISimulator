import { burnDirection, dvMagnitude } from '../burns';
import {
  ATTITUDE_TOLERANCE,
  BURN_LEAD_TIME,
  CM_SEP_PROMPT_LEAD_TIME,
  MET_E6_PROX_OPS_END,
  MET_E6_PROX_OPS_START,
} from '../constants';
import { formatCountdown, formatMet, formatNumber } from '../format';
import { tr } from '../i18n';
import { angleBetween } from '../math/vec3';
import { timeToEntry } from '../orbit';
import { PropSystem } from '../propulsion';
import { ManeuverId, ProcedureId, SimState, ephemerisOf } from '../state';
import { ASCENT_SEQUENCE } from './ascent';
import { COUNTDOWN } from './countdown';
import { EntryStepId, entryStepTrigger, entrySteps } from './entryForecast';
import { phaseIndex } from './phases';

/** Maneuver titles in the current language (read on every access). */
export const MANEUVER_TITLE: Readonly<Record<ManeuverId, string>> = new Proxy({} as Record<ManeuverId, string>, {
  get: (_t, id: string) => tr(`man.${id as ManeuverId}`),
});

export const SYSTEM_SWITCH: Readonly<Record<PropSystem, string>> = {
  MAIN: 'MAIN ENG',
  AUX: 'AUX THR',
  ICPS: 'ICPS',
  RCS: 'RCS',
  CM: 'CM RCS',
};

export type StepKind = 'AUTO' | 'CREW';

export interface ProcStep {
  /** Stable step identifier (language-independent). */
  readonly key: string;
  readonly text: string;
  readonly kind: StepKind;
  readonly done: boolean;
}

export interface ProcedureView {
  readonly id: ProcedureId;
  /** Short code for the viewer bar, e.g. "E9 TLI". */
  readonly code: string;
  readonly title: string;
  readonly optional: boolean;
  readonly steps: readonly ProcStep[];
}

export const PROCEDURE_ORDER: readonly ProcedureId[] = ['LAUNCH', 'SEP_ICPS', 'E7', 'E8', 'E9', 'E10', 'E12', 'SEP_CM', 'ENTRY', 'MAN'];

const CODE: Readonly<Record<ProcedureId, string>> = {
  LAUNCH: 'E1 LAUNCH',
  SEP_ICPS: 'E6 ICPS SEP',
  E7: 'E7 USS',
  E8: 'E8 PRM',
  E9: 'E9 TLI',
  E10: 'E10 OTC',
  E12: 'E12 RTC',
  SEP_CM: 'E13 CM/SM SEP',
  ENTRY: 'E14 ENTRY',
  MAN: 'MANUAL',
};

/** true if the procedure is a burn (it has a maneuver with its Δv). */
export const isManeuverId = (id: ProcedureId): id is ManeuverId =>
  id !== 'LAUNCH' && id !== 'SEP_ICPS' && id !== 'SEP_CM' && id !== 'ENTRY';

/**
 * Terminal count and ascent: read-only, all automatic. Its steps are the main milestones of the
 * published count (the Flt.Count page lists all of them) and of the ascent, done by time or by
 * the vehicle state.
 */
function launchSteps(s: SimState): ProcStep[] {
  const S = ASCENT_SEQUENCE;
  const at = (t: number, key: string, text: string, done: boolean): ProcStep => ({
    key,
    text: `${formatCountdown(t, true)}  ${text}`,
    kind: 'AUTO',
    done,
  });
  const count = COUNTDOWN.filter((m) => m.proc).map((m) => at(m.met, m.id, tr(`cd.${m.id}`), s.t >= m.met));
  return [
    ...count,
    at(S.pitchStart, 'pitch', tr('cd.PITCH'), s.t >= S.pitchStart),
    at(S.srbSeparation, 'srb', tr('cd.SRB'), s.vehicle.srbSeparated),
    at(S.lasJettison, 'las', tr('cd.LASJ'), s.vehicle.lasJettisoned),
    at(S.meco, 'meco', tr('cd.MECO'), s.t >= S.meco || s.vehicle.coreSeparated),
    at(S.coreSeparation, 'core', tr('cd.CORE'), s.vehicle.coreSeparated),
  ];
}

/** Steps of the return shown in the ENTRY procedure (the Flt.Entry page lists all of them). */
const ENTRY_PROC_STEPS: readonly EntryStepId[] = ['RAISE', 'EI', 'BLACKOUT', 'AOS', 'DROGUE', 'MAINS', 'SPLASH', 'BAGS_FULL', 'RCS', 'OFF'];

/**
 * Entry, descent and splashdown: read-only, all automatic, like LAUNCH. Its steps are the main ones
 * of the return, each with its trigger, done by the vehicle state.
 */
function entryProcSteps(s: SimState): ProcStep[] {
  const steps = entrySteps(s);
  return ENTRY_PROC_STEPS.map((id) => ({
    key: id,
    text: `${entryStepTrigger(id)}  ${tr(`ent.${id}`)}`,
    kind: 'AUTO',
    done: steps.find((x) => x.id === id)?.done ?? false,
  }));
}

function maneuverSteps(s: SimState, id: ManeuverId): ProcStep[] {
  const m = s.maneuvers[id];
  const sw = SYSTEM_SWITCH[m.system];
  const armed = m.system === 'MAIN' ? s.switches.mainArm : s.switches.auxArm;
  const fired = m.status === 'committed' || m.status === 'burning' || m.status === 'done';
  // The spacecraft is aligned when its axis points in the burn direction.
  const aligned =
    dvMagnitude(m.dv) > 0 &&
    angleBetween(s.attitude.dir, burnDirection(m.dv, ephemerisOf(s))(s.t, s.ship.r, s.ship.v)) < ATTITUDE_TOLERANCE;
  const dv = `${formatNumber(m.dv[m.axis] * 1000, 1)} m/s ${tr(m.axis === 'radial' ? 'proc.radial' : 'proc.prograde')}`;
  const steps: ProcStep[] = [];
  if (m.tig !== null) {
    const open = s.t >= m.tig - BURN_LEAD_TIME || fired;
    steps.push({ key: 'window', text: tr('proc.window', { tig: formatMet(m.tig) }), kind: 'AUTO', done: open });
    steps.push({ key: 'orient', text: tr('proc.orient'), kind: 'AUTO', done: (open && aligned) || fired });
  } else if (id !== 'MAN') {
    steps.push({ key: 'calc', text: tr('proc.calc', { target: tr(id === 'E10' ? 'proc.targetFlyby' : 'proc.targetCorridor') }), kind: 'CREW', done: m.computed });
  } else {
    steps.push({ key: 'load', text: tr('proc.loadDv'), kind: 'CREW', done: m.dv[m.axis] !== 0 });
  }
  if (m.tig === null) steps.push({ key: 'orient', text: tr('proc.orient'), kind: 'AUTO', done: aligned || fired });
  steps.push({ key: 'arm', text: tr('proc.arm', { sw }), kind: 'CREW', done: armed || fired });
  steps.push({ key: 'confirm', text: tr('proc.confirm', { dv }), kind: 'CREW', done: m.confirmed || fired });
  steps.push({ key: 'execute', text: tr('proc.execute', { sw }), kind: 'CREW', done: fired });
  if (m.tig !== null) steps.push({ key: 'tig', text: tr('proc.tigAuto'), kind: 'AUTO', done: m.status === 'done' });
  return steps;
}

/** View of procedure `id` with the status of each step computed from the simulation. */
export function procedureView(s: SimState, id: ProcedureId): ProcedureView {
  if (id === 'LAUNCH') {
    return { id, code: CODE[id], title: tr('proc.launch.title'), optional: false, steps: launchSteps(s) };
  }
  if (id === 'ENTRY') {
    return { id, code: CODE[id], title: tr('proc.entry.title'), optional: false, steps: entryProcSteps(s) };
  }
  if (id === 'SEP_ICPS') {
    const sep = s.vehicle.icpsSeparated;
    return {
      id,
      code: CODE[id],
      title: tr('proc.sepIcps.title'),
      optional: false,
      steps: [
        { key: 'wait', text: tr('proc.waitIcps', { met: formatMet(MET_E6_PROX_OPS_START) }), kind: 'AUTO', done: s.t >= MET_E6_PROX_OPS_START || sep },
        { key: 'arm', text: tr('proc.armPyro'), kind: 'CREW', done: s.switches.pyroArm || sep },
        { key: 'fire', text: tr('proc.fireIcps'), kind: 'CREW', done: sep },
        { key: 'demo', text: tr('proc.proxDemo', { met: formatMet(MET_E6_PROX_OPS_END) }), kind: 'AUTO', done: sep && s.t >= MET_E6_PROX_OPS_END },
      ],
    };
  }
  if (id === 'SEP_CM') {
    const sep = s.vehicle.cmSeparated;
    const near = phaseIndex(s.phase) >= phaseIndex('TRANSITO_IDA') && timeToEntry(s) <= CM_SEP_PROMPT_LEAD_TIME;
    return {
      id,
      code: CODE[id],
      title: tr('proc.sepCm.title'),
      optional: false,
      steps: [
        { key: 'wait', text: tr('proc.waitReturn', { min: formatNumber(CM_SEP_PROMPT_LEAD_TIME / 60) }), kind: 'AUTO', done: near || sep },
        { key: 'arm', text: tr('proc.armPyro'), kind: 'CREW', done: s.switches.pyroArm || sep },
        { key: 'fire', text: tr('proc.fireCm'), kind: 'CREW', done: sep },
      ],
    };
  }
  return {
    id,
    code: CODE[id],
    title: MANEUVER_TITLE[id],
    optional: id === 'E10' || id === 'E12' || id === 'MAN',
    steps: maneuverSteps(s, id),
  };
}

/** true if the procedure no longer requires anything (to advance to the next one). */
export function procedureComplete(s: SimState, id: ProcedureId): boolean {
  switch (id) {
    case 'LAUNCH':
      return s.vehicle.coreSeparated || s.outcome !== null;
    case 'SEP_ICPS':
      return s.vehicle.icpsSeparated && s.t >= MET_E6_PROX_OPS_END;
    case 'SEP_CM':
      return s.vehicle.cmSeparated;
    case 'ENTRY':
      return s.outcome !== null;
    case 'E10':
      return phaseIndex(s.phase) >= phaseIndex('SOBREVUELO');
    case 'E12':
      return s.oneShots.includes('cm:prompt') || s.vehicle.cmSeparated;
    case 'MAN':
      return false;
    default:
      return s.maneuvers[id].status === 'done';
  }
}

export function firstIncompleteProcedure(s: SimState): ProcedureId | null {
  for (const id of PROCEDURE_ORDER) {
    if (id !== 'MAN' && !procedureComplete(s, id)) return id;
  }
  return null;
}

/** Maneuver associated with the active procedure, if it is a burn. */
export function activeManeuverId(s: SimState): ManeuverId | null {
  return isManeuverId(s.proc.activeId) ? s.proc.activeId : null;
}

/**
 * Index of the current step: the one chosen with Jump to Step or, otherwise, the first
 * pending step that was not skipped. Returns steps.length if all are complete.
 */
export function currentStepIndex(s: SimState, view: ProcedureView): number {
  if (s.proc.cursor !== null && s.proc.cursor < view.steps.length) return s.proc.cursor;
  for (let i = 0; i < view.steps.length; i++) {
    if (!view.steps[i].done && !s.proc.skipped.includes(`${view.id}:${i}`)) return i;
  }
  return view.steps.length;
}
