import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { ACCENT_THEMES, useTheme } from '../context/ThemeContext';
import type { ThemeMode } from '../utils/userPreferences';

const THEME_OPTIONS: {
  id: ThemeMode;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'light',
    label: 'Light',
    shortLabel: 'Light',
    icon: <Sun className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    id: 'dark',
    label: 'Dark',
    shortLabel: 'Dark',
    icon: <Moon className="w-3.5 h-3.5 shrink-0" />,
  },
  {
    id: 'system',
    label: 'System',
    shortLabel: 'Auto',
    icon: <Monitor className="w-3.5 h-3.5 shrink-0" />,
  },
];

export function HeaderThemeToggle() {
  const { themeMode, resolvedTheme, setThemeMode, cycleThemeMode } = useTheme();

  const currentMeta =
    THEME_OPTIONS.find((opt) => opt.id === themeMode) || THEME_OPTIONS[2];

  return (
    <>
      {/* Mobile single-tap cycle button (>=40px hitbox) */}
      <button
        type="button"
        onClick={cycleThemeMode}
        title={`Theme: ${currentMeta.label} (${resolvedTheme}) — tap to switch`}
        aria-label={`Switch theme (current: ${currentMeta.label})`}
        className="sm:hidden inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer shrink-0"
      >
        {themeMode === 'light' ? (
          <Sun className="w-4 h-4 text-amber-500" />
        ) : themeMode === 'dark' ? (
          <Moon className="w-4 h-4 text-sky-400" />
        ) : (
          <Monitor className="w-4 h-4 text-teal-600 dark:text-teal-400" />
        )}
      </button>

      {/* Desktop compact segmented theme switch */}
      <div
        role="group"
        aria-label="Theme mode"
        className="hidden sm:inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0"
      >
        {THEME_OPTIONS.map((opt) => {
          const active = themeMode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setThemeMode(opt.id)}
              title={`${opt.label} theme`}
              aria-pressed={active}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {opt.icon}
              <span className="hidden xl:inline">{opt.shortLabel}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export function CompactThemePanel({ showAccent = true }: { showAccent?: boolean }) {
  const {
    themeMode,
    resolvedTheme,
    accentTheme,
    compactDensity,
    setThemeMode,
    setAccentTheme,
    setCompactDensity,
  } = useTheme();

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
          <span>Appearance</span>
          <span className="capitalize">
            {themeMode === 'system' ? `Auto (${resolvedTheme})` : themeMode}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
          {THEME_OPTIONS.map((opt) => {
            const active = themeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setThemeMode(opt.id)}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {showAccent && (
        <div>
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
            Accent Palette
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {ACCENT_THEMES.map((accent) => {
              const active = accentTheme === accent.id;
              return (
                <button
                  key={accent.id}
                  type="button"
                  onClick={() => setAccentTheme(accent.id)}
                  title={accent.label}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: accent.swatch }}
                  />
                  <span className="truncate">{accent.label.split(' ')[1] || accent.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <div>
          <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
            Compact Tables &amp; Cards
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Tighter spacing for dense monitoring
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={compactDensity}
          onClick={() => setCompactDensity(!compactDensity)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
            compactDensity ? 'bg-teal-700' : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
              compactDensity ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>
    </div>
  );
}
