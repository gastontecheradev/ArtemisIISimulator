import { formatMet, formatNumber } from '../sim/format';
import { SimState } from '../sim/state';
import { useT } from './i18n';
import { showIntro } from './store';

/**
 * End-of-mission banner, styled like one of the panel's Display Units (after Orion's cockpit): metallic
 * bezel, black screen, title bar and an annunciator lit green if
 * it ended successfully (E15) or red for any of the other endings decided by the
 * physics. It sits over the views without darkening them, so the trajectory stays visible.
 * After an entry it lists the figures of the return: distance to the target, peak load, and the
 * splashdown speed and MET.
 */
export function EndScreen({ s, onCredits }: { s: SimState; onCredits: () => void }): JSX.Element | null {
  const t = useT();
  const o = s.outcome;
  if (!o) return null;
  const ok = o.kind === 'success';
  const e = s.record.ei ? s.entry : null;
  const splash = s.record.splash;
  const miss = splash?.targetMiss ?? s.record.drogue?.targetMiss ?? null;
  const stats: [string, string][] = e
    ? [
        ...(miss !== null && Number.isFinite(miss) ? [[t('end.stat.miss'), `${formatNumber(miss, 1)} km`] as [string, string]] : []),
        [t('end.stat.g'), `${formatNumber(e.gMax, 1)} g`],
        ...(splash
          ? [
              [t('end.stat.speed'), `${formatNumber(splash.speed * 1000, 1)} m/s`] as [string, string],
              [t('end.stat.met'), formatMet(splash.t)] as [string, string],
            ]
          : []),
      ]
    : [];
  return (
    <div className="end-banner-wrap">
      <div className={ok ? 'end-banner ok' : 'end-banner fail'} role="status">
        <div className="end-banner-screen">
          <div className="end-banner-title">
            <span>{t('end.page')}</span>
            <span className="end-banner-met">M {formatMet(o.t)}</span>
          </div>
          <div className="end-banner-body">
            <div className="end-annunciator">{ok ? t('end.success') : t('end.failure')}</div>
            <span className="end-banner-kind">{t(`end.t.${o.kind}`)}</span>
            <p>{o.text}</p>
            {stats.length > 0 && (
              <dl className="spec end-stats">
                {stats.map(([k, v]) => (
                  <div key={k} className="end-stat">
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {ok && <p className="end-banner-note">{t('end.note')}</p>}
            <div className="end-actions">
              <button className="btn primary" onClick={showIntro}>
                {t('end.restart')}
              </button>
              <button className="btn" onClick={onCredits}>
                {t('vw.credits')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
