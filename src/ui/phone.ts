import { useSyncExternalStore } from 'react';

/**
 * The phone layout of styles.css: portrait phones up to 640 px wide and landscape phones up to
 * 500 px high. Keep it in step with the `@media` queries of the "Phone layout" section there.
 */
export const PHONE_QUERY = '(orientation: portrait) and (max-width: 640px), (orientation: landscape) and (max-height: 500px) and (max-width: 1000px)';

/** Whether the phone layout is on, updated when it changes (rotating the phone, resizing the window). */
export function usePhoneLayout(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = matchMedia(PHONE_QUERY);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => matchMedia(PHONE_QUERY).matches,
  );
}
