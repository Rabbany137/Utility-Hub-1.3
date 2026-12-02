import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Building2,
  CornerDownLeft,
  Monitor,
  Moon,
  Palette,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { ACCENT_THEMES, useTheme } from '../context/ThemeContext';
import type { ActivePage } from '../types';
import { updateUserPreferences } from '../utils/userPreferences';

interface NavEntry {
  id: ActivePage;
  label: string;
  icon: React.ReactNode;
}

interface QuickCommandModalProps {
  open: boolean;
  onClose: () => void;
  navItems: NavEntry[];
  companies: string[];
  uid?: string | null;
  onSelectPage: (page: ActivePage) => void;
}

interface CommandItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  action: () => void;
}

export function QuickCommandModal({
  open,
  onClose,
  navItems,
  companies,
  uid,
  onSelectPage,
}: QuickCommandModalProps) {
  const { themeMode, accentTheme, setThemeMode, setAccentTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const allCommands = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];

    for (const nav of navItems) {
      items.push({
        id: `nav-${nav.id}`,
        group: 'Navigation',
        title: `Go to ${nav.label}`,
        subtitle: 'Open workspace section',
        icon: nav.icon,
        action: () => {
          onSelectPage(nav.id);
          onClose();
        },
      });
    }

    items.push(
      {
        id: 'theme-light',
        group: 'Theme',
        title: 'Switch to Light Theme',
        subtitle: themeMode === 'light' ? 'Currently active' : 'Crisp daylight mode',
        icon: <Sun className="w-4 h-4 text-amber-500" />,
        action: () => {
          setThemeMode('light');
          onClose();
        },
      },
      {
        id: 'theme-dark',
        group: 'Theme',
        title: 'Switch to Dark Theme',
        subtitle: themeMode === 'dark' ? 'Currently active' : 'Low-glare night mode',
        icon: <Moon className="w-4 h-4 text-sky-400" />,
        action: () => {
          setThemeMode('dark');
          onClose();
        },
      },
      {
        id: 'theme-system',
        group: 'Theme',
        title: 'Follow System Theme (Auto)',
        subtitle: themeMode === 'system' ? 'Currently active' : 'Matches OS appearance',
        icon: <Monitor className="w-4 h-4 text-teal-600 dark:text-teal-400" />,
        action: () => {
          setThemeMode('system');
          onClose();
        },
      }
    );

    for (const acc of ACCENT_THEMES) {
      items.push({
        id: `accent-${acc.id}`,
        group: 'Accent Color',
        title: `Accent: ${acc.label}`,
        subtitle: accentTheme === acc.id ? 'Currently active' : acc.description,
        icon: (
          <span
            className="w-3.5 h-3.5 rounded-full inline-block shrink-0"
            style={{ backgroundColor: acc.swatch }}
          />
        ),
        action: () => {
          setAccentTheme(acc.id);
          onClose();
        },
      });
    }

    for (const comp of companies) {
      items.push({
        id: `comp-${comp}`,
        group: 'Factory Focus',
        title: `Focus Factory: ${comp}`,
        subtitle: 'Switch default analytics factory & open Dashboard',
        icon: <Building2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />,
        action: () => {
          updateUserPreferences(uid, {
            analyticsCompany: comp,
            entryCompany: comp,
          });
          onSelectPage('dashboard');
          onClose();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('utilityhub:factory-focus', { detail: comp })
            );
          }
        },
      });
    }

    return items;
  }, [
    navItems,
    companies,
    themeMode,
    accentTheme,
    uid,
    onSelectPage,
    onClose,
    setThemeMode,
    setAccentTheme,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allCommands;
    return allCommands.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.subtitle && item.subtitle.toLowerCase().includes(q))
    );
  }, [allCommands, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].action();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-slate-900/50 dark:bg-slate-950/70 backdrop-blur-xs"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Quick navigation and theme switcher"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -6 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden"
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to page, switch theme, or pick a factory..."
                className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close quick menu"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
              {filtered.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No matching commands or factories.
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const isSelected = idx === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={item.action}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="shrink-0">{item.icon}</span>
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.group} · {item.subtitle}
                            </div>
                          )}
                        </div>
                      </div>
                      {isSelected && (
                        <CornerDownLeft className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-4 py-2 bg-slate-50 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Palette className="w-3 h-3" />
                Theme &amp; quick workspace actions
              </span>
              <span className="hidden sm:inline">↑↓ navigate · Enter select · Esc close</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
