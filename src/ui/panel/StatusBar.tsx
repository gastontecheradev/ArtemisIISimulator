import { selectProcedure } from '../../sim/commands';
import { formatDuration, formatMet } from '../../sim/format';
import { tr } from '../../sim/i18n';
import { COUNTDOWN, countdownStatus } from '../../sim/mission/countdown';
import { nextEntryStep } from '../../sim/mission/entryForecast';
import { displayPhaseLabel } from '../../sim/mission/phases';
import { nextEvent } from '../../sim/mission/timeline';
import { SimState } from '../../sim/state';
import { useT } from '../i18n';
import { act } from '../store';
import { procedureFor } from './faults';

/** Flight day (FD01 on launch day), as in NASA's timeline. */
const flightDay = (t: number): number => Math.max(1, Math.floor(t / 86400) + 1);

/** Next milestone of the terminal count (only on the pad), with its name in capitals for the bar. */
function nextMilestone(s: SimState): { label: string; t: number } | null {
  if (s.t >= 0 || s.outcome) return null;
  const i = countdownStatus(s.t).next;
  const m = COUNTDOWN[i];
  return m ? { label: tr(`cd.${m.id}`).toUpperCase(), t: m.met } : null;
}

/** Next step of the return (from the CM/SM separation on), with its name in capitals for the bar. */
function nextReturnStep(s: SimState): { label: string; t: number } | null {
  if (!s.vehicle.cmSeparated) return null;
  const step = nextEntryStep(s);
  return step && step.t !== null ? { label: tr(`ent.${step.id}`).toUpperCase(), t: step.t } : null;
}

/**
 * Status bar (a simulator element, not part of the real cockpit): MET, phase, COMM, simulation
 * speed, next event (during the terminal count, its next milestone: the negative MET already
 * counts down to liftoff; from the CM/SM separation, the next step of the entry and the descent)
 * and the active alarms. The Master Alarm is on the flight control plate,
 * as on Orion's center panel.
 */
export function StatusBar({ s }: { s: SimState }): JSX.Element {
  const t = useT();
  const comm = s.comms.los ? 'LOS' : s.comms.network;
  const run = s.outcome ? t('st.run.end') : s.clock.running ? t('st.run.run') : t('st.run.pause');
  const event = nextEvent(s);
  const milestone = nextMilestone(s) ?? nextReturnStep(s);
  const next = milestone ?? (event && { label: `${event.id} ${event.short}`, t: event.t });
  return (
    <header className="status" data-tour="status">
      <div className="status-row">
        <div className="st-cell">
          <span className="st-label">MET · {t('st.fd')}{String(flightDay(s.t)).padStart(2, '0')}</span>
          <span className="st-value">{formatMet(s.t)}</span>
        </div>
        <div className="st-cell">
          <span className="st-label">{t('st.phase')}</span>
          <span className="st-value">{displayPhaseLabel(s.t, s.phase, s.descent)}</span>
        </div>
        <div className="st-cell">
          <span className="st-label">COMM</span>
          <span className={`st-value comm-${comm.toLowerCase()}`}>{comm}</span>
        </div>
        <div className="st-cell">
          <span className="st-label">SIM</span>
          <span className={s.clock.running ? 'st-value' : 'st-value dim'}>
            ×{s.clock.warp} {run}
          </span>
        </div>
        {next && (
          <div className="st-cell">
            <span className="st-label">
              {t('st.next')} · {next.label}
            </span>
            <span className="st-value cmd">T−{formatDuration(Math.max(0, next.t - s.t))}</span>
          </div>
        )}
      </div>
      {s.alarms.length > 0 && (
        <div className="annunciator">
          {s.alarms.map((a) => {
            const cls = `ann ${a.level.toLowerCase()}${a.acked ? ' acked' : ''}`;
            const proc = procedureFor(a.id, s);
            // As in the real cockpit, the alarm leads to the procedure that handles it.
            return proc ? (
              <button key={a.id} className={`${cls} link`} title={t('st.openProc')} onClick={() => act((x) => selectProcedure(x, proc))}>
                {a.text} ▸
              </button>
            ) : (
              <span key={a.id} className={cls}>
                {a.text}
              </span>
            );
          })}
        </div>
      )}
    </header>
  );
}
