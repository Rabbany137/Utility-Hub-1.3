import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  loadUserPreferences,
  updateUserPreferences,
  type AccentTheme,
  type ThemeMode,
} from '../utils/userPreferences';

export type ResolvedTheme = 'light' | 'dark';

export const GLOBAL_THEME_STORAGE_KEY = 'utility_hub_theme_v1';

export const ACCENT_THEMES: {
  id: AccentTheme;
  label: string;
  swatch: string;
  description: string;
}[] = [
  {
    id: 'teal',
    label: 'Industrial Teal',
    swatch: '#0F766E',
    description: 'High-contrast operations teal',
  },
  {
    id: 'blue',
    label: 'Ocean Blue',
    swatch: '#1D4ED8',
    description: 'Crisp utility grid cobalt',
  },
  {
    id: 'emerald',
    label: 'Grid Emerald',
    swatch: '#047857',
    description: 'Clean sustainability green',
  },
  {
    id: 'indigo',
    label: 'Slate Indigo',
    swatch: '#4338CA',
    description: 'Deep analytical indigo',
  },
];

interface StoredGlobalTheme {
  themeMode?: ThemeMode;
  accentTheme?: AccentTheme;
  compactDensity?: boolean;
}

function readGlobalTheme(): StoredGlobalTheme {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(GLOBAL_THEME_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredGlobalTheme;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeGlobalTheme(data: StoredGlobalTheme) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GLOBAL_THEME_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

interface ThemeContextValue {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  accentTheme: AccentTheme;
  compactDensity: boolean;
  setThemeMode: (mode: ThemeMode) => void;
  cycleThemeMode: () => void;
  setAccentTheme: (accent: AccentTheme) => void;
  setCompactDensity: (compact: boolean) => void;
  bindUserUid: (uid: string | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [boundUid, setBoundUid] = useState<string | null>(null);

  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    const global = readGlobalTheme();
    return global.themeMode || 'light';
  });

  const [accentTheme, setAccentThemeState] = useState<AccentTheme>(() => {
    const global = readGlobalTheme();
    return global.accentTheme || 'teal';
  });

  const [compactDensity, setCompactDensityState] = useState<boolean>(() => {
    const global = readGlobalTheme();
    return Boolean(global.compactDensity);
  });

  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemPrefersDark());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const resolvedTheme: ResolvedTheme =
    themeMode === 'dark' ? 'dark' : themeMode === 'light' ? 'light' : systemDark ? 'dark' : 'light';

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (resolvedTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.colorScheme = resolvedTheme;
    root.setAttribute('data-accent', accentTheme);
    root.setAttribute('data-density', compactDensity ? 'compact' : 'comfortable');

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolvedTheme === 'dark' ? '#0c1424' : '#f8fafc');
    }
  }, [resolvedTheme, accentTheme, compactDensity]);

  const bindUserUid = useCallback((uid: string | null) => {
    setBoundUid(uid);
    if (!uid) return;
    const userPrefs = loadUserPreferences(uid);
    if (userPrefs.themeMode) {
      setThemeModeState(userPrefs.themeMode);
    }
    if (userPrefs.accentTheme) {
      setAccentThemeState(userPrefs.accentTheme);
    }
    if (typeof userPrefs.compactDensity === 'boolean') {
      setCompactDensityState(userPrefs.compactDensity);
    }
  }, []);

  const setThemeMode = useCallback(
    (mode: ThemeMode) => {
      setThemeModeState(mode);
      writeGlobalTheme({ themeMode: mode, accentTheme, compactDensity });
      if (boundUid) {
        updateUserPreferences(boundUid, { themeMode: mode });
      }
    },
    [accentTheme, compactDensity, boundUid]
  );

  const cycleThemeMode = useCallback(() => {
    const order: ThemeMode[] = ['light', 'dark', 'system'];
    const next = order[(order.indexOf(themeMode) + 1) % order.length];
    setThemeMode(next);
  }, [themeMode, setThemeMode]);

  const setAccentTheme = useCallback(
    (accent: AccentTheme) => {
      setAccentThemeState(accent);
      writeGlobalTheme({ themeMode, accentTheme: accent, compactDensity });
      if (boundUid) {
        updateUserPreferences(boundUid, { accentTheme: accent });
      }
    },
    [themeMode, compactDensity, boundUid]
  );

  const setCompactDensity = useCallback(
    (compact: boolean) => {
      setCompactDensityState(compact);
      writeGlobalTheme({ themeMode, accentTheme, compactDensity: compact });
      if (boundUid) {
        updateUserPreferences(boundUid, { compactDensity: compact });
      }
    },
    [themeMode, accentTheme, boundUid]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeMode,
      resolvedTheme,
      isDark: resolvedTheme === 'dark',
      accentTheme,
      compactDensity,
      setThemeMode,
      cycleThemeMode,
      setAccentTheme,
      setCompactDensity,
      bindUserUid,
    }),
    [
      themeMode,
      resolvedTheme,
      accentTheme,
      compactDensity,
      setThemeMode,
      cycleThemeMode,
      setAccentTheme,
      setCompactDensity,
      bindUserUid,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
