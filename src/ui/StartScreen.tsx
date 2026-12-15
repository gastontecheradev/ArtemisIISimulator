import { useState } from 'react';
import { FLYBY_ALTITUDE_TARGET } from '../sim/constants';
import { formatDuration, formatNumber, formatTMinus } from '../sim/format';
import { COUNT_START } from '../sim/mission/countdown';
import { MISSION_PARAMS } from '../sim/mission/params';
import { useLocale, useT } from './i18n';
import { setIntro, startMission } from './store';

/** Start screen: what it is, how to fly it and how to begin (always on the pad, at T‑10 min). */
export function StartScreen({ onCredits }: { onCredits: () => void }): JSX.Element {
  const t = useT();
  const locale = useLocale();
  const [autoCrew, setAutoCrew] = useState(false);
  const n = MISSION_PARAMS.nominal;
  // The mission starts at the start of the terminal count.
  const t0 = formatTMinus(COUNT_START, locale);
  const minutes = formatNumber(-COUNT_START / 60);
  return (
    <div className="modal intro">
      <div className="modal-card intro-card">
        <header className="card-bar">
          <span>Artemis II Simulator</span>
        </header>
        <p>{t('start.intro')}</p>
        <dl className="spec">
          <dt>{t('start.flyby')}</dt>
          <dd>{formatNumber(FLYBY_ALTITUDE_TARGET)} km</dd>
          <dt>{t('start.duration')}</dt>
          <dd>{formatDuration(n.eiMet)}</dd>
        </dl>
        <h3>{t('start.how')}</h3>
        <p>{t('start.step1', { t0, minutes })}</p>
        {/* Keyboard shortcuts: hidden on purpose (kept to bring back). */}
        <p className="dim" hidden>
          {t('start.keys')}
        </p>
        <label className="intro-check">
          <input type="checkbox" checked={autoCrew} onChange={(e) => setAutoCrew(e.target.checked)} />
          {t('start.demo')}
        </label>
        <div className="end-actions">
          <button className="btn primary" onClick={() => startMission({ autoCrew, tutorial: false })}>
            {t('start.go')}
          </button>
          <button className="btn command" onClick={() => startMission({ autoCrew: false, tutorial: true })}>
            {t('start.tutorial')}
          </button>
          <button className="btn" onClick={() => setIntro('guides')}>
            {t('start.guides')}
          </button>
          <button className="btn" onClick={onCredits}>
            {t('start.credits')}
          </button>
        </div>
      </div>
    </div>
  );
}
