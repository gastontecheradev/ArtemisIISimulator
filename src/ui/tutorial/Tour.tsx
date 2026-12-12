import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SimState } from '../../sim/state';
import { useLocale, useT } from '../i18n';
import { usePhoneLayout } from '../phone';
import { setTour, useViewState } from '../store';
import { TourView, tourSteps } from './steps';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const MARGIN = 10;
/** Room the hand needs below the button (px); if there is none, it points from above. */
const HAND_ROOM = 64;

/** The element's box, or null if it is not on screen (on a phone the closed panel is hidden). */
const boxOf = (el: Element | null): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
};
const sameBox = (a: Box | null, b: Box | null): boolean =>
  a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

/**
 * Hand with the index finger extended (our own drawing) that taps the button to press.
 * The fingertip sits over the button's center; if there is no room below, it points from above.
 */
function Hand({ box }: { box: Box }): JSX.Element {
  const above = box.top + box.height + HAND_ROOM > window.innerHeight;
  return (
    <div className={above ? 'tour-hand above' : 'tour-hand'} style={{ left: box.left + box.width / 2, top: box.top + box.height / 2 }} aria-hidden="true">
      <span className="tour-hand-ring" />
      <svg className="tour-hand-svg" viewBox="0 0 48 60" width="48" height="60">
        <path
          className="tour-hand-fill"
          d="M10 36 V7 A4 4 0 0 1 18 7 V22 A4 4 0 0 1 26 23 V25 A4 4 0 0 1 34 26 V28 A3.8 3.8 0 0 1 41.6 29.5 V42 C41.6 52 36 57 28 57 H22 C16 57 13 53 10 48 L4 41 A3.6 3.6 0 0 1 9.5 36.6 Z"
        />
        <path className="tour-hand-line" d="M18 22 V31 M26 24 V32 M34 27 V33" />
      </svg>
    </div>
  );
}

/**
 * Guided tutorial: a callout next to the element explaining each step, with the element
 * highlighted. It does not block the screen: the action steps are completed using the actual
 * panel and advance on their own when the simulation registers the action. The hand points at
 * the button to press while an action step is not completed, and on an information step while
 * its `press` names one.
 */
