import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'theme'; // also read by public/theme-init.js, before the first paint
const CHANGED = 'themechange';

const deviceIsDark = () => window.matchMedia('(prefers-color-scheme: dark)');

/** The theme on screen: the chosen one, which <html data-theme> holds, or else the device's */
export function getTheme(): Theme {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === 'light' || chosen === 'dark') return chosen;
  return deviceIsDark().matches ? 'dark' : 'light';
}

/** Shows the theme and keeps it for later visits */
export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  // The browser's own bars: only the chosen theme's color applies, whatever the device is set to
  for (const bar of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    bar.media = bar.dataset.for === theme ? 'all' : 'not all';
  }
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch (err) {
    console.warn('The theme will not be remembered: this browser refused to store it', err);
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** setTheme, with the page fading from one theme to the other where the browser can do that */
export function fadeToTheme(theme: Theme) {
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (lessMotion || !('startViewTransition' in document)) return setTheme(theme);
  const fade = document.startViewTransition(() => setTheme(theme));
  // Rejects when the fade is cut short, by a quick second click for one; the theme is set all the same
  fade.ready.catch(() => undefined);
}

export function onThemeChange(listener: () => void) {
  const device = deviceIsDark();
  device.addEventListener('change', listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    device.removeEventListener('change', listener);
    window.removeEventListener(CHANGED, listener);
  };
}

export const useTheme = (): Theme => useSyncExternalStore(onThemeChange, getTheme, () => 'light');
