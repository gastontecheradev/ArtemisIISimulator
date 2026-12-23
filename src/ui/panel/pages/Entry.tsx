import { useEffect, useRef } from 'react';
import { LANDING_ACCURACY } from '../../../sim/constants';
import { formatDuration, formatMet, formatNumber } from '../../../sim/format';
import { tr } from '../../../sim/i18n';
import { entryStepTrigger, entrySteps } from '../../../sim/mission/entryForecast';
import { SimState } from '../../../sim/state';
import { UiKey, useT } from '../../i18n';
import { getPanelUi, setPanelUi, usePanelUi } from '../../store';
import { GUIDANCE_KEY, bankText, entryReadings } from './entryData';
import type { SoftAction } from './index';

/** Rows the Scroll key moves the list. */
const SCROLL_STEP = 5;

/** Row the list keeps in view: the one chosen with Scroll or, by default, the next step. */
function focusRow(s: SimState, chosen: number | null): number {
  const steps = entrySteps(s);
  const next = steps.findIndex((x) => !x.done);
  return chosen ?? (next < 0 ? steps.length - 1 : next);
}

/** Flt.Entry side keys: Scroll pages through the steps; past the end it follows the next step again. */
export function entryActions(s: SimState): SoftAction[] {
  const chosen = getPanelUi().entryFocus;
  const focus = focusRow(s, chosen);
  const count = entrySteps(s).length;
  return [
    {
      side: 'L',
      slot: 0,
      label: 'Scroll',
      lit: chosen !== null,
      run: () => {
        const next = focus + SCROLL_STEP;
        setPanelUi({ entryFocus: next >= count ? null : next });
      },
    },
  ];
}

function Cell({ label, value, unit, cls = 'val' }: { label: string; value: string; unit?: string; cls?: string }): JSX.Element {
  return (
    <div className="cnt-g-row">
      <span className="lbl">{label}</span>
      <span>
        <span className={cls}>{value}</span>
        {unit && <span className="unit"> {unit}</span>}
      </span>
    </div>
  );
}

/**
 * Flt.Entry: the return from the CM/SM separation to the final shutdown. The guidance state and
 * the bank (actual, and commanded in magenta); the flight data (altitude, air-relative speed, Mach,
 * vertical speed, flight-path angle, load now and highest), the target (range, lateral offset, the
 * predicted splashdown miss and speed) and the heat (stagnation flux and heat absorbed) with the
 * link; and the list of steps of the return with their trigger, done in green with their MET and
 * the next one in magenta, as Flt.Count.
 */
export function Entry({ s }: { s: SimState }): JSX.Element {
  const t = useT();
  const ui = usePanelUi();
  const r = entryReadings(s);
  const f = s.entryForecast;
  const steps = entrySteps(s);
  const nextIndex = s.outcome ? -1 : steps.findIndex((x) => !x.done);
  const next = nextIndex >= 0 ? steps[nextIndex] : null;
  const focus = focusRow(s, ui.entryFocus);
  const listRef = useRef<HTMLOListElement>(null);

  // Keeps the focus row in view by scrolling the list only (never the panel around it).
  useEffect(() => {
    const list = listRef.current;
    const row = list?.children[focus] as HTMLElement | undefined;
    if (!list || !row) return;
    const top = row.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }, [focus]);

  const miss = f?.targetMiss ?? null;
  const missCls = f?.skip || f?.water === false ? 'alarm' : miss !== null && miss > LANDING_ACCURACY ? 'warn' : 'val';
  const link = r.blackout ? ['fe.v.blackout', 'warn'] : s.comms.los ? ['fe.v.los', 'warn'] : ['fe.v.link', 'on-green'];
  return (
    <div className="page entry">
      <div className="cnt-head">
        <span className="ent-bank">
          <span className="lbl">{t('fe.bank')} </span>
          <span className="ent-bank-now">{bankText(r.bank)}°</span>
          {r.bankCmd !== null && <span className="cmd"> {bankText(r.bankCmd)}°</span>}
        </span>
        <span className="cnt-mode on-green">{t(GUIDANCE_KEY[r.guidance])}</span>
        {next && (
          <span className="cnt-next">
            <span className="lbl">{t('cnt.next')} </span>
            <span className="val">{next.t !== null ? formatDuration(Math.max(0, Math.ceil(next.t - s.t))) : '---'} </span>
            <span className="cmd">{tr(`ent.${next.id}`)}</span>
          </span>
        )}
      </div>
      <div className="cnt-ground ent-data">
        <Cell label={t('fe.alt')} value={formatNumber(r.altitude, r.altitude < 10 ? 2 : 1)} unit="km" />
        <Cell label={t('fe.vAir')} value={formatNumber(r.vAir * 1000, 0)} unit="m/s" />
        <Cell label="Mach" value={formatNumber(r.mach, 1)} />
        <Cell label="Ḣ" value={formatNumber(r.hdot, 0)} unit="m/s" />
        <Cell label="γ" value={formatNumber(r.fpa, 2)} unit="°" />
        <Cell label="G" value={`${formatNumber(r.g, 2)} / ${formatNumber(r.gMax, 1)}`} cls={r.g > 4 ? 'warn' : 'val'} />
        <Cell label={t('fe.range')} value={formatNumber(r.range ?? NaN, 1)} unit="km" />
        <Cell label={t('fe.lateral')} value={formatNumber(r.lateral ?? NaN, 1)} unit="km" />
        <Cell label={t('fe.predMiss')} value={f?.skip ? t('fe.v.skip') : formatNumber(miss ?? NaN, 1)} unit={f?.skip ? undefined : 'km'} cls={missCls} />
        <Cell label={t('fe.predV')} value={formatNumber((f?.splashSpeed ?? NaN) * 1000, 1)} unit="m/s" />
        <Cell label={t('fe.flux')} value={`${formatNumber(r.flux, 0)} / ${formatNumber(r.fluxMax, 0)}`} unit="W/cm²" cls={r.flux > 1 ? 'warn' : 'val'} />
        <Cell label={t('fe.comm')} value={t(link[0] as UiKey)} cls={link[1]} />
      </div>
      <ol className="cnt-list" ref={listRef}>
        {steps.map((x, i) => (
          <li key={x.id} className={`cnt-row ent-row${x.done ? ' done' : ''}${i === nextIndex ? ' next' : ''}`}>
            <span className="tick">{x.done ? '✓' : ''}</span>
            <span className="cnt-t">{entryStepTrigger(x.id)}</span>
            <span className="cnt-name">{tr(`ent.${x.id}`)}</span>
            <span className="cnt-t">{x.t === null ? '---' : x.done ? formatMet(x.t).slice(4) : `−${formatDuration(Math.max(0, x.t - s.t))}`}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
