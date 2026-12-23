import { useSyncExternalStore } from 'react';
import type { CameraMode, ViewDim, ViewSettings } from '../render/scene';
import { advance } from '../sim/advance';
import { pause, play, reset, setSwitch, setWarp, slowForLiftoff } from '../sim/commands';
import { MISSION_PARAMS } from '../sim/mission/params';
import { Locale } from '../sim/i18n';
import { SimState, createStore } from '../sim/state';
import { setUiLocale } from './i18n';

const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);

/**
 * URL parameters for testing and demos:
 * - `?met=<seconds>`: the mission starts fast-forwarded to that MET, flown by the
 *   automatic crew (`?met=406000` is shortly before the lunar flyby).
 * - `?auto`: leaves the automatic crew enabled.
 * - `?warp=<n>`: starts running at that simulation speed.
 * - `?tour=<n>`: opens the tutorial at step n (from 0).
 * Any of them skips the start screen. `?start` opens the start screen directly, without the
 * language and guides menus (for screenshots; the language comes from `?lang`).
 */
const skipIntro = ['met', 'auto', 'warp', 'tour'].some((k) => query.has(k));
// ?lang=es sets the language without going through the menu.
const queryLang = query.get('lang');
if (queryLang === 'es' || queryLang === 'en') setUiLocale(queryLang);

/**
 * Flies a running state up to MET `met` with the integrator, as if the frames had passed (nothing is
 * placed by hand: the log, the jettisoned parts and the propellant are the flown ones).
 */
function flyTo(s: SimState, met: number): SimState {
  let f = s;
  while (f.t < met && !f.outcome) {
    // In short segments, so the active procedure and the jettisoned parts keep advancing.
    const next = advance(f, Math.min(600, met - f.t), Infinity);
    if (next === f) break;
    f = next;
  }
  return f;
}

function initialState(): SimState {
  let s = reset(MISSION_PARAMS);
  const met = Number(query.get('met'));
  if (query.has('met') && met > s.t) {
    const f = flyTo(play(setSwitch(s, 'autoCrew', true)), met);
    if (f.outcome) return f;
    s = pause(setSwitch(f, 'autoCrew', false));
  }
  if (query.has('auto')) s = setSwitch(s, 'autoCrew', true);
  const warp = Number(query.get('warp'));
  if (warp > 0) s = play(setWarp(s, warp));
  return s;
}

/** Simulation store. The UI only modifies it by dispatching commands from sim/commands.ts. */
export const simStore = createStore(initialState());

// The simulation changes every frame; the panel redraws at ~10 Hz with a snapshot of the state.
const UI_INTERVAL_MS = 100;
let snapshot = simStore.getState();
let timer: ReturnType<typeof setTimeout> | null = null;
const uiListeners = new Set<() => void>();

function flush(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  const next = simStore.getState();
  if (next !== snapshot) {
    snapshot = next;
    uiListeners.forEach((l) => l());
  }
}

simStore.subscribe(() => {
  if (timer === null) timer = setTimeout(flush, UI_INTERVAL_MS);
});

const subscribeUi = (l: () => void): (() => void) => {
  uiListeners.add(l);
  return () => uiListeners.delete(l);
};

/** Simulation state for React components (updated at ~10 Hz). */
export const useSim = (): SimState => useSyncExternalStore(subscribeUi, () => snapshot);

/** Dispatches a command and refreshes the panel immediately (so clicks respond instantly). */
export function act(command: (s: SimState) => SimState): void {
  simStore.dispatch(command);
  flush();
}

// --- UI state that is not part of the simulation ---

function createValue<T>(initial: T): { get(): T; set(next: T): void; use(): T } {
  let value = initial;
  const listeners = new Set<() => void>();
  const subscribe = (l: () => void): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };
  return {
    get: () => value,
    set(next) {
      value = next;
      listeners.forEach((l) => l());
    },
    use: () => useSyncExternalStore(subscribe, () => value),
  };
}

const pick = <T extends string>(key: string, options: readonly T[], fallback: T): T => {
  const v = query.get(key);
  return options.includes(v as T) ? (v as T) : fallback;
};

/** 3D camera modes, in the order of the toolbar and of the keys 1–7. */
export const CAMERA_MODES: readonly CameraMode[] = ['auto', 'overview', 'ship', 'earth', 'moon', 'pad', 'splash'];

/** Settings shared by both views, plus each one's camera. */
export interface ViewState {
  readonly mapFrame: ViewSettings['mapFrame'];
  readonly camera: Readonly<Record<ViewDim, CameraMode>>;
}

// Also via URL: ?cam3d=earth (or pad, the pad camera, or splash, the splashdown camera), ?map=inertial (2D map only).
const view = createValue<ViewState>({
  mapFrame: pick('map', ['inertial', 'rotating'] as const, 'rotating'),
  camera: { '2d': 'overview', '3d': pick('cam3d', CAMERA_MODES, 'auto'), inset: 'earth' },
});