export function Tour({ s, index }: { s: SimState; index: number }): JSX.Element | null {
  const t = useT();
  const TOUR_STEPS = tourSteps(useLocale());
  const camera3d = useViewState().camera['3d'];
  const phone = usePhoneLayout();
  const step = TOUR_STEPS[index];
  const cardRef = useRef<HTMLDivElement>(null);
  // Phone layout: the step and the hand's button the panel was last scrolled to. Once each, so
  // the panel can then be scrolled by hand.
  const scrolled = useRef<{ index: number; press: string | null } | null>(null);
  const [target, setTarget] = useState<Box | null>(null);
  const [press, setPress] = useState<Box | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const view: TourView = { camera3d };
  const done = step?.until ? step.until(s) : true;
  const pressId = step?.press && !(step.until && done) ? step.press(s, view) : null;

  // Action steps advance on their own when completed.
  useEffect(() => {
    if (step?.until && done) {
      const id = setTimeout(() => setTour(index + 1 < TOUR_STEPS.length ? index + 1 : null), 700);
      return () => clearTimeout(id);
    }
  }, [step, done, index]);

  // Places the highlight over the target element and the hand over the button to
  // press (checked often: the panel resizes and scrolls).
  useEffect(() => {
    // On a phone the panel opens over the views and scrolls (App.tsx opens it a moment after the
    // step starts): the step's section goes to the top of the panel once it is on screen, and then
    // the button the hand taps comes into sight if it is out of it.
    const scrollPanel = (section: Element | null, button: Element | null, id: string | null): void => {
      if (section && boxOf(section) && section.closest('.panel') && scrolled.current?.index !== index) {
        section.scrollIntoView({ block: 'start' });
        scrolled.current = { index, press: null };
      }
      const done = scrolled.current;
      const panel = button?.closest('.panel');
      const box = boxOf(button);
      if (!button || !panel || !box || !id || done?.index !== index || done.press === id) return;
      const view = panel.getBoundingClientRect();
      if (box.top < view.top || box.top + box.height > view.bottom) button.scrollIntoView({ block: 'nearest' });
      scrolled.current = { index, press: id };
    };
    const measure = (): void => {
      const section = step?.target ? document.querySelector(`[data-tour="${step.target}"]`) : null;
      // Re-evaluated on every measure: some steps depend on what the displays show (opening Procs).
      const id = pressId && step?.press ? step.press(s, { camera3d }) : null;
      const button = id ? document.querySelector(`[data-press="${id}"]`) : null;
      if (phone) scrollPanel(section, button, id);
      const next = boxOf(section);
      setTarget((prev) => (sameBox(prev, next) ? prev : next));
      const hand = boxOf(button);
      setPress((prev) => (sameBox(prev, hand) ? prev : hand));
    };
    measure();
    const frame = requestAnimationFrame(measure);
    const id = setInterval(measure, 250);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(id);
      window.removeEventListener('resize', measure);
    };
  }, [step, pressId, camera3d, phone, index]);

  // Places the callout next to the element, wherever there is room, without leaving the window.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clamp = (v: number, max: number): number => Math.max(MARGIN, Math.min(max - MARGIN, v));
    if (!target) {
      setPos({ left: (vw - w) / 2, top: Math.max(MARGIN, (vh - h) / 2) });
      return;
    }
    const cx = target.left + target.width / 2;
    const cy = target.top + target.height / 2;
    let left: number;
    let top: number;
    if (vw - (target.left + target.width) > w + 2 * MARGIN) {
      left = target.left + target.width + MARGIN;
      top = cy - h / 2;
    } else if (target.left > w + 2 * MARGIN) {
      left = target.left - w - MARGIN;
      top = cy - h / 2;
    } else if (vh - (target.top + target.height) > h + 2 * MARGIN) {
      left = cx - w / 2;
      top = target.top + target.height + MARGIN;
    } else if (target.top > h + 2 * MARGIN) {
      left = cx - w / 2;
      top = target.top - h - MARGIN;
    } else if (phone) {
      // On a phone it docks at an edge of the screen, on the side away from the button the hand
      // taps or, without one, from the section's top (which the panel was scrolled to): across in
      // landscape, above or below in portrait.
      const focus = press ?? { left: target.left, top: target.top, width: target.width, height: 0 };
      if (vw > vh) {
        left = focus.left + focus.width / 2 > vw / 2 ? MARGIN : vw - w - MARGIN;
        top = (vh - h) / 2;
      } else {
        left = (vw - w) / 2;
        top = focus.top + focus.height / 2 > vh / 2 ? MARGIN : vh - h - MARGIN;
      }
    } else {
      // It does not fit on any side: it goes on top, at the bottom right of the element.
      left = target.left + target.width - w - MARGIN;
      top = target.top + target.height - h - MARGIN;
    }
    setPos({ left: clamp(left, vw - w), top: clamp(top, vh - h) });
  }, [target, press, phone, index]);

  if (!step) return null;
  const last = index === TOUR_STEPS.length - 1;
  return (
    <div className="tour">
      {target && (
        <div className="tour-spot" style={{ left: target.left - 4, top: target.top - 4, width: target.width + 8, height: target.height + 8 }} />
      )}
      {press && pressId && <Hand box={press} />}
      <div className="tour-card" ref={cardRef} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
        <span className="tour-count">
          {t('tour.step', { n: index + 1, total: TOUR_STEPS.length })}
          {step.until ? t('tour.action') : ''}
        </span>
        <h3>{step.title}</h3>
        <div className="tour-body">{step.body}</div>
        {step.until && <p className={done ? 'tour-status ok' : 'tour-status'}>{done ? t('tour.done') : t('tour.waiting')}</p>}
        <div className="tour-actions">
          <button className="btn sm" disabled={index === 0} onClick={() => setTour(index - 1)}>
            {t('tour.prev')}
          </button>
          <button className={step.until ? 'btn sm' : 'btn sm primary'} onClick={() => setTour(last ? null : index + 1)}>
            {last ? t('tour.finish') : step.until ? t('tour.skip') : t('tour.next')}
          </button>
          <button className="btn sm ghost tour-exit" onClick={() => setTour(null)}>
            {t('tour.exit')}
          </button>
        </div>
      </div>
    </div>
  );
}
