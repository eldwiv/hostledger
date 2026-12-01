import { useEffect, useState } from 'react';
import type { ThemePref } from '../lib/types';

const mq = () => window.matchMedia('(prefers-color-scheme: dark)');

/** Applies the theme preference to <html data-theme> and returns the effective theme. */
export function useEffectiveTheme(pref: ThemePref): 'light' | 'dark' {
  const [systemDark, setSystemDark] = useState(() => mq().matches);
  useEffect(() => {
    const m = mq();
    const on = () => setSystemDark(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    if (pref === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = pref;
  }, [pref]);
  return pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;
}