export const useViewState = view.use;
export const setViewState = (patch: Partial<ViewState>): void => view.set({ ...view.get(), ...patch });
export const setCamera = (dim: ViewDim, mode: CameraMode): void =>
  view.set({ ...view.get(), camera: { ...view.get().camera, [dim]: mode } });

// The scene compares by identity to know whether something changed: the same object is returned while nothing changes.
const settingsCache: { [K in ViewDim]?: { from: ViewState; value: ViewSettings } } = {};
export function getViewSettings(dim: ViewDim): ViewSettings {
  const v = view.get();
  const hit = settingsCache[dim];
  if (hit && hit.from === v) return hit.value;
  const value: ViewSettings = { cameraMode: v.camera[dim], frame: 'inertial', // the 3D view is always in the inertial frame
     mapFrame: v.mapFrame };
  settingsCache[dim] = { from: v, value };
  return value;
}

/**
 * Cockpit display settings (not part of the simulation, like the camera):
 * - `attRef`: reference frame of the attitude ball (the PFD's Att Ref key).
 * - `faultCursor`, `faultSort`: selected row and order of the Fault page.
 * - `countFocus`: row of Flt.Count chosen with Scroll, or null to follow the count.
 * - `entryFocus`: row of Flt.Entry chosen with Scroll, or null to follow the next step.
 * - `lampTest`: the lamp test switch is held (all LEDs and annunciators lit).
 * - `brightness`: brightness of each Display Unit (Brt/Dim keys), by index.
 */
export interface PanelUi {
  readonly attRef: 'LVLH' | 'INRTL';
  readonly faultCursor: number;
  readonly faultSort: 'time' | 'class';
  readonly countFocus: number | null;
  readonly entryFocus: number | null;
  readonly lampTest: boolean;
  readonly brightness: readonly number[];
}
const panelUi = createValue<PanelUi>({ attRef: 'LVLH', faultCursor: 0, faultSort: 'time', countFocus: null, entryFocus: null, lampTest: false, brightness: [1, 1, 1] });
export const usePanelUi = panelUi.use;
export const getPanelUi = panelUi.get;
export const setPanelUi = (patch: Partial<PanelUi>): void => panelUi.set({ ...panelUi.get(), ...patch });

/** Pre-mission screens: language, guides and start screen. null = mission in progress. */
export type IntroStep = 'lang' | 'guides' | 'start' | null;
const intro = createValue<IntroStep>(skipIntro ? null : query.has('start') ? 'start' : 'lang');
export const useIntro = intro.use;
export const setIntro = intro.set;

/** Picks the language (first menu) and moves on to the guides menu. */
export function chooseLanguage(locale: Locale): void {
  setUiLocale(locale);
  // The initial state already exists in the previous language: it is recreated with the new one.
  act(() => reset(MISSION_PARAMS));
  intro.set('guides');
}

export type GuideId = 'objective' | 'stages' | 'budget' | 'power' | 'ship' | 'docs';
/** Guide open in the viewer (from the start menu or the GUIDES button). */
const GUIDES = ['objective', 'stages', 'budget', 'power', 'ship', 'docs'] as const;
// ?guide=stages opens a guide directly (for screenshots).
const guide = createValue<GuideId | null>(query.has('guide') ? pick('guide', GUIDES, 'objective') : null);
export const useGuide = guide.use;
export const setGuide = guide.set;

// Guided tutorial: index of the current step, or null if not running.
const tour = createValue<number | null>(query.has('tour') ? Number(query.get('tour')) || 0 : null);
export const useTour = tour.use;
export const setTour = tour.set;

/** Returns to the start screen with the rocket on the pad (the language is already chosen). */
export function showIntro(): void {
  act(() => reset(MISSION_PARAMS));
  tour.set(null);
  intro.set('start');
}

/**
 * Simulation speed of the demonstration mode once the rocket clears the tower (before that, ×1, to
 * watch the liftoff). It keeps it until the user changes it: with the automatic crew the warp does not
 * drop before E4 and E5.
 */
export const DEMO_WARP = 10;

/**
 * MET at which the demonstration mode is shown: 5 s before liftoff (Gastón's choice, so the demo does
 * not wait through the terminal count). The count before it is flown, not skipped: the RS‑25 are
 * already running (they start at T‑6.36 s).
 */
export const DEMO_START = -5;

/**
 * Starts a new mission at the start of the terminal count (T‑10 min). With `tutorial` it starts
 * paused and with the guided tour; the demonstration mode (`autoCrew`) flies the count up to
 * DEMO_START and starts running there at ×1, rising on its own to DEMO_WARP once the tower is cleared.
 */
export function startMission(opts: { autoCrew: boolean; tutorial: boolean }): void {
  act(() => {
    const s = reset(MISSION_PARAMS, { autoCrew: opts.autoCrew });
    if (opts.tutorial) return s;
    if (!opts.autoCrew) return play(s);
    return slowForLiftoff(flyTo(play(s), DEMO_START), DEMO_WARP);
  });
  tour.set(opts.tutorial ? 0 : null);
  intro.set(null);
}
