import { useSyncExternalStore } from 'react';

/** Both themes show the same building and the same characters. */
export interface Palette {
  dark: boolean;
  /** The plinth, and the frame around the floors. */
  base: string;
  floor: string;
  /** The joints between the plates of the floor. */
  seam: string;
  corridor: string;
  wall: string;
  wallTop: string;
  rib: string;
  glass: string;
  glassOpacity: number;
  desk: string;
  deskSide: string;
  furniture: string;
  metal: string;
  soft: string;
  screen: string;
  plant: string;
  /** Lettering on the wall, and lines that only guide the eye. */
  letters: string;
  guide: string;
  /** How much of a room's own colour is in its floor. */
  tint: number;
  gloss: { roughness: number; metalness: number };
  sky: string;
  ground: string;
  ambient: number;
  sunlight: string;
  sun: number;
  /** A cool light from the other side. */
  rim: number;
  reflections: number;
  exposure: number;
}

const DARK: Palette = {
  dark: true,
  base: '#12171c',
  floor: '#1b2229',
  seam: '#0e1317',
  corridor: '#232c35',
  wall: '#1f2830',
  wallTop: '#3f4e5b',
  rib: '#2f3b46',
  glass: '#8fdcff',
  glassOpacity: 0.075,
  desk: '#36424e',
  deskSide: '#1a2128',
  furniture: '#1d252d',
  metal: '#566573',
  soft: '#2c3741',
  screen: '#081015',
  plant: '#2f8a62',
  letters: '#8fb4c9',
  guide: '#3f86a8',
  tint: 0.07,
  gloss: { roughness: 0.38, metalness: 0.35 },
  sky: '#a9cdea',
  ground: '#141a20',
  ambient: 0.9,
  sunlight: '#eaf3ff',
  sun: 2.2,
  rim: 1.1,
  reflections: 0.45,
  exposure: 1.1,
};
const LIGHT: Palette = {
  dark: false,
  base: '#b9c3c9',
  floor: '#cdd5d9',
  seam: '#b3bdc3',
  corridor: '#dfe4e7',
  wall: '#d6dde1',
  wallTop: '#eef1f3',
  rib: '#c0cacf',
  glass: '#7fb3c4',
  glassOpacity: 0.2,
  desk: '#b58a62',
  deskSide: '#e3e8ea',
  furniture: '#7c8992',
  metal: '#98a5ae',
  soft: '#8a98a2',
  screen: '#13202a',
  plant: '#4c9b70',
  letters: '#7f919c',
  guide: '#9cc3d2',
  tint: 0.55,
  gloss: { roughness: 0.55, metalness: 0.05 },
  sky: '#ffffff',
  ground: '#c9c2ba',
  ambient: 1.05,
  sunlight: '#fff4e4',
  sun: 2.1,
  rim: 0.3,
  reflections: 0.35,
  exposure: 1,
};

const LIGHT_SYSTEM = '(prefers-color-scheme: light)';
const isLight = () => {
  const { theme } = document.documentElement.dataset;
  return theme === 'light' || (theme === 'system' && matchMedia(LIGHT_SYSTEM).matches);
};
const watch = (changed: () => void) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  const media = matchMedia(LIGHT_SYSTEM);
  media.addEventListener('change', changed);
  return () => {
    observer.disconnect();
    media.removeEventListener('change', changed);
  };
};

/** The colours that fit the theme of the app, or of the editor around it. */
export const usePalette = () => (useSyncExternalStore(watch, isLight) ? LIGHT : DARK);
