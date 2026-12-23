import { useSyncExternalStore } from 'react';

const REDUCED = '(prefers-reduced-motion: reduce)';
const watch = (changed: () => void) => {
  const media = matchMedia(REDUCED);
  media.addEventListener('change', changed);
  return () => media.removeEventListener('change', changed);
};

/** Whether the person asked their system for less motion. Follows the setting while the app is open. */
export const useStill = () => useSyncExternalStore(watch, () => matchMedia(REDUCED).matches);
