import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ViewDim, ViewSettings, createTrajectoryView, effectiveCameraMode, insetTarget } from '../render/scene';
import { setWarp, tick, togglePlay } from '../sim/commands';
import { WARP_LEVELS } from '../sim/constants';
import { SimState } from '../sim/state';
import { useT } from './i18n';
import { MapHud } from './panel/MapHud';
import { CAMERA_MODES, act, getViewSettings, setCamera, setViewState, simStore, useSim, useViewState } from './store';

/**
 * The phone layout of styles.css: portrait phones up to 640 px wide and landscape phones up to
 * 500 px high. Keep it in step with the `@media` queries of the "Phone layout" section there.
 */
const PHONE_QUERY = '(orientation: portrait) and (max-width: 640px), (orientation: landscape) and (max-height: 500px) and (max-width: 1000px)';

/** Whether the phone layout is on, updated when it changes (rotating the phone, resizing the window). */
function usePhoneLayout(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = matchMedia(PHONE_QUERY);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => matchMedia(PHONE_QUERY).matches,
  );
}

interface GroupProps<T extends string> {
  title: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  /** Prefix of the buttons' `data-press` (`cam` → `cam-pad`): the tutorial points at them. */
  press?: string;
}

function Group<T extends string>({ title, options, value, onChange, press }: GroupProps<T>): JSX.Element {
  return (
    <div className="tb-group">
      <span className="tb-title">{title}</span>
      {options.map((o) => (
        <button key={o.id} className={o.id === value ? 'tb-btn on' : 'tb-btn'} data-press={press ? `${press}-${o.id}` : undefined} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Canvas of one view: creates the renderer and destroys it on unmount. Only the map drives the passage of time. */
/** `mapStages`: the map's framing follows the mission's stage (phone layout, see scene.ts `phoneMapStage`). */
function Canvas({ dim, className, mapStages = false }: { dim: ViewDim; className?: string; mapStages?: boolean }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // Read by the draw loop every frame: a ref, so changing it does not rebuild the view.
  const stagesRef = useRef(mapStages);
  stagesRef.current = mapStages;
  useEffect(() => {
    if (!ref.current) return;
    let cache: { from: ViewSettings; stages: boolean; value: ViewSettings } | null = null;
    const getSettings = (): ViewSettings => {
      const from = getViewSettings(dim);
      const stages = stagesRef.current;
      if (!cache || cache.from !== from || cache.stages !== stages) cache = { from, stages, value: stages ? { ...from, mapStages: true } : from };
      return cache.value;
    };
    const handle = createTrajectoryView(ref.current, dim, {
      getState: simStore.getState,
      getSettings,
      // Only one view drives the passage of time; the advance goes through sim/commands.
      onFrame: dim === '2d' ? (dt) => simStore.dispatch((s) => tick(s, dt)) : undefined,
    });
    return () => handle.dispose();
  }, [dim]);
  return <div className={className ?? 'view-canvas-host'} ref={ref} />;
}

/**
 * Phone layout only: play/pause and the time warp in a column to the left of the 3D view, in place
 * of the Earth/Moon-vicinity inset (the panel, with the full time controls, opens over the views).
 * The same commands as the panel's time controls.
 */
function WarpColumn({ s }: { s: SimState }): JSX.Element {
  const t = useT();
  return (
    <div className="warp-col">
      <span className="tb-title">{t('tc.title')}</span>
      <button
        className={s.clock.running ? 'tb-btn warp-play on' : 'tb-btn warp-play'}
        onClick={() => act(togglePlay)}
        disabled={!!s.outcome}
        title={s.clock.running ? t('tc.pauseTitle') : t('tc.playTitle')}
      >
        {s.clock.running ? t('tc.pause') : t('tc.play')}
      </button>
      {WARP_LEVELS.map((w) => (
        <button key={w} className={s.clock.warp === w ? 'tb-btn warp-btn on' : 'tb-btn warp-btn'} onClick={() => act((x) => setWarp(x, w))}>
          ×{w}
        </button>
      ))}
    </div>
  );
}

/**
 * Right-hand area, split in two: on top the 2D map, fixed like an infographic
 * (rotating or inertial frame, scale covering the whole mission and flight data), and below the
 * 3D view, which follows the spacecraft up close and at real scale, with the Earth-vicinity inset
 * (on a phone, the time controls take the inset's place).
 */
export function TrajectoryView({ onCredits, onTutorial, onGuides, onPanel }: { onCredits: () => void; onTutorial: () => void; onGuides: () => void; onPanel: () => void }): JSX.Element {
  const t = useT();
  const view = useViewState();
  const s = useSim();
  const phone = usePhoneLayout();
  return (
    <>
      <section className="pane pane-2d" data-tour="view-2d">
        <Canvas dim="2d" mapStages={phone} />
        <MapHud s={s} />
        <div className="toolbar">
          {/* Only with the phone layout (styles.css): the views fill the screen and this opens the panel.
              A key of its own, apart from the rest: the cyan of the displays' page band, two displays drawn. */}
          <button className="panel-key" onClick={onPanel} title={t('vw.panelTitle')}>
            <svg className="panel-key-icon" viewBox="0 0 26 14" aria-hidden="true">
              <rect x="0.75" y="0.75" width="11" height="12.5" rx="1.5" />
              <rect x="14.25" y="0.75" width="11" height="12.5" rx="1.5" />
              <path d="M3.5 4.5h5.5M3.5 7h5.5M3.5 9.5h3.5M17 4.5h5.5M17 7h5.5M17 9.5h3.5" />
            </svg>
            <span>{t('vw.panel')}</span>
          </button>
          {/* The rest of the toolbar: `display: contents` except on a phone, where it is the column next to the key. */}
          <div className="tb-rest">
            <span className="pane-title">{t('vw.map')}</span>
            <Group
              title={t('vw.frame')}
              options={[
                { id: 'rotating', label: t('vw.rotating') },
                { id: 'inertial', label: t('vw.inertial') },
              ]}
              value={view.mapFrame}
              onChange={(mapFrame) => setViewState({ mapFrame })}
            />
            <div className="tb-group">
              <button className="tb-btn" onClick={onGuides}>
                {t('vw.guides')}
              </button>
              <button className="tb-btn" onClick={onTutorial}>
                {t('vw.tutorial')}
              </button>
              <button className="tb-btn" onClick={onCredits}>
                {t('vw.credits')}
              </button>
            </div>
          </div>
        </div>
        <div className="legend">
          <span className="hint" title={t(view.mapFrame === 'rotating' ? 'vw.hintMap' : 'vw.hintMapInertial')}>
            {t(phone ? 'vw.hintMapZoomPhone' : 'vw.hintMapZoom')}
          </span>
        </div>
      </section>
      <section className="pane pane-3d" data-tour="view-3d">
        <Canvas dim="3d" />
        {/* The Earth-vicinity inset goes over the 3D view so it does not cover the map's Moon. On a
            phone it is not mounted (one renderer less) and the time controls take its place. */}
        {phone ? (
          <WarpColumn s={s} />
        ) : (
          <div className="map-inset" data-tour="inset">
            <Canvas dim="inset" className="view-canvas-host" />
            <span className="inset-title">{t(insetTarget(s) === 'moon' ? 'map.insetMoon' : 'map.inset')}</span>
          </div>
        )}
        <div className="toolbar">
          <span className="pane-title">{t('vw.3d')}</span>
          <Group title={t('vw.camera')} options={CAMERA_MODES.map((id) => ({ id, label: t(`cam.${id}`) }))} value={view.camera['3d']} onChange={(mode) => setCamera('3d', mode)} press="cam" />
        </div>
        <div className="legend">
          <span className="hint">{t(effectiveCameraMode(view.camera['3d'], s.t) === 'pad' ? 'vw.hintPad' : 'vw.hint3d')}</span>
        </div>
      </section>
      <div className="legend legend-colors">
        <span><i className="swatch out" /> {t('lg.out')}</span>
        <span><i className="swatch prox" /> {t('lg.prox')}</span>
        <span><i className="swatch ret" /> {t('lg.ret')}</span>
        <span><i className="swatch pred" /> {t('lg.pred')}</span>
        <span><i className="swatch plan" /> {t('lg.plan')}</span>
        <span><i className="swatch ei" /> {t('lg.ei')}</span>
      </div>
    </>
  );
}
