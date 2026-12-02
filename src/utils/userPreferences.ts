import type { GridTariffOrder } from '../types';

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentTheme = 'teal' | 'blue' | 'emerald' | 'indigo';

const PREFS_KEY_PREFIX = 'utility_hub_user_prefs_v1::';

export interface UserSelectionPreferences {
  entryCompany?: string;
  analyticsCompany?: string;
  selectedUtilityId?: string;
  unitTrendUtilityId?: string;
  gridTariffOrderByCompany?: Record<string, GridTariffOrder>;
  themeMode?: ThemeMode;
  accentTheme?: AccentTheme;
  compactDensity?: boolean;
}

function getPrefsStorageKey(uid?: string | null): string {
  const clean = (uid || '').trim();
  return `${PREFS_KEY_PREFIX}${clean || 'default'}`;
}

export function loadUserPreferences(uid?: string | null): UserSelectionPreferences {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getPrefsStorageKey(uid));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<UserSelectionPreferences>;
    if (!parsed || typeof parsed !== 'object') return {};

    const cleanTariffMap: Record<string, GridTariffOrder> = {};
    if (
      parsed.gridTariffOrderByCompany &&
      typeof parsed.gridTariffOrderByCompany === 'object'
    ) {
      for (const [k, v] of Object.entries(parsed.gridTariffOrderByCompany)) {
        if (k && (v === 'offPeakFirst' || v === 'peakFirst')) {
          cleanTariffMap[k] = v;
        }
      }
    }

    const themeMode =
      parsed.themeMode === 'light' ||
      parsed.themeMode === 'dark' ||
      parsed.themeMode === 'system'
        ? parsed.themeMode
        : undefined;

    const accentTheme =
      parsed.accentTheme === 'teal' ||
      parsed.accentTheme === 'blue' ||
      parsed.accentTheme === 'emerald' ||
      parsed.accentTheme === 'indigo'
        ? parsed.accentTheme
        : undefined;

    return {
      ...(typeof parsed.entryCompany === 'string' && parsed.entryCompany
        ? { entryCompany: parsed.entryCompany }
        : {}),
      ...(typeof parsed.analyticsCompany === 'string' && parsed.analyticsCompany
        ? { analyticsCompany: parsed.analyticsCompany }
        : {}),
      ...(typeof parsed.selectedUtilityId === 'string' && parsed.selectedUtilityId
        ? { selectedUtilityId: parsed.selectedUtilityId }
        : {}),
      ...(typeof parsed.unitTrendUtilityId === 'string' && parsed.unitTrendUtilityId
        ? { unitTrendUtilityId: parsed.unitTrendUtilityId }
        : {}),
      ...(Object.keys(cleanTariffMap).length > 0
        ? { gridTariffOrderByCompany: cleanTariffMap }
        : {}),
      ...(themeMode ? { themeMode } : {}),
      ...(accentTheme ? { accentTheme } : {}),
      ...(typeof parsed.compactDensity === 'boolean'
        ? { compactDensity: parsed.compactDensity }
        : {}),
    };
  } catch {
    return {};
  }
}

export function updateUserPreferences(
  uid: string | undefined | null,
  patch: Partial<UserSelectionPreferences>
): UserSelectionPreferences {
  const current = loadUserPreferences(uid);
  const next: UserSelectionPreferences = {
    ...current,
    ...patch,
    ...(patch.gridTariffOrderByCompany
      ? {
          gridTariffOrderByCompany: {
            ...(current.gridTariffOrderByCompany || {}),
            ...patch.gridTariffOrderByCompany,
          },
        }
      : current.gridTariffOrderByCompany
      ? { gridTariffOrderByCompany: current.gridTariffOrderByCompany }
      : {}),
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getPrefsStorageKey(uid), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
