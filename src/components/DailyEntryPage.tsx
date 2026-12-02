import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Droplets,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Flame,
  Fuel,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import {
  OperationType,
  db,
  handleFirestoreError,
  hasPasswordProvider,
  verifyCurrentUserPassword,
} from '../firebase';
import type {
  BoilerUnitReading,
  DeviceFuelMode,
  DeviceFuelReading,
  GenerationEntry,
  GenerationUnitReadings,
  GeneratorUnitReading,
  GridProviderReading,
  GridTariffOrder,
  GridTariffPeriod,
  SingleDeviceFuelMode,
  SolarUnitReading,
  UserUnitRate,
  UtilityEntry,
  WaterPumpUnitReading,
} from '../types';
import {
  SINGLE_FUEL_OPTIONS,
  defaultUnitForFuelMode,
  formatDeviceFuelBadge,
  getBoilerReadingTotalCost,
  getConfigFuelSpecs,
  getFuelLabel,
  getGenReadingTotalCost,
  getOrderedGridTariffPeriods,
  getReadingFuelLegs,
  getUnitOptionsForFuelMode,
  isGasLikeFuelMode,
  isMultiFuelMode,
  normalizeSingleFuelMode,
  resolveCompanyDeviceConfigs,
  resolveGridTariffOrder,
  sortGridReadingsByTariffOrder,
  sanitizeCustomFuelName,
} from '../utils/equipment';
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatShortDate,
  getTodayISO,
  sanitizeNumericInput,
  shiftDaysISO,
  toSafeFirestoreId,
} from '../utils/formatters';
import {
  BASELINE_RATE_DATE,
  getRateScheduleDocId,
  normalizeEffectiveDate,
  resolveEffectiveRateForDate,
} from '../utils/rates';
import { evaluateUtilityDraftHints } from '../utils/analyticsValidation';
import {
  loadUserPreferences,
  updateUserPreferences,
} from '../utils/userPreferences';

interface RowDraft {
  unitCost: string;
  consumption: string;
  operatingHours: string;
  cost: string;
  note: string;
}

interface GridDraftRow {
  unitCost: string;
  kwh: string;
  operatingHours: string;
  cost: string;
}

interface GridSlot {
  key: string;
  provider: string;
  tariff: GridTariffPeriod;
  label: string;
  rateUtilityId: string;
}

interface DeviceFuelDraft {
  fuelMode: SingleDeviceFuelMode;
  fuelUnit: string;
  fuelName?: string;
  qty: string;
  unitCost: string;
  cost: string;
}

interface BoilerUnitDraft {
  deviceId: string;
  deviceName: string;
  fuelMode: DeviceFuelMode;
  fuelName?: string;
  primaryFuelMode?: SingleDeviceFuelMode;
  operatingHours: string;
  steamKg: string;
  fuelQty: string;
  fuelUnit: string;
  fuelUnitCost: string;
  fuelCost: string;
  extraFuels: DeviceFuelDraft[];
}

interface GenUnitDraft {
  deviceId: string;
  deviceName: string;
  fuelMode: DeviceFuelMode;
  fuelName?: string;
  primaryFuelMode?: SingleDeviceFuelMode;
  operatingHours: string;
  kwh: string;
  fuelQty: string;
  fuelUnit: string;
  fuelUnitCost: string;
  fuelCost: string;
  extraFuels: DeviceFuelDraft[];
}

interface SolarUnitDraft {
  deviceId: string;
  deviceName: string;
  operatingHours: string;
  kwh: string;
  unitCost: string;
  savings: string;
}

interface WaterPumpUnitDraft {
  deviceId: string;
  deviceName: string;
  unit: string;
  operatingHours: string;
  consumption: string;
  unitCost: string;
  cost: string;
}

interface UnifiedGenDraft {
  boilers: BoilerUnitDraft[];
  generators: GenUnitDraft[];
  solarUnits: SolarUnitDraft[];
  waterPumps: WaterPumpUnitDraft[];
  note: string;
}

const MONTH_FULL_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatMonthTitle(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  const label = idx >= 0 && idx < 12 ? MONTH_FULL_NAMES[idx] : m;
  return `${label} ${y}`;
}

function getDaysInMonth(monthKey: string): number {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(y, m, 0).getDate();
}

function formatCalcValue(num: number, maxDecimals = 2): string {
  if (!Number.isFinite(num)) return '';
  return String(Number(num.toFixed(maxDecimals)));
}

function parseUnitReadingsJson(raw?: string): GenerationUnitReadings {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as GenerationUnitReadings;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parseGridBreakdownJson(raw?: string): GridProviderReading[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function gridRateUtilityId(provider: string, tariff: GridTariffPeriod = 'flat'): string {
  if (tariff === 'flat') return toSafeFirestoreId('grid', provider);
  return toSafeFirestoreId('grid', `${provider}_${tariff}`);
}

function boilerRateUtilityId(index: number): string {
  return `fuel_boiler_${index + 1}`;
}

function boilerDeviceRateId(
  deviceId: string,
  fuelUnit: string,
  fuelMode?: SingleDeviceFuelMode
): string {
  return fuelMode
    ? toSafeFirestoreId('brate', `${deviceId}__${fuelMode}__${fuelUnit}`)
    : toSafeFirestoreId('brate', `${deviceId}__${fuelUnit}`);
}

function boilerSecondaryRateId(
  deviceId: string,
  fuelUnit: string,
  fuelMode?: SingleDeviceFuelMode
): string {
  return fuelMode
    ? toSafeFirestoreId('brate2', `${deviceId}__${fuelMode}__${fuelUnit}`)
    : toSafeFirestoreId('brate2', `${deviceId}__${fuelUnit}`);
}

function dieselRateUtilityId(index: number): string {
  return `fuel_diesel_${index + 1}`;
}

function gasRateUtilityId(index: number): string {
  return `fuel_gas_${index + 1}`;
}

function genDeviceRateId(
  deviceId: string,
  fuelUnit: string,
  fuelMode?: SingleDeviceFuelMode
): string {
  return fuelMode
    ? toSafeFirestoreId('grate', `${deviceId}__${fuelMode}__${fuelUnit}`)
    : toSafeFirestoreId('grate', `${deviceId}__${fuelUnit}`);
}

function genSecondaryRateId(
  deviceId: string,
  fuelUnit: string,
  fuelMode?: SingleDeviceFuelMode
): string {
  return fuelMode
    ? toSafeFirestoreId('grate2', `${deviceId}__${fuelMode}__${fuelUnit}`)
    : toSafeFirestoreId('grate2', `${deviceId}__${fuelUnit}`);
}

function boilerExtraRateId(
  deviceId: string,
  extraIdx: number,
  fuelUnit: string,
  fuelMode?: SingleDeviceFuelMode
): string {
  if (extraIdx === 0) {
    return boilerSecondaryRateId(deviceId, fuelUnit, fuelMode);
  }
  return fuelMode
    ? toSafeFirestoreId('bratex', `${deviceId}__${extraIdx}__${fuelMode}__${fuelUnit}`)
    : toSafeFirestoreId('bratex', `${deviceId}__${extraIdx}__${fuelUnit}`);
}

function genExtraRateId(
  deviceId: string,
  extraIdx: number,
  fuelUnit: string,
  fuelMode?: SingleDeviceFuelMode
): string {
  if (extraIdx === 0) {
    return genSecondaryRateId(deviceId, fuelUnit, fuelMode);
  }
  return fuelMode
    ? toSafeFirestoreId('gratex', `${deviceId}__${extraIdx}__${fuelMode}__${fuelUnit}`)
    : toSafeFirestoreId('gratex', `${deviceId}__${extraIdx}__${fuelUnit}`);
}

function solarDeviceRateId(deviceId: string): string {
  return toSafeFirestoreId('srate', deviceId);
}

function waterPumpRateId(deviceId: string, unit: string): string {
  return toSafeFirestoreId('wrate', `${deviceId}__${unit}`);
}

function convertWaterVolume(val: number, fromUnit: string, toUnit: string): number {
  const from = fromUnit.trim().toLowerCase();
  const to = toUnit.trim().toLowerCase();
  if (!val) return 0;
  if (from === to) return val;
  if ((from === 'l' || from === 'liter' || from === 'liters') && (to === 'm³' || to === 'm3')) {
    return val / 1000;
  }
  if ((from === 'm³' || from === 'm3') && (to === 'l' || to === 'liter' || to === 'liters')) {
    return val * 1000;
  }
  return val;
}

const LEGACY_FUEL_RATE_IDS = {
  diesel: 'fuel_diesel',
  gas: 'fuel_gas',
  boiler: 'fuel_boiler',
} as const;

const DRAFT_STORAGE_PREFIX = 'uh_daily_draft_v1::';
const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function getDraftStorageKey(uid: string, company: string, date: string): string {
  return `${DRAFT_STORAGE_PREFIX}${uid}::${company}::${date}`;
}

function clearStoredDraft(uid: string | undefined, company: string, date: string): void {
  if (!uid || !company || !date || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getDraftStorageKey(uid, company, date));
  } catch {
    // ignore storage errors
  }
}

function pruneExpiredStoredDrafts(): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(DRAFT_STORAGE_PREFIX)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        keysToRemove.push(key);
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<StoredDraftPayload>;
        if (
          !parsed ||
          typeof parsed.savedAtMs !== 'number' ||
          now - parsed.savedAtMs > 24 * 60 * 60 * 1000
        ) {
          keysToRemove.push(key);
        }
      } catch {
        keysToRemove.push(key);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

function getFirestoreRecencyMs(item: {
  updatedAt?: unknown;
  createdAt?: unknown;
}): number {
  const extract = (ts: unknown): number => {
    if (!ts) return 0;
    if (typeof (ts as { toMillis?: unknown }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    if (typeof (ts as { toDate?: unknown }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().getTime();
    }
    return 0;
  };
  return Math.max(extract(item.updatedAt), extract(item.createdAt));
}

interface StoredDraftPayload {
  drafts: Record<string, RowDraft>;
  gridDrafts: Record<string, GridDraftRow>;
  genDraft: UnifiedGenDraft;
  dirtyUtilIds: string[];
  dirtyRateKeys?: string[];
  rateChangeScope?: 'fromDate' | 'singleDay';
  gridDirty: boolean;
  genDirty: boolean;
  savedAtMs?: number;
  baseHash?: string;
}

export function DailyEntryPage() {
  const {
    user,
    profile,
    dataLoading,
    companies,
    utilities,
    entries,
    generationEntries,
    userUnitRates,
    companyRates,
    effectiveUnitRates,
    sheetsConfig,
    syncEntriesToConnectedSheet,
    updateCompanyGridTariffOrder,
  } = useApp();

  const todayISO = getTodayISO();
  const prefUid = user?.uid || profile?.uid || null;
  const isAdmin = profile?.role === 'admin';

  const allowedCompanies = useMemo(() => {
    if (!profile) return [];
    if (profile.role === 'admin') {
      return companies.map((c) => c.name);
    }
    if (profile.role === 'entry') {
      const allowedSet = new Set(profile.companies);
      return companies.filter((c) => allowedSet.has(c.name)).map((c) => c.name);
    }
    return [];
  }, [profile, companies]);

  const [selectedDate, setSelectedDate] = useState<string>(todayISO);
  const [selectedCompany, setSelectedCompany] = useState<string>('');
  const [tariffOrderByCompany, setTariffOrderByCompany] = useState<
    Record<string, GridTariffOrder>
  >(() => loadUserPreferences(prefUid).gridTariffOrderByCompany || {});
  const [showCalendar, setShowCalendar] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [gridDrafts, setGridDrafts] = useState<Record<string, GridDraftRow>>({});
  const [genDraft, setGenDraft] = useState<UnifiedGenDraft>({
    boilers: [],
    generators: [],
    solarUnits: [],
    waterPumps: [],
    note: '',
  });

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteGenId, setConfirmDeleteGenId] = useState<string | null>(null);
  const [genDeleting, setGenDeleting] = useState(false);
  const [logFactoryFilter, setLogFactoryFilter] = useState<string>('SELECTED');

  // Password-protected Unit Cost lock (applies across Grid, Generator Fuel, Boiler Fuel & Utilities)
  const [unitCostUnlocked, setUnitCostUnlocked] = useState(false);
  const [rateChangeScope, setRateChangeScope] = useState<'fromDate' | 'singleDay'>('fromDate');
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [dirtyUtilIds, setDirtyUtilIds] = useState<Set<string>>(() => new Set());
  const [dirtyRateKeys, setDirtyRateKeys] = useState<Set<string>>(() => new Set());
  const [gridDirty, setGridDirty] = useState(false);
  const [genDirty, setGenDirty] = useState(false);

  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [autoSaveMsg, setAutoSaveMsg] = useState<string | null>(null);
  const editVersionRef = useRef(0);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryKeyRef = useRef<string>('');
  const lastFailedSnapRef = useRef<SaveSnapshot | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const latestContextRef = useRef({ selectedDate: todayISO, selectedCompany: '' });

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const [syncingSheets, setSyncingSheets] = useState(false);

  const selectedMonth = selectedDate.slice(0, 7);

  const entryCompanyPrefHydratedRef = useRef<string | null>(null);

  useEffect(() => {
    pruneExpiredStoredDrafts();
  }, []);

  useEffect(() => {
    setTariffOrderByCompany(
      loadUserPreferences(prefUid).gridTariffOrderByCompany || {}
    );
  }, [prefUid]);

  useEffect(() => {
    if (dataLoading || allowedCompanies.length === 0) return;
    const uidKey = prefUid || 'default';
    if (entryCompanyPrefHydratedRef.current !== uidKey) {
      entryCompanyPrefHydratedRef.current = uidKey;
      const saved = loadUserPreferences(prefUid).entryCompany;
      if (saved && allowedCompanies.includes(saved)) {
        setSelectedCompany(saved);
        return;
      }
      setSelectedCompany((prev) =>
        prev && allowedCompanies.includes(prev) ? prev : allowedCompanies[0]
      );
      return;
    }
    if (!selectedCompany || !allowedCompanies.includes(selectedCompany)) {
      setSelectedCompany(allowedCompanies[0]);
    }
  }, [allowedCompanies, selectedCompany, dataLoading, prefUid]);

  useEffect(() => {
    const uidKey = prefUid || 'default';
    if (
      dataLoading ||
      !selectedCompany ||
      !allowedCompanies.includes(selectedCompany) ||
      entryCompanyPrefHydratedRef.current !== uidKey
    ) {
      return;
    }
    updateUserPreferences(prefUid, { entryCompany: selectedCompany });
  }, [selectedCompany, allowedCompanies, dataLoading, prefUid]);

  useEffect(() => {
    const handleFactoryFocus = (e: Event) => {
      const target = (e as CustomEvent<string>).detail;
      if (target && allowedCompanies.includes(target)) {
        setSelectedCompany(target);
      }
    };
    window.addEventListener('utilityhub:factory-focus', handleFactoryFocus);
    return () => window.removeEventListener('utilityhub:factory-focus', handleFactoryFocus);
  }, [allowedCompanies]);

  const selectedCompanyObj = useMemo(
    () => companies.find((c) => c.name === selectedCompany) || null,
    [companies, selectedCompany]
  );

  const activeGridTariffOrder = useMemo<GridTariffOrder>(() => {
    const localOverride = selectedCompany
      ? tariffOrderByCompany[selectedCompany]
      : undefined;
    return resolveGridTariffOrder(selectedCompanyObj, localOverride);
  }, [selectedCompany, tariffOrderByCompany, selectedCompanyObj]);

  const handleToggleGridTariffOrder = useCallback(() => {
    if (!selectedCompany) return;
    const nextOrder: GridTariffOrder =
      activeGridTariffOrder === 'offPeakFirst' ? 'peakFirst' : 'offPeakFirst';
    setTariffOrderByCompany((prev) => ({
      ...prev,
      [selectedCompany]: nextOrder,
    }));
    updateUserPreferences(prefUid, {
      gridTariffOrderByCompany: { [selectedCompany]: nextOrder },
    });
    if (selectedCompanyObj && profile?.role === 'admin') {
      void updateCompanyGridTariffOrder(selectedCompanyObj.id, nextOrder);
    }
  }, [
    selectedCompany,
    activeGridTariffOrder,
    prefUid,
    selectedCompanyObj,
    profile?.role,
    updateCompanyGridTariffOrder,
  ]);

  const { existingGeneration, duplicateGenEntries } = useMemo(() => {
    const normCompany = selectedCompany.trim().toLowerCase();
    if (!selectedDate || !normCompany) {
      return {
        existingGeneration: null as GenerationEntry | null,
        duplicateGenEntries: [] as GenerationEntry[],
      };
    }
    const matches = generationEntries.filter(
      (g) =>
        g.date === selectedDate &&
        (g.company === selectedCompany || g.company.trim().toLowerCase() === normCompany)
    );
    if (matches.length === 0) {
      return {
        existingGeneration: null as GenerationEntry | null,
        duplicateGenEntries: [] as GenerationEntry[],
      };
    }
    const sorted = [...matches].sort((a, b) => {
      const timeDiff = getFirestoreRecencyMs(b) - getFirestoreRecencyMs(a);
      if (timeDiff !== 0) return timeDiff;
      const aExact = a.company === selectedCompany ? 1 : 0;
      const bExact = b.company === selectedCompany ? 1 : 0;
      return bExact - aExact;
    });
    const primary = sorted[0];
    const extras = sorted
      .slice(1)
      .filter((g) => isAdmin || g.company === selectedCompany);
    return { existingGeneration: primary, duplicateGenEntries: extras };
  }, [generationEntries, selectedDate, selectedCompany, isAdmin]);

  // Active plant equipment & tariff setup defined by Admin for the selected factory
  const plantSetup = useMemo(() => {
    const c = selectedCompanyObj;
    const explicitConfigured = Boolean(
      c &&
        (c.equipmentConfigured ||
          Boolean(c.deviceConfigs) ||
          c.boilerCount !== undefined ||
          c.dieselGeneratorCount !== undefined ||
          c.gasGeneratorCount !== undefined ||
          c.solarCount !== undefined ||
          c.waterPumpCount !== undefined ||
          c.gridHasPeakOffPeak !== undefined ||
          (c.gridProviders && c.gridProviders.length > 0))
    );

    const gridProviders = c?.gridProviders || [];
    const gridHasPeakOffPeak = Boolean(c?.gridHasPeakOffPeak);
    const resolved = resolveCompanyDeviceConfigs(c, existingGeneration);
    const waterPumps = resolved.waterPumps || [];

    const boilerFuelUnit =
      resolved.boilers.length === 1
        ? resolved.boilers[0].fuelUnit
        : c?.boilerFuelUnit || existingGeneration?.boilerFuelUnit || 'm³';

    return {
      explicitConfigured,
      gridProviders,
      gridHasPeakOffPeak,
      boilers: resolved.boilers,
      generators: resolved.generators,
      solars: resolved.solars,
      waterPumps,
      boilerCount: resolved.boilers.length,
      boilerFuelUnit,
      dieselGeneratorCount: resolved.generators.filter((g) =>
        getConfigFuelSpecs(g).some((s) => s.fuelMode === 'diesel')
      ).length,
      gasGeneratorCount: resolved.generators.filter((g) =>
        getConfigFuelSpecs(g).some((s) => isGasLikeFuelMode(s.fuelMode))
      ).length,
      solarCount: resolved.solars.length,
      waterPumpCount: waterPumps.length,
    };
  }, [selectedCompanyObj, existingGeneration]);

  const electricityUtility = useMemo(() => {
    return (
      utilities.find(
        (u) =>
          u.id === 'electricity' ||
          u.name.toLowerCase().includes('electric') ||
          u.unit.toLowerCase() === 'kwh'
      ) || null
    );
  }, [utilities]);

  const waterUtility = useMemo(() => {
    return (
      utilities.find(
        (u) => u.id === 'water' || u.name.toLowerCase().includes('water')
      ) || null
    );
  }, [utilities]);

  const userAllowedUtilitiesSet = useMemo(() => {
    if (!profile || profile.role === 'admin') return null;
    const list = profile.allowedUtilities || [];
    if (list.length === 0) return null;
    return new Set(list);
  }, [profile]);

  const isElectricityAllowed =
    !electricityUtility ||
    !userAllowedUtilitiesSet ||
    userAllowedUtilitiesSet.has(electricityUtility.id);

  const isWaterAllowed =
    !waterUtility ||
    !userAllowedUtilitiesSet ||
    userAllowedUtilitiesSet.has(waterUtility.id);

  // Build sequential Grid Electricity slots (Flat or Off-Peak / Peak in configured order)
  const gridSlots = useMemo<GridSlot[]>(() => {
    if (!isElectricityAllowed) return [];
    const providers = plantSetup.gridProviders;
    const isPeakSplit = plantSetup.gridHasPeakOffPeak;
    const orderedPeriods = getOrderedGridTariffPeriods(activeGridTariffOrder);

    if (providers.length > 0) {
      const slots: GridSlot[] = [];
      for (const provider of providers) {
        if (isPeakSplit) {
          for (const tariff of orderedPeriods) {
            slots.push({
              key: `${provider}::${tariff}`,
              provider,
              tariff,
              label:
                tariff === 'offPeak'
                  ? `${provider} — Off-Peak`
                  : `${provider} — Peak`,
              rateUtilityId: gridRateUtilityId(provider, tariff),
            });
          }
        } else {
          slots.push({
            key: `${provider}::flat`,
            provider,
            tariff: 'flat',
            label: `${provider} Grid`,
            rateUtilityId: gridRateUtilityId(provider, 'flat'),
          });
        }
      }
      return slots;
    }

    if (isPeakSplit) {
      return orderedPeriods.map((tariff) => ({
        key: `Grid::${tariff}`,
        provider: 'Grid',
        tariff,
        label:
          tariff === 'offPeak'
            ? 'Grid Electricity — Off-Peak'
            : 'Grid Electricity — Peak',
        rateUtilityId: gridRateUtilityId('main', tariff),
      }));
    }

    return [];
  }, [
    isElectricityAllowed,
    plantSetup.gridProviders,
    plantSetup.gridHasPeakOffPeak,
    activeGridTariffOrder,
  ]);

  const showGridSection = gridSlots.length > 0 && isElectricityAllowed;
  const showSingleElectricityTop =
    !showGridSection && Boolean(electricityUtility) && isElectricityAllowed;
  const showWaterPumpSection =
    plantSetup.waterPumps.length > 0 && isWaterAllowed;

  // All allowed utilities OTHER than Electricity (Step 1) and Water when managed via Water Pumps section
  const otherUtilities = useMemo(() => {
    return utilities.filter((u) => {
      if (userAllowedUtilitiesSet && !userAllowedUtilitiesSet.has(u.id)) {
        return false;
      }
      if (electricityUtility && u.id === electricityUtility.id) {
        return false;
      }
      if (showWaterPumpSection && waterUtility && u.id === waterUtility.id) {
        return false;
      }
      return true;
    });
  }, [
    utilities,
    userAllowedUtilitiesSet,
    electricityUtility,
    showWaterPumpSection,
    waterUtility,
  ]);

  // Utilities tracked as direct standard rows (excluding Electricity/Water when handled by multi-unit sections)
  const formStandardUtilities = useMemo(() => {
    return utilities.filter((u) => {
      if (userAllowedUtilitiesSet && !userAllowedUtilitiesSet.has(u.id)) {
        return false;
      }
      if (showGridSection && electricityUtility && u.id === electricityUtility.id) {
        return false;
      }
      if (showWaterPumpSection && waterUtility && u.id === waterUtility.id) {
        return false;
      }
      return true;
    });
  }, [
    utilities,
    userAllowedUtilitiesSet,
    showGridSection,
    electricityUtility,
    showWaterPumpSection,
    waterUtility,
  ]);

  const hasGenerators = plantSetup.generators.length > 0;
  const hasAnyEquipment =
    plantSetup.boilers.length > 0 ||
    hasGenerators ||
    plantSetup.solars.length > 0 ||
    plantSetup.waterPumps.length > 0;

  const resolveRateForDate = useCallback(
    (utilityId: string) =>
      resolveEffectiveRateForDate(
        effectiveUnitRates,
        selectedCompany,
        utilityId,
        selectedDate
      ),
    [effectiveUnitRates, selectedCompany, selectedDate]
  );

  const { existingMap, duplicateUtilEntriesMap } = useMemo(() => {
    const grouped = new Map<string, UtilityEntry[]>();
    const normCompany = selectedCompany.trim().toLowerCase();
    if (selectedDate && normCompany) {
      for (const item of entries) {
        if (
          item.date === selectedDate &&
          (item.company === selectedCompany ||
            item.company.trim().toLowerCase() === normCompany)
        ) {
          const list = grouped.get(item.utilityId) || [];
          list.push(item);
          grouped.set(item.utilityId, list);
        }
      }
    }
    const map = new Map<string, UtilityEntry>();
    const duplicates = new Map<string, UtilityEntry[]>();
    for (const [utilId, list] of grouped.entries()) {
      if (list.length === 1) {
        map.set(utilId, list[0]);
      } else {
        const sorted = [...list].sort((a, b) => {
          const timeDiff = getFirestoreRecencyMs(b) - getFirestoreRecencyMs(a);
          if (timeDiff !== 0) return timeDiff;
          const aExact = a.company === selectedCompany ? 1 : 0;
          const bExact = b.company === selectedCompany ? 1 : 0;
          return bExact - aExact;
        });
        map.set(utilId, sorted[0]);
        const extras = sorted
          .slice(1)
          .filter((item) => isAdmin || item.company === selectedCompany);
        if (extras.length > 0) {
          duplicates.set(utilId, extras);
        }
      }
    }
    return { existingMap: map, duplicateUtilEntriesMap: duplicates };
  }, [entries, selectedDate, selectedCompany, isAdmin]);

  const firestoreBaseHash = useMemo(() => {
    const utilPart = Array.from(existingMap.values())
      .sort((a, b) => a.utilityId.localeCompare(b.utilityId))
      .map(
        (e) =>
          `${e.utilityId}:${e.consumption}:${e.operatingHours ?? 0}:${e.cost}:${e.unitCost ?? ''}:${e.note}`
      )
      .join('|');
    const genPart = existingGeneration
      ? [
          existingGeneration.steamKg,
          existingGeneration.boilerFuelQty,
          existingGeneration.boilerFuelCost,
          existingGeneration.boilerOperatingHours,
          existingGeneration.generatorKwh,
          existingGeneration.generatorFuelQty,
          existingGeneration.generatorFuelCost,
          existingGeneration.generatorOperatingHours,
          existingGeneration.solarKwh,
          existingGeneration.solarSavings,
          existingGeneration.solarOperatingHours,
          existingGeneration.gridProviderBreakdown || '',
          existingGeneration.unitReadings || '',
          existingGeneration.note || '',
        ].join(':')
      : '';
    return `${selectedDate}::${selectedCompany}::${utilPart}::${genPart}`;
  }, [selectedDate, selectedCompany, existingMap, existingGeneration]);

  const isEditingExisting = existingMap.size > 0 || existingGeneration !== null;

  const lastContextKeyRef = useRef<string>('');
  const lastEquipSignatureRef = useRef<string>('');

  const buildDraftRow = useCallback(
    (utilId: string): RowDraft => {
      const existing = existingMap.get(utilId);
      const savedRate = resolveRateForDate(utilId);

      if (existing) {
        const derivedRate =
          typeof existing.unitCost === 'number' && Number.isFinite(existing.unitCost)
            ? formatCalcValue(existing.unitCost, 4)
            : existing.consumption > 0
            ? formatCalcValue(existing.cost / existing.consumption, 4)
            : savedRate !== null
            ? formatCalcValue(savedRate.unitCost, 4)
            : '';
        return {
          unitCost: derivedRate,
          consumption: String(existing.consumption),
          operatingHours:
            (existing.operatingHours ?? 0) > 0 ? String(existing.operatingHours) : '',
          cost: String(existing.cost),
          note: existing.note,
        };
      }

      return {
        unitCost: savedRate !== null ? formatCalcValue(savedRate.unitCost, 4) : '',
        consumption: '',
        operatingHours: '',
        cost: '',
        note: '',
      };
    },
    [existingMap, resolveRateForDate]
  );

  const buildGridDrafts = useCallback((): Record<string, GridDraftRow> => {
    const savedGridRows = parseGridBreakdownJson(
      existingGeneration?.gridProviderBreakdown
    );
    const savedBySlotKey = new Map<string, GridProviderReading>();
    for (const r of savedGridRows) {
      const t: GridTariffPeriod = r.tariff || 'flat';
      savedBySlotKey.set(`${r.provider}::${t}`, r);
    }

    const fallbackElecRate = electricityUtility
      ? resolveRateForDate(electricityUtility.id)?.unitCost
      : undefined;

    const next: Record<string, GridDraftRow> = {};
    for (const slot of gridSlots) {
      const savedSlotRate = resolveRateForDate(slot.rateUtilityId);
      const legacyFlatRate =
        slot.tariff !== 'flat'
          ? resolveRateForDate(gridRateUtilityId(slot.provider, 'flat'))
          : null;

      const existingRow =
        savedBySlotKey.get(slot.key) ||
        (slot.tariff === 'flat'
          ? savedBySlotKey.get(`${slot.provider}::flat`)
          : undefined);

      const defaultRateStr =
        existingRow && existingRow.unitCost > 0
          ? formatCalcValue(existingRow.unitCost, 4)
          : existingRow && existingRow.kwh > 0
          ? formatCalcValue(existingRow.cost / existingRow.kwh, 4)
          : savedSlotRate !== null
          ? formatCalcValue(savedSlotRate.unitCost, 4)
          : legacyFlatRate !== null
          ? formatCalcValue(legacyFlatRate.unitCost, 4)
          : fallbackElecRate !== undefined
          ? formatCalcValue(fallbackElecRate, 4)
          : '';

      if (existingRow) {
        next[slot.key] = {
          unitCost: defaultRateStr,
          kwh: existingRow.kwh > 0 ? String(existingRow.kwh) : '',
          operatingHours:
            (existingRow.operatingHours ?? 0) > 0 ? String(existingRow.operatingHours) : '',
          cost: existingRow.cost > 0 ? String(existingRow.cost) : '',
        };
      } else if (
        gridSlots.length === 1 &&
        electricityUtility &&
        existingMap.has(electricityUtility.id)
      ) {
        const elec = existingMap.get(electricityUtility.id)!;
        const rateStr =
          typeof elec.unitCost === 'number' && Number.isFinite(elec.unitCost)
            ? formatCalcValue(elec.unitCost, 4)
            : elec.consumption > 0
            ? formatCalcValue(elec.cost / elec.consumption, 4)
            : defaultRateStr;
        next[slot.key] = {
          unitCost: rateStr,
          kwh: elec.consumption > 0 ? String(elec.consumption) : '',
          operatingHours:
            (elec.operatingHours ?? 0) > 0 ? String(elec.operatingHours) : '',
          cost: elec.cost > 0 ? String(elec.cost) : '',
        };
      } else {
        next[slot.key] = {
          unitCost: defaultRateStr,
          kwh: '',
          operatingHours: '',
          cost: '',
        };
      }
    }
    return next;
  }, [
    gridSlots,
    existingGeneration,
    resolveRateForDate,
    electricityUtility,
    existingMap,
  ]);

  const buildGenerationDraft = useCallback((): UnifiedGenDraft => {
    const parsedUnits = parseUnitReadingsJson(existingGeneration?.unitReadings);

    const legacyBoilerRate = resolveRateForDate(LEGACY_FUEL_RATE_IDS.boiler);
    const legacyDieselRate = resolveRateForDate(LEGACY_FUEL_RATE_IDS.diesel);
    const legacyGasRate = resolveRateForDate(LEGACY_FUEL_RATE_IDS.gas);

    // 1. Named Boilers (Single or Multiple Fuels)
    const boilerUnitDetails = Array.isArray(parsedUnits.boilerUnits)
      ? parsedUnits.boilerUnits
      : [];
    const boilers: BoilerUnitDraft[] = plantSetup.boilers.map((device, idx) => {
      const detail =
        boilerUnitDetails.find((u) => u.deviceId && u.deviceId === device.id) ||
        boilerUnitDetails[idx];
      const specs = getConfigFuelSpecs(device);
      const pSpec = specs[0] || {
        fuelMode: 'gas' as SingleDeviceFuelMode,
        fuelUnit: device.fuelUnit || 'm³',
      };
      const fUnit = pSpec.fuelUnit;
      const pMode = pSpec.fuelMode;

      const perUnitRate =
        resolveRateForDate(boilerDeviceRateId(device.id, fUnit, pMode)) ||
        resolveRateForDate(boilerDeviceRateId(device.id, fUnit)) ||
        resolveRateForDate(boilerRateUtilityId(idx));
      const legacySteam = parsedUnits.boilers?.[idx];

      let steamVal = detail?.steamKg ?? legacySteam ?? 0;
      let fQty = detail?.fuelQty ?? 0;
      let fCost = detail?.fuelCost ?? 0;

      // Backward compatibility for single-pool boiler logs
      if (
        !detail &&
        boilerUnitDetails.length === 0 &&
        idx === 0 &&
        existingGeneration
      ) {
        if (
          steamVal === 0 &&
          existingGeneration.steamKg > 0 &&
          !parsedUnits.boilers?.length
        ) {
          steamVal = existingGeneration.steamKg;
        }
        if (existingGeneration.boilerFuelQty > 0) {
          fQty = existingGeneration.boilerFuelQty;
        }
        if (existingGeneration.boilerFuelCost > 0) {
          fCost = existingGeneration.boilerFuelCost;
        }
      }

      const detailPrimaryMode = isMultiFuelMode(detail?.fuelMode)
        ? normalizeSingleFuelMode(detail?.primaryFuelMode, detail?.fuelUnit || fUnit)
        : detail?.fuelMode;
      const matchingSavedUnit =
        !detail ||
        ((!detail.fuelUnit || detail.fuelUnit === fUnit) &&
          (!detailPrimaryMode || detailPrimaryMode === pMode));
      const rateStr =
        matchingSavedUnit && detail && detail.fuelUnitCost > 0
          ? formatCalcValue(detail.fuelUnitCost, 4)
          : matchingSavedUnit && fQty > 0 && fCost > 0
          ? formatCalcValue(fCost / fQty, 4)
          : perUnitRate !== null
          ? formatCalcValue(perUnitRate.unitCost, 4)
          : pMode === 'gas' && legacyBoilerRate !== null
          ? formatCalcValue(legacyBoilerRate.unitCost, 4)
          : '';

      const detailLegs = detail ? getReadingFuelLegs(detail, device) : [];
      const savedExtras = detailLegs.slice(1);
      const cfgExtras = specs.slice(1);
      const extraCount = Math.max(cfgExtras.length, savedExtras.length);
      const extraFuels: DeviceFuelDraft[] = [];

      for (let exIdx = 0; exIdx < extraCount; exIdx++) {
        const savedLeg = savedExtras[exIdx];
        const cfgSpec = cfgExtras[exIdx];
        const exMode = savedLeg?.fuelMode || cfgSpec?.fuelMode || 'diesel';
        const exUnit =
          savedLeg?.fuelUnit || cfgSpec?.fuelUnit || defaultUnitForFuelMode(exMode);
        const exQty = savedLeg?.qty ?? 0;
        const exCost = savedLeg?.cost ?? 0;
        const savedExRate =
          resolveRateForDate(boilerExtraRateId(device.id, exIdx, exUnit, exMode)) ||
          (exIdx === 0 ? resolveRateForDate(boilerSecondaryRateId(device.id, exUnit)) : null);
        const exRateStr =
          savedLeg && savedLeg.unitCost > 0
            ? formatCalcValue(savedLeg.unitCost, 4)
            : exQty > 0 && exCost > 0
            ? formatCalcValue(exCost / exQty, 4)
            : savedExRate !== null
            ? formatCalcValue(savedExRate.unitCost, 4)
            : '';
        const exFuelName =
          exMode === 'solid'
            ? sanitizeCustomFuelName(cfgSpec?.fuelName) || sanitizeCustomFuelName(savedLeg?.fuelName)
            : undefined;
        extraFuels.push({
          fuelMode: exMode,
          fuelUnit: exUnit,
          ...(exFuelName ? { fuelName: exFuelName } : {}),
          qty: exQty > 0 ? String(exQty) : '',
          unitCost: exRateStr,
          cost: exCost > 0 ? String(exCost) : '',
        });
      }

      const resolvedMode: DeviceFuelMode =
        extraFuels.length > 0 || isMultiFuelMode(device.fuelMode)
          ? 'multi'
          : device.fuelMode;
      const pFuelName =
        pMode === 'solid'
          ? sanitizeCustomFuelName(pSpec.fuelName) || sanitizeCustomFuelName(detail?.fuelName)
          : undefined;

      return {
        deviceId: device.id,
        deviceName: device.name,
        fuelMode: resolvedMode,
        ...(pFuelName ? { fuelName: pFuelName } : {}),
        ...(isMultiFuelMode(resolvedMode) ? { primaryFuelMode: pMode } : {}),
        operatingHours:
          (detail?.operatingHours ?? 0) > 0 ? String(detail?.operatingHours) : '',
        steamKg: steamVal > 0 ? String(steamVal) : '',
        fuelQty: fQty > 0 ? String(fQty) : '',
        fuelUnit: fUnit,
        fuelUnitCost: rateStr,
        fuelCost: fCost > 0 ? String(fCost) : '',
        extraFuels,
      };
    });

    // 2. Unified Named Generators (Single or Multiple Fuels)
    const unifiedGenDetails = Array.isArray(parsedUnits.generatorUnits)
      ? parsedUnits.generatorUnits
      : [];
    const legacyDieselDetails = Array.isArray(parsedUnits.dieselGenUnits)
      ? parsedUnits.dieselGenUnits
      : [];
    const legacyGasDetails = Array.isArray(parsedUnits.gasGenUnits)
      ? parsedUnits.gasGenUnits
      : [];

    let dieselCursor = 0;
    let gasCursor = 0;

    const generators: GenUnitDraft[] = plantSetup.generators.map((device, idx) => {
      const specs = getConfigFuelSpecs(device);
      const pSpec = specs[0] || {
        fuelMode: 'diesel' as SingleDeviceFuelMode,
        fuelUnit: device.fuelUnit || 'L',
      };
      const fUnit = pSpec.fuelUnit;
      const pMode = pSpec.fuelMode;
      const isGasLike = isGasLikeFuelMode(pMode);

      let detail: GeneratorUnitReading | undefined = unifiedGenDetails.find(
        (u) => u.deviceId && u.deviceId === device.id
      );

      let legacyIdx = idx;
      if (!detail && unifiedGenDetails[idx]) {
        detail = unifiedGenDetails[idx];
      }

      if (!detail) {
        if (isGasLike) {
          detail = legacyGasDetails[gasCursor];
          legacyIdx = gasCursor;
          gasCursor += 1;
        } else {
          detail = legacyDieselDetails[dieselCursor];
          legacyIdx = dieselCursor;
          dieselCursor += 1;
        }
      } else if (isGasLike) {
        legacyIdx = gasCursor;
        gasCursor += 1;
      } else {
        legacyIdx = dieselCursor;
        dieselCursor += 1;
      }

      const legacyKwh = isGasLike
        ? parsedUnits.gasGens?.[legacyIdx]
        : parsedUnits.dieselGens?.[legacyIdx];

      let kwhVal = detail?.kwh ?? legacyKwh ?? 0;
      let fQty = detail?.fuelQty ?? 0;
      let fCost = detail?.fuelCost ?? 0;

      if (
        !detail &&
        unifiedGenDetails.length === 0 &&
        legacyDieselDetails.length === 0 &&
        legacyGasDetails.length === 0 &&
        existingGeneration
      ) {
        if (!isGasLike && legacyIdx === 0) {
          const fallbackKwh =
            existingGeneration.dieselGenKwh !== undefined
              ? existingGeneration.dieselGenKwh
              : plantSetup.gasGeneratorCount === 0
              ? existingGeneration.generatorKwh
              : 0;
          if (kwhVal === 0 && fallbackKwh > 0) kwhVal = fallbackKwh;
          const fallbackQty =
            (existingGeneration.dieselFuelQty ?? 0) > 0
              ? existingGeneration.dieselFuelQty ?? 0
              : plantSetup.gasGeneratorCount === 0
              ? existingGeneration.generatorFuelQty
              : 0;
          const fallbackCost =
            (existingGeneration.dieselFuelCost ?? 0) > 0
              ? existingGeneration.dieselFuelCost ?? 0
              : plantSetup.gasGeneratorCount === 0
              ? existingGeneration.generatorFuelCost
              : 0;
          if (fallbackQty > 0) fQty = fallbackQty;
          if (fallbackCost > 0) fCost = fallbackCost;
        } else if (isGasLike && legacyIdx === 0) {
          if (kwhVal === 0 && (existingGeneration.gasGenKwh ?? 0) > 0) {
            kwhVal = existingGeneration.gasGenKwh ?? 0;
          }
          if ((existingGeneration.gasFuelQty ?? 0) > 0) {
            fQty = existingGeneration.gasFuelQty ?? 0;
          }
          if ((existingGeneration.gasFuelCost ?? 0) > 0) {
            fCost = existingGeneration.gasFuelCost ?? 0;
          }
        }
      }

      const savedDeviceRate =
        resolveRateForDate(genDeviceRateId(device.id, fUnit, pMode)) ||
        resolveRateForDate(genDeviceRateId(device.id, fUnit));
      const savedGroupRate =
        pMode === 'gas'
          ? resolveRateForDate(gasRateUtilityId(legacyIdx)) || legacyGasRate
          : pMode === 'diesel'
          ? resolveRateForDate(dieselRateUtilityId(legacyIdx)) || legacyDieselRate
          : null;

      const detailPrimaryMode = isMultiFuelMode(detail?.fuelMode)
        ? normalizeSingleFuelMode(detail?.primaryFuelMode, detail?.fuelUnit || fUnit)
        : detail?.fuelMode;
      const matchingSavedUnit =
        !detail ||
        ((!detail.fuelUnit || detail.fuelUnit === fUnit) &&
          (!detailPrimaryMode || detailPrimaryMode === pMode));
      const rateStr =
        matchingSavedUnit && detail && detail.fuelUnitCost > 0
          ? formatCalcValue(detail.fuelUnitCost, 4)
          : matchingSavedUnit && fQty > 0 && fCost > 0
          ? formatCalcValue(fCost / fQty, 4)
          : savedDeviceRate !== null
          ? formatCalcValue(savedDeviceRate.unitCost, 4)
          : savedGroupRate !== null
          ? formatCalcValue(savedGroupRate.unitCost, 4)
          : '';

      const detailLegs = detail ? getReadingFuelLegs(detail, device) : [];
      const savedExtras = detailLegs.slice(1);
      const cfgExtras = specs.slice(1);
      const extraCount = Math.max(cfgExtras.length, savedExtras.length);
      const extraFuels: DeviceFuelDraft[] = [];

      for (let exIdx = 0; exIdx < extraCount; exIdx++) {
        const savedLeg = savedExtras[exIdx];
        const cfgSpec = cfgExtras[exIdx];
        const exMode = savedLeg?.fuelMode || cfgSpec?.fuelMode || 'diesel';
        const exUnit =
          savedLeg?.fuelUnit || cfgSpec?.fuelUnit || defaultUnitForFuelMode(exMode);
        const exQty = savedLeg?.qty ?? 0;
        const exCost = savedLeg?.cost ?? 0;
        const savedExRate =
          resolveRateForDate(genExtraRateId(device.id, exIdx, exUnit, exMode)) ||
          (exIdx === 0 ? resolveRateForDate(genSecondaryRateId(device.id, exUnit)) : null);
        const exRateStr =
          savedLeg && savedLeg.unitCost > 0
            ? formatCalcValue(savedLeg.unitCost, 4)
            : exQty > 0 && exCost > 0
            ? formatCalcValue(exCost / exQty, 4)
            : savedExRate !== null
            ? formatCalcValue(savedExRate.unitCost, 4)
            : '';
        const exFuelName =
          exMode === 'solid'
            ? sanitizeCustomFuelName(cfgSpec?.fuelName) || sanitizeCustomFuelName(savedLeg?.fuelName)
            : undefined;
        extraFuels.push({
          fuelMode: exMode,
          fuelUnit: exUnit,
          ...(exFuelName ? { fuelName: exFuelName } : {}),
          qty: exQty > 0 ? String(exQty) : '',
          unitCost: exRateStr,
          cost: exCost > 0 ? String(exCost) : '',
        });
      }

      const resolvedMode: DeviceFuelMode =
        extraFuels.length > 0 || isMultiFuelMode(device.fuelMode)
          ? 'multi'
          : device.fuelMode;
      const pFuelName =
        pMode === 'solid'
          ? sanitizeCustomFuelName(pSpec.fuelName) || sanitizeCustomFuelName(detail?.fuelName)
          : undefined;

      return {
        deviceId: device.id,
        deviceName: device.name,
        fuelMode: resolvedMode,
        ...(pFuelName ? { fuelName: pFuelName } : {}),
        ...(isMultiFuelMode(resolvedMode) ? { primaryFuelMode: pMode } : {}),
        operatingHours:
          (detail?.operatingHours ?? 0) > 0 ? String(detail?.operatingHours) : '',
        kwh: kwhVal > 0 ? String(kwhVal) : '',
        fuelQty: fQty > 0 ? String(fQty) : '',
        fuelUnit: fUnit,
        fuelUnitCost: rateStr,
        fuelCost: fCost > 0 ? String(fCost) : '',
        extraFuels,
      };
    });

    // 3. Named Solar Systems (With Editable Tariff Rate + Additive Savings)
    const solarDetails = Array.isArray(parsedUnits.solarUnitDetails)
      ? parsedUnits.solarUnitDetails
      : [];
    const totalLegacySolarKwh = existingGeneration?.solarKwh || 0;
    const totalLegacySavings = existingGeneration?.solarSavings || 0;

    const solarUnits: SolarUnitDraft[] = plantSetup.solars.map((device, idx) => {
      const detail =
        solarDetails.find((u) => u.deviceId && u.deviceId === device.id) ||
        solarDetails[idx];
      const legacyArrKwh = parsedUnits.solarUnits?.[idx];
      let kwhVal = detail?.kwh ?? legacyArrKwh ?? 0;
      let savVal = detail?.savings ?? 0;

      if (!detail && solarDetails.length === 0 && existingGeneration) {
        if (
          idx === 0 &&
          kwhVal === 0 &&
          totalLegacySolarKwh > 0 &&
          !parsedUnits.solarUnits?.length
        ) {
          kwhVal = totalLegacySolarKwh;
        }
        if (totalLegacySavings > 0 && kwhVal > 0 && totalLegacySolarKwh > 0) {
          savVal = Number(
            ((kwhVal / totalLegacySolarKwh) * totalLegacySavings).toFixed(2)
          );
        } else if (
          idx === 0 &&
          totalLegacySavings > 0 &&
          plantSetup.solars.length === 1
        ) {
          savVal = totalLegacySavings;
        }
      }

      const savedSolarRate = resolveRateForDate(solarDeviceRateId(device.id));
      const solarRateStr =
        detail && (detail.unitCost ?? 0) > 0
          ? formatCalcValue(detail.unitCost ?? 0, 4)
          : kwhVal > 0 && savVal > 0
          ? formatCalcValue(savVal / kwhVal, 4)
          : savedSolarRate !== null
          ? formatCalcValue(savedSolarRate.unitCost, 4)
          : '';

      return {
        deviceId: device.id,
        deviceName: device.name,
        operatingHours:
          (detail?.operatingHours ?? 0) > 0 ? String(detail?.operatingHours) : '',
        kwh: kwhVal > 0 ? String(kwhVal) : '',
        unitCost: solarRateStr,
        savings: savVal > 0 ? String(savVal) : '',
      };
    });

    // 4. Named Water / Deep Pumps
    const waterPumpDetails = Array.isArray(parsedUnits.waterPumpUnits)
      ? parsedUnits.waterPumpUnits
      : [];
    const fallbackWaterEntry = waterUtility ? existingMap.get(waterUtility.id) : undefined;
    const fallbackWaterRate = waterUtility ? resolveRateForDate(waterUtility.id) : null;

    const waterPumps: WaterPumpUnitDraft[] = plantSetup.waterPumps.map((device, idx) => {
      const detail =
        waterPumpDetails.find((u) => u.deviceId && u.deviceId === device.id) ||
        waterPumpDetails[idx];
      const pUnit = device.unit || 'm³';

      let consVal = detail?.consumption ?? 0;
      let costVal = detail?.cost ?? 0;
      let hrsVal = detail?.operatingHours ?? 0;

      if (
        !detail &&
        waterPumpDetails.length === 0 &&
        plantSetup.waterPumps.length === 1 &&
        fallbackWaterEntry
      ) {
        consVal = convertWaterVolume(
          fallbackWaterEntry.consumption,
          fallbackWaterEntry.unit || 'm³',
          pUnit
        );
        costVal = fallbackWaterEntry.cost;
        hrsVal = fallbackWaterEntry.operatingHours ?? 0;
      }

      const savedPumpRate =
        resolveRateForDate(waterPumpRateId(device.id, pUnit)) || fallbackWaterRate;
      const rateStr =
        detail && (detail.unitCost ?? 0) > 0
          ? formatCalcValue(detail.unitCost ?? 0, 4)
          : consVal > 0 && costVal > 0
          ? formatCalcValue(costVal / consVal, 4)
          : savedPumpRate !== null
          ? formatCalcValue(savedPumpRate.unitCost, 4)
          : '';

      return {
        deviceId: device.id,
        deviceName: device.name,
        unit: pUnit,
        operatingHours: hrsVal > 0 ? String(hrsVal) : '',
        consumption: consVal > 0 ? String(consVal) : '',
        unitCost: rateStr,
        cost: costVal > 0 ? String(costVal) : '',
      };
    });

    return {
      boilers,
      generators,
      solarUnits,
      waterPumps,
      note: existingGeneration?.note || '',
    };
  }, [existingGeneration, plantSetup, resolveRateForDate, waterUtility, existingMap]);

  useEffect(() => {
    if (dataLoading || !selectedCompany) return;

    const contextKey = `${selectedDate}|||${selectedCompany}`;
    const equipSig = [
      plantSetup.boilers
        .map(
          (b) =>
            `${b.id}:${b.name}:${b.fuelMode}:${b.primaryFuelMode || ''}:${b.fuelUnit}:${b.fuelName || ''}:${(b.extraFuels || []).map((ex) => `${ex.fuelMode}:${ex.fuelUnit}:${ex.fuelName || ''}`).join('+')}`
        )
        .join('|'),
      plantSetup.generators
        .map(
          (g) =>
            `${g.id}:${g.name}:${g.fuelMode}:${g.primaryFuelMode || ''}:${g.fuelUnit}:${g.fuelName || ''}:${(g.extraFuels || []).map((ex) => `${ex.fuelMode}:${ex.fuelUnit}:${ex.fuelName || ''}`).join('+')}`
        )
        .join('|'),
      plantSetup.solars.map((s) => `${s.id}:${s.name}`).join('|'),
      plantSetup.waterPumps.map((w) => `${w.id}:${w.name}:${w.unit}`).join('|'),
      String(plantSetup.gridHasPeakOffPeak),
      plantSetup.gridProviders.join(','),
    ].join('::');

    const isContextSwitch = lastContextKeyRef.current !== contextKey;
    const isEquipSwitch = lastEquipSignatureRef.current !== equipSig;

    latestContextRef.current = { selectedDate, selectedCompany };

    if (isContextSwitch) {
      lastContextKeyRef.current = contextKey;
      lastEquipSignatureRef.current = equipSig;
      setUnitCostUnlocked(false);
      setRateChangeScope('fromDate');
      setAutoSaveMsg(null);

      const baseDrafts: Record<string, RowDraft> = {};
      for (const util of utilities) {
        baseDrafts[util.id] = buildDraftRow(util.id);
      }
      const baseGrid = buildGridDrafts();
      const baseGen = buildGenerationDraft();

      let restored: StoredDraftPayload | null = null;
      if (user?.uid && selectedCompany && selectedDate && typeof window !== 'undefined') {
        try {
          const raw = window.localStorage.getItem(
            getDraftStorageKey(user.uid, selectedCompany, selectedDate)
          );
          if (raw) {
            const parsed = JSON.parse(raw) as StoredDraftPayload;
            const hasDirtyFields = Boolean(
              parsed &&
                typeof parsed === 'object' &&
                ((parsed.dirtyUtilIds && parsed.dirtyUtilIds.length > 0) ||
                  (parsed.dirtyRateKeys && parsed.dirtyRateKeys.length > 0) ||
                  parsed.gridDirty ||
                  parsed.genDirty)
            );
            const isFreshAndMatchingBase = Boolean(
              hasDirtyFields &&
                typeof parsed.savedAtMs === 'number' &&
                Date.now() - parsed.savedAtMs <= DRAFT_MAX_AGE_MS &&
                typeof parsed.baseHash === 'string' &&
                parsed.baseHash === firestoreBaseHash
            );
            if (isFreshAndMatchingBase) {
              restored = parsed;
            } else {
              // Stale draft or underlying Firestore/Sheet record changed — discard old localStorage draft so it never overwrites newer data
              clearStoredDraft(user.uid, selectedCompany, selectedDate);
            }
          }
        } catch {
          restored = null;
        }
      }

      if (restored) {
        const mergedDrafts: Record<string, RowDraft> = { ...baseDrafts };
        for (const util of utilities) {
          if (restored.drafts?.[util.id]) {
            mergedDrafts[util.id] = restored.drafts[util.id];
          }
        }
        const mergedGrid: Record<string, GridDraftRow> = { ...baseGrid };
        for (const slot of gridSlots) {
          if (restored.gridDrafts?.[slot.key]) {
            mergedGrid[slot.key] = restored.gridDrafts[slot.key];
          }
        }
        const mergedGen: UnifiedGenDraft = {
          boilers: baseGen.boilers.map((b, i) => {
            const savedB =
              restored?.genDraft?.boilers?.find((rb) => rb.deviceId === b.deviceId) ||
              restored?.genDraft?.boilers?.[i];
            if (!savedB) return b;
            return {
              ...b,
              ...savedB,
              deviceId: b.deviceId,
              deviceName: b.deviceName,
              extraFuels: Array.isArray(savedB.extraFuels)
                ? savedB.extraFuels
                : b.extraFuels,
            };
          }),
          generators: baseGen.generators.map((g, i) => {
            const savedG =
              restored?.genDraft?.generators?.find((rg) => rg.deviceId === g.deviceId) ||
              restored?.genDraft?.generators?.[i];
            if (!savedG) return g;
            return {
              ...g,
              ...savedG,
              deviceId: g.deviceId,
              deviceName: g.deviceName,
              extraFuels: Array.isArray(savedG.extraFuels)
                ? savedG.extraFuels
                : g.extraFuels,
            };
          }),
          solarUnits: baseGen.solarUnits.map((s, i) => {
            const savedS =
              restored?.genDraft?.solarUnits?.find((rs) => rs.deviceId === s.deviceId) ||
              restored?.genDraft?.solarUnits?.[i];
            return savedS ? { ...s, ...savedS, deviceId: s.deviceId, deviceName: s.deviceName } : s;
          }),
          waterPumps: baseGen.waterPumps.map((w, i) => {
            const savedW =
              restored?.genDraft?.waterPumps?.find((rw) => rw.deviceId === w.deviceId) ||
              restored?.genDraft?.waterPumps?.[i];
            return savedW ? { ...w, ...savedW, deviceId: w.deviceId, deviceName: w.deviceName, unit: w.unit } : w;
          }),
          note: typeof restored.genDraft?.note === 'string' ? restored.genDraft.note : baseGen.note,
        };
        setDirtyUtilIds(new Set(restored.dirtyUtilIds || []));
        setDirtyRateKeys(new Set(restored.dirtyRateKeys || []));
        if (
          restored.rateChangeScope === 'singleDay' ||
          restored.rateChangeScope === 'fromDate'
        ) {
          setRateChangeScope(restored.rateChangeScope);
        }
        setGridDirty(Boolean(restored.gridDirty));
        setGenDirty(Boolean(restored.genDirty));
        setDrafts(mergedDrafts);
        setGridDrafts(mergedGrid);
        setGenDraft(mergedGen);
      } else {
        setDirtyUtilIds(new Set());
        setDirtyRateKeys(new Set());
        setGridDirty(false);
        setGenDirty(false);
        setDrafts(baseDrafts);
        setGridDrafts(baseGrid);
        setGenDraft(baseGen);
      }
      return;
    }

    if (isEquipSwitch) {
      lastEquipSignatureRef.current = equipSig;
      if (!gridDirty) setGridDrafts(buildGridDrafts());
      if (!genDirty) setGenDraft(buildGenerationDraft());
    }

    setDrafts((prev) => {
      const next: Record<string, RowDraft> = {};
      for (const util of utilities) {
        if (dirtyUtilIds.has(util.id) && prev[util.id]) {
          next[util.id] = prev[util.id];
        } else {
          next[util.id] = buildDraftRow(util.id);
        }
      }
      return next;
    });

    if (!gridDirty) setGridDrafts(buildGridDrafts());
    if (!genDirty) setGenDraft(buildGenerationDraft());
  }, [
    dataLoading,
    user?.uid,
    firestoreBaseHash,
    gridSlots,
    utilities,
    selectedDate,
    selectedCompany,
    plantSetup,
    buildDraftRow,
    buildGridDrafts,
    buildGenerationDraft,
    dirtyUtilIds,
    gridDirty,
    genDirty,
  ]);

  // Live combined Grid & Electricity rate (Weighted Peak + Off-Peak + Providers)
  const gridTotals = useMemo(() => {
    let totalKwh = 0;
    let totalCost = 0;
    let totalHours = 0;
    let peakKwh = 0;
    let peakCost = 0;
    let offPeakKwh = 0;
    let offPeakCost = 0;

    for (const slot of gridSlots) {
      const row = gridDrafts[slot.key];
      if (!row) continue;
      const k = Number(row.kwh) || 0;
      const c = Number(row.cost) || 0;
      const h = Number(row.operatingHours) || 0;
      if (k > 0) totalKwh += k;
      if (c > 0) totalCost += c;
      if (h > 0) totalHours += h;
      if (slot.tariff === 'peak') {
        if (k > 0) peakKwh += k;
        if (c > 0) peakCost += c;
      } else if (slot.tariff === 'offPeak') {
        if (k > 0) offPeakKwh += k;
        if (c > 0) offPeakCost += c;
      }
    }
    return {
      totalKwh,
      totalCost,
      totalHours: Math.min(24, totalHours),
      peakKwh,
      peakCost,
      offPeakKwh,
      offPeakCost,
    };
  }, [gridSlots, gridDrafts]);

  const activeElectricityRate = useMemo(() => {
    if (showGridSection) {
      if (gridTotals.totalKwh > 0 && gridTotals.totalCost > 0) {
        return gridTotals.totalCost / gridTotals.totalKwh;
      }
      // Prefer Peak / Flat saved rate as daytime solar savings reference
      for (const slot of gridSlots) {
        if (slot.tariff === 'peak' || slot.tariff === 'flat') {
          const rate = Number(gridDrafts[slot.key]?.unitCost || 0);
          if (Number.isFinite(rate) && rate > 0) return rate;
        }
      }
      for (const slot of gridSlots) {
        const rate = Number(gridDrafts[slot.key]?.unitCost || 0);
        if (Number.isFinite(rate) && rate > 0) return rate;
      }
    }
    if (!electricityUtility) return 0;
    const draftRate = Number(drafts[electricityUtility.id]?.unitCost || 0);
    if (Number.isFinite(draftRate) && draftRate > 0) return draftRate;
    const saved = resolveRateForDate(electricityUtility.id);
    return saved && saved.unitCost > 0 ? saved.unitCost : 0;
  }, [
    showGridSection,
    gridTotals,
    gridSlots,
    gridDrafts,
    electricityUtility,
    drafts,
    resolveRateForDate,
  ]);

  const activeGridKwh = useMemo(() => {
    if (showGridSection) return gridTotals.totalKwh;
    if (!electricityUtility) return 0;
    const val = Number(drafts[electricityUtility.id]?.consumption || 0);
    return Number.isFinite(val) && val > 0 ? val : 0;
  }, [showGridSection, gridTotals.totalKwh, electricityUtility, drafts]);

  const waterPumpTotals = useMemo(() => {
    const targetUnit = waterUtility?.unit || 'm³';
    let totalConsInWaterUnit = 0;
    let totalCost = 0;
    let totalHours = 0;
    const perUnitSums = new Map<string, number>();

    for (const w of genDraft.waterPumps) {
      const cVal = Number(w.consumption) || 0;
      const costVal = Number(w.cost) || 0;
      const hrsVal = Number(w.operatingHours) || 0;
      if (cVal > 0) {
        totalConsInWaterUnit += convertWaterVolume(cVal, w.unit, targetUnit);
        perUnitSums.set(w.unit, (perUnitSums.get(w.unit) || 0) + cVal);
      }
      if (costVal > 0) totalCost += costVal;
      if (hrsVal > 0) totalHours += hrsVal;
    }

    return {
      totalConsInWaterUnit,
      totalCost,
      totalHours: Math.min(24, totalHours),
      perUnitSums: Array.from(perUnitSums.entries()),
      waterUnit: targetUnit,
    };
  }, [genDraft.waterPumps, waterUtility]);

  const genLiveMetrics = useMemo(() => {
    let combinedSteamKg = 0;
    let combinedBoilerFuelQty = 0;
    let combinedBoilerFuelCost = 0;
    let combinedBoilerHours = 0;
    const boilerFuelBreakdown = new Map<string, number>();

    for (const b of genDraft.boilers) {
      const s = Number(b.steamKg) || 0;
      const h = Number(b.operatingHours) || 0;
      const q = Number(b.fuelQty) || 0;
      const c = Number(b.fuelCost) || 0;

      if (s > 0) combinedSteamKg += s;
      if (h > 0) combinedBoilerHours += h;
      if (q > 0) {
        combinedBoilerFuelQty += q;
        boilerFuelBreakdown.set(
          b.fuelUnit,
          (boilerFuelBreakdown.get(b.fuelUnit) || 0) + q
        );
      }
      if (c > 0) combinedBoilerFuelCost += c;

      for (const ex of b.extraFuels) {
        const eq = Number(ex.qty) || 0;
        const ec = Number(ex.cost) || 0;
        if (eq > 0) {
          boilerFuelBreakdown.set(
            ex.fuelUnit,
            (boilerFuelBreakdown.get(ex.fuelUnit) || 0) + eq
          );
        }
        if (ec > 0) combinedBoilerFuelCost += ec;
      }
    }

    let dieselKwh = 0;
    let dieselFuelQty = 0;
    let dieselFuelCost = 0;
    let gasKwh = 0;
    let gasFuelQty = 0;
    let gasFuelCost = 0;
    let combinedGenKwh = 0;
    let combinedGenFuelCost = 0;
    let combinedGenHours = 0;

    for (const g of genDraft.generators) {
      const k = Number(g.kwh) || 0;
      const h = Number(g.operatingHours) || 0;
      const q = Number(g.fuelQty) || 0;
      const c = Number(g.fuelCost) || 0;
      const pMode: SingleDeviceFuelMode = isMultiFuelMode(g.fuelMode)
        ? normalizeSingleFuelMode(g.primaryFuelMode, g.fuelUnit)
        : normalizeSingleFuelMode(g.fuelMode, g.fuelUnit);

      if (k > 0) combinedGenKwh += k;
      if (h > 0) combinedGenHours += h;
      if (c > 0) combinedGenFuelCost += c;

      if (isGasLikeFuelMode(pMode)) {
        if (k > 0) gasKwh += k;
        if (q > 0) gasFuelQty += q;
        if (c > 0) gasFuelCost += c;
      } else {
        if (k > 0) dieselKwh += k;
        if (q > 0) dieselFuelQty += q;
        if (c > 0) dieselFuelCost += c;
      }

      for (const ex of g.extraFuels) {
        const eq = Number(ex.qty) || 0;
        const ec = Number(ex.cost) || 0;
        if (ec > 0) combinedGenFuelCost += ec;
        if (isGasLikeFuelMode(ex.fuelMode)) {
          if (eq > 0) gasFuelQty += eq;
          if (ec > 0) gasFuelCost += ec;
        } else {
          if (eq > 0) dieselFuelQty += eq;
          if (ec > 0) dieselFuelCost += ec;
        }
      }
    }

    let combinedSolarKwh = 0;
    let combinedSolarSavings = 0;
    let combinedSolarHours = 0;
    for (const s of genDraft.solarUnits) {
      const k = Number(s.kwh) || 0;
      const h = Number(s.operatingHours) || 0;
      const sav = Number(s.savings) || 0;
      if (k > 0) combinedSolarKwh += k;
      if (h > 0) combinedSolarHours += h;
      if (sav > 0) combinedSolarSavings += sav;
    }

    const totalPlantPower = activeGridKwh + combinedGenKwh + combinedSolarKwh;
    const solarSharePct =
      totalPlantPower > 0 ? (combinedSolarKwh / totalPlantPower) * 100 : 0;

    return {
      combinedSteamKg,
      combinedBoilerFuelQty,
      combinedBoilerFuelCost,
      combinedBoilerHours,
      boilerFuelBreakdown: Array.from(boilerFuelBreakdown.entries()),
      costPerKgSteam:
        combinedSteamKg > 0 && combinedBoilerFuelCost > 0
          ? combinedBoilerFuelCost / combinedSteamKg
          : null,
      steamPerFuel:
        combinedBoilerFuelQty > 0 && combinedSteamKg > 0
          ? combinedSteamKg / combinedBoilerFuelQty
          : null,

      dieselKwh,
      dieselFuelQty,
      dieselFuelCost,
      dieselCostPerKwh:
        dieselKwh > 0 && dieselFuelCost > 0 ? dieselFuelCost / dieselKwh : null,

      gasKwh,
      gasFuelQty,
      gasFuelCost,
      gasCostPerKwh:
        gasKwh > 0 && gasFuelCost > 0 ? gasFuelCost / gasKwh : null,

      combinedGenKwh,
      combinedGenFuelCost,
      combinedGenHours,
      combinedGenCostPerKwh:
        combinedGenKwh > 0 && combinedGenFuelCost > 0
          ? combinedGenFuelCost / combinedGenKwh
          : null,

      combinedSolarKwh,
      combinedSolarSavings,
      combinedSolarHours,
      totalPlantPower,
      solarSharePct,
    };
  }, [genDraft, activeGridKwh]);

  const utilityDraftCost = useMemo(() => {
    let sum = showGridSection ? gridTotals.totalCost : 0;
    if (showWaterPumpSection) sum += waterPumpTotals.totalCost;
    for (const util of formStandardUtilities) {
      const val = Number(drafts[util.id]?.cost || 0);
      if (Number.isFinite(val) && val > 0) sum += val;
    }
    return sum;
  }, [
    showGridSection,
    gridTotals.totalCost,
    showWaterPumpSection,
    waterPumpTotals.totalCost,
    formStandardUtilities,
    drafts,
  ]);

  const totalDraftCost = useMemo(() => {
    return (
      utilityDraftCost +
      genLiveMetrics.combinedBoilerFuelCost +
      genLiveMetrics.combinedGenFuelCost
    );
  }, [
    utilityDraftCost,
    genLiveMetrics.combinedBoilerFuelCost,
    genLiveMetrics.combinedGenFuelCost,
  ]);

  const totalDraftOperatingHours = useMemo(() => {
    let hrs = showGridSection ? gridTotals.totalHours : 0;
    if (showWaterPumpSection) hrs += waterPumpTotals.totalHours;
    for (const util of formStandardUtilities) {
      const h = Number(drafts[util.id]?.operatingHours || 0);
      if (Number.isFinite(h) && h > 0) hrs += h;
    }
    return (
      hrs +
      genLiveMetrics.combinedBoilerHours +
      genLiveMetrics.combinedGenHours +
      genLiveMetrics.combinedSolarHours
    );
  }, [
    showGridSection,
    gridTotals.totalHours,
    showWaterPumpSection,
    waterPumpTotals.totalHours,
    formStandardUtilities,
    drafts,
    genLiveMetrics.combinedBoilerHours,
    genLiveMetrics.combinedGenHours,
    genLiveMetrics.combinedSolarHours,
  ]);

  const hasUnsavedChanges =
    dirtyUtilIds.size > 0 || gridDirty || genDirty || dirtyRateKeys.size > 0;

  const previousLoggedDay = useMemo(() => {
    if (!selectedCompany || !selectedDate) return null;
    let latestDate: string | null = null;
    for (const entry of entries) {
      if (entry.company === selectedCompany && entry.date < selectedDate) {
        if (!latestDate || entry.date > latestDate) {
          latestDate = entry.date;
        }
      }
    }
    return latestDate;
  }, [entries, selectedCompany, selectedDate]);

  // Historical factory/utility baseline medians/averages for real-time analyst hints
  const factoryUtilBaselines = useMemo(() => {
    const companyRateSums = new Map<string, { sum: number; count: number }>();
    const companyHourlySums = new Map<string, { sum: number; count: number }>();
    const globalRateSums = new Map<string, { sum: number; count: number }>();
    const globalHourlySums = new Map<string, { sum: number; count: number }>();

    for (const entry of entries) {
      if (entry.date === selectedDate && entry.company === selectedCompany) continue;
      if (entry.consumption > 0 && entry.cost > 0) {
        const rate = entry.cost / entry.consumption;
        const ck = `${entry.company}|||${entry.utilityId}`;
        const cr = companyRateSums.get(ck) || { sum: 0, count: 0 };
        cr.sum += rate;
        cr.count += 1;
        companyRateSums.set(ck, cr);

        const gr = globalRateSums.get(entry.utilityId) || { sum: 0, count: 0 };
        gr.sum += rate;
        gr.count += 1;
        globalRateSums.set(entry.utilityId, gr);
      }
      const hrs = Number(entry.operatingHours) || 0;
      if (entry.consumption > 0 && hrs > 0 && hrs <= 24) {
        const hrRate = entry.consumption / hrs;
        const ck = `${entry.company}|||${entry.utilityId}`;
        const ch = companyHourlySums.get(ck) || { sum: 0, count: 0 };
        ch.sum += hrRate;
        ch.count += 1;
        companyHourlySums.set(ck, ch);

        const gh = globalHourlySums.get(entry.utilityId) || { sum: 0, count: 0 };
        gh.sum += hrRate;
        gh.count += 1;
        globalHourlySums.set(entry.utilityId, gh);
      }
    }

    return (utilityId: string) => {
      const ck = `${selectedCompany}|||${utilityId}`;
      const cr = companyRateSums.get(ck);
      const gr = globalRateSums.get(utilityId);
      const avgRate =
        cr && cr.count >= 2
          ? cr.sum / cr.count
          : gr && gr.count >= 2
          ? gr.sum / gr.count
          : null;

      const ch = companyHourlySums.get(ck);
      const gh = globalHourlySums.get(utilityId);
      const avgHourly =
        ch && ch.count >= 2
          ? ch.sum / ch.count
          : gh && gh.count >= 2
          ? gh.sum / gh.count
          : null;

      return { avgRate, avgHourly };
    };
  }, [entries, selectedCompany, selectedDate]);

  const draftHoursCompleteness = useMemo(() => {
    let eligible = 0;
    let filled = 0;
    let warnings = 0;

    if (showGridSection) {
      for (const slot of gridSlots) {
        const gd = gridDrafts[slot.key];
        const kwh = Number(gd?.kwh || 0);
        const hrs = Number(gd?.operatingHours || 0);
        if (kwh > 0) {
          eligible += 1;
          if (hrs > 0 && hrs <= 24) filled += 1;
        }
        if (hrs > 24) warnings += 1;
      }
    }

    for (const util of formStandardUtilities) {
      const d = drafts[util.id];
      const cons = Number(d?.consumption || 0);
      const hrs = Number(d?.operatingHours || 0);
      if (cons > 0) {
        eligible += 1;
        if (hrs > 0 && hrs <= 24) filled += 1;
      }
      if (hrs > 24 || (hrs > 0 && cons <= 0)) warnings += 1;
    }

    for (const b of genDraft.boilers) {
      const steam = Number(b.steamKg || 0);
      const hrs = Number(b.operatingHours || 0);
      if (steam > 0) {
        eligible += 1;
        if (hrs > 0 && hrs <= 24) filled += 1;
      }
      if (hrs > 24) warnings += 1;
    }

    for (const g of genDraft.generators) {
      const kwh = Number(g.kwh || 0);
      const hrs = Number(g.operatingHours || 0);
      if (kwh > 0) {
        eligible += 1;
        if (hrs > 0 && hrs <= 24) filled += 1;
      }
      if (hrs > 24) warnings += 1;
    }

    for (const s of genDraft.solarUnits) {
      const kwh = Number(s.kwh || 0);
      const hrs = Number(s.operatingHours || 0);
      if (kwh > 0) {
        eligible += 1;
        if (hrs > 0 && hrs <= 24) filled += 1;
      }
      if (hrs > 24) warnings += 1;
    }

    if (showWaterPumpSection) {
      for (const w of genDraft.waterPumps) {
        const cons = Number(w.consumption || 0);
        const hrs = Number(w.operatingHours || 0);
        if (cons > 0) {
          eligible += 1;
          if (hrs > 0 && hrs <= 24) filled += 1;
        }
        if (hrs > 24) warnings += 1;
      }
    }

    return { eligible, filled, warnings };
  }, [
    showGridSection,
    showWaterPumpSection,
    gridSlots,
    gridDrafts,
    formStandardUtilities,
    drafts,
    genDraft,
  ]);

  const markRateKeyDirty = (rateKey: string) => {
    if (!rateKey) return;
    setDirtyRateKeys((prev) => {
      if (prev.has(rateKey)) return prev;
      const next = new Set(prev);
      next.add(rateKey);
      return next;
    });
  };

  const handleFieldChange = (
    utilityId: string,
    field: keyof RowDraft,
    value: string
  ) => {
    if (!unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      return;
    }
    const cleanVal = field === 'note' ? value : sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setDirtyUtilIds((prev) => {
      if (prev.has(utilityId)) return prev;
      const next = new Set(prev);
      next.add(utilityId);
      return next;
    });
    if (unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      markRateKeyDirty(utilityId);
    }
    setDrafts((prev) => {
      const current = prev[utilityId] || {
        unitCost: '',
        consumption: '',
        operatingHours: '',
        cost: '',
        note: '',
      };
      const nextRow: RowDraft = { ...current, [field]: cleanVal };

      if (field === 'unitCost') {
        const rate = Number(cleanVal);
        const cons = Number(current.consumption);
        if (
          cleanVal.trim() !== '' &&
          current.consumption.trim() !== '' &&
          Number.isFinite(rate) &&
          rate >= 0 &&
          Number.isFinite(cons) &&
          cons >= 0
        ) {
          nextRow.cost = formatCalcValue(cons * rate, 2);
        }
      } else if (field === 'consumption') {
        const cons = Number(cleanVal);
        const rate = Number(current.unitCost);
        if (cleanVal.trim() === '') {
          nextRow.cost = '';
        } else if (
          current.unitCost.trim() !== '' &&
          Number.isFinite(cons) &&
          cons >= 0 &&
          Number.isFinite(rate) &&
          rate >= 0
        ) {
          nextRow.cost = formatCalcValue(cons * rate, 2);
        }
      } else if (field === 'cost') {
        const costVal = Number(cleanVal);
        const cons = Number(current.consumption);
        if (
          cleanVal.trim() !== '' &&
          current.consumption.trim() !== '' &&
          Number.isFinite(costVal) &&
          costVal >= 0 &&
          Number.isFinite(cons) &&
          cons > 0
        ) {
          nextRow.unitCost = formatCalcValue(costVal / cons, 4);
        }
      }

      return { ...prev, [utilityId]: nextRow };
    });
  };

  const handleGridFieldChange = (
    slotKey: string,
    field: keyof GridDraftRow,
    value: string
  ) => {
    if (!unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      return;
    }
    const cleanVal = sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGridDirty(true);
    if (unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      const slot = gridSlots.find((s) => s.key === slotKey);
      if (slot) markRateKeyDirty(slot.rateUtilityId);
    }
    setGridDrafts((prev) => {
      const current = prev[slotKey] || {
        unitCost: '',
        kwh: '',
        operatingHours: '',
        cost: '',
      };
      const nextRow: GridDraftRow = { ...current, [field]: cleanVal };

      if (field === 'unitCost') {
        const rate = Number(cleanVal);
        const kwh = Number(current.kwh);
        if (
          cleanVal.trim() !== '' &&
          current.kwh.trim() !== '' &&
          Number.isFinite(rate) &&
          rate >= 0 &&
          Number.isFinite(kwh) &&
          kwh >= 0
        ) {
          nextRow.cost = formatCalcValue(kwh * rate, 2);
        }
      } else if (field === 'kwh') {
        const kwh = Number(cleanVal);
        const rate = Number(current.unitCost);
        if (cleanVal.trim() === '') {
          nextRow.cost = '';
        } else if (
          current.unitCost.trim() !== '' &&
          Number.isFinite(kwh) &&
          kwh >= 0 &&
          Number.isFinite(rate) &&
          rate >= 0
        ) {
          nextRow.cost = formatCalcValue(kwh * rate, 2);
        }
      } else if (field === 'cost') {
        const costVal = Number(cleanVal);
        const kwh = Number(current.kwh);
        if (
          cleanVal.trim() !== '' &&
          current.kwh.trim() !== '' &&
          Number.isFinite(costVal) &&
          costVal >= 0 &&
          Number.isFinite(kwh) &&
          kwh > 0
        ) {
          nextRow.unitCost = formatCalcValue(costVal / kwh, 4);
        }
      }

      return { ...prev, [slotKey]: nextRow };
    });
  };

  const handleGenUnitChange = (
    index: number,
    field: 'operatingHours' | 'kwh' | 'fuelQty' | 'fuelUnitCost' | 'fuelCost',
    value: string
  ) => {
    if (
      !unitCostUnlocked &&
      (field === 'fuelUnitCost' || field === 'fuelCost')
    ) {
      return;
    }
    const cleanVal = sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);
    if (unitCostUnlocked && (field === 'fuelUnitCost' || field === 'fuelCost')) {
      const targetGen = genDraft.generators[index];
      if (targetGen) {
        const pMode: SingleDeviceFuelMode = isMultiFuelMode(targetGen.fuelMode)
          ? normalizeSingleFuelMode(targetGen.primaryFuelMode, targetGen.fuelUnit)
          : normalizeSingleFuelMode(targetGen.fuelMode, targetGen.fuelUnit);
        markRateKeyDirty(genDeviceRateId(targetGen.deviceId, targetGen.fuelUnit, pMode));
      }
    }
    setGenDraft((prev) => {
      const list = [...prev.generators];
      const cur = list[index];
      if (!cur) return prev;
      const nextUnit: GenUnitDraft = { ...cur, [field]: cleanVal };

      if (field === 'fuelUnitCost') {
        const r = Number(cleanVal);
        const q = Number(cur.fuelQty);
        if (
          cleanVal.trim() !== '' &&
          cur.fuelQty.trim() !== '' &&
          Number.isFinite(r) &&
          r >= 0 &&
          Number.isFinite(q) &&
          q >= 0
        ) {
          nextUnit.fuelCost = formatCalcValue(q * r, 2);
        }
      } else if (field === 'fuelQty') {
        const q = Number(cleanVal);
        const r = Number(cur.fuelUnitCost);
        if (cleanVal.trim() === '') {
          nextUnit.fuelCost = '';
        } else if (
          cur.fuelUnitCost.trim() !== '' &&
          Number.isFinite(q) &&
          q >= 0 &&
          Number.isFinite(r) &&
          r >= 0
        ) {
          nextUnit.fuelCost = formatCalcValue(q * r, 2);
        }
      } else if (field === 'fuelCost') {
        const c = Number(cleanVal);
        const q = Number(cur.fuelQty);
        if (
          cleanVal.trim() !== '' &&
          cur.fuelQty.trim() !== '' &&
          Number.isFinite(c) &&
          c >= 0 &&
          Number.isFinite(q) &&
          q > 0
        ) {
          nextUnit.fuelUnitCost = formatCalcValue(c / q, 4);
        }
      }

      list[index] = nextUnit;
      return { ...prev, generators: list };
    });
  };

  const handleBoilerUnitChange = (
    index: number,
    field: 'operatingHours' | 'steamKg' | 'fuelQty' | 'fuelUnitCost' | 'fuelCost',
    value: string
  ) => {
    if (
      !unitCostUnlocked &&
      (field === 'fuelUnitCost' || field === 'fuelCost')
    ) {
      return;
    }
    const cleanVal = sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);
    if (unitCostUnlocked && (field === 'fuelUnitCost' || field === 'fuelCost')) {
      const targetBoiler = genDraft.boilers[index];
      if (targetBoiler) {
        const pMode: SingleDeviceFuelMode = isMultiFuelMode(targetBoiler.fuelMode)
          ? normalizeSingleFuelMode(targetBoiler.primaryFuelMode, targetBoiler.fuelUnit)
          : normalizeSingleFuelMode(targetBoiler.fuelMode, targetBoiler.fuelUnit);
        markRateKeyDirty(
          boilerDeviceRateId(targetBoiler.deviceId, targetBoiler.fuelUnit, pMode)
        );
      }
    }
    setGenDraft((prev) => {
      const list = [...prev.boilers];
      const cur = list[index];
      if (!cur) return prev;
      const nextUnit: BoilerUnitDraft = { ...cur, [field]: cleanVal };

      if (field === 'fuelUnitCost') {
        const r = Number(cleanVal);
        const q = Number(cur.fuelQty);
        if (
          cleanVal.trim() !== '' &&
          cur.fuelQty.trim() !== '' &&
          Number.isFinite(r) &&
          r >= 0 &&
          Number.isFinite(q) &&
          q >= 0
        ) {
          nextUnit.fuelCost = formatCalcValue(q * r, 2);
        }
      } else if (field === 'fuelQty') {
        const q = Number(cleanVal);
        const r = Number(cur.fuelUnitCost);
        if (cleanVal.trim() === '') {
          nextUnit.fuelCost = '';
        } else if (
          cur.fuelUnitCost.trim() !== '' &&
          Number.isFinite(q) &&
          q >= 0 &&
          Number.isFinite(r) &&
          r >= 0
        ) {
          nextUnit.fuelCost = formatCalcValue(q * r, 2);
        }
      } else if (field === 'fuelCost') {
        const c = Number(cleanVal);
        const q = Number(cur.fuelQty);
        if (
          cleanVal.trim() !== '' &&
          cur.fuelQty.trim() !== '' &&
          Number.isFinite(c) &&
          c >= 0 &&
          Number.isFinite(q) &&
          q > 0
        ) {
          nextUnit.fuelUnitCost = formatCalcValue(c / q, 4);
        }
      }

      list[index] = nextUnit;
      return { ...prev, boilers: list };
    });
  };

  const handleDeviceExtraFuelChange = (
    kind: 'boilers' | 'generators',
    unitIdx: number,
    extraIdx: number,
    field: 'fuelMode' | 'fuelUnit' | 'fuelName' | 'qty' | 'unitCost' | 'cost',
    value: string
  ) => {
    if (!isAdmin && (field === 'fuelMode' || field === 'fuelUnit' || field === 'fuelName')) {
      return;
    }
    if (!unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      return;
    }
    const cleanVal =
      field === 'fuelMode' || field === 'fuelUnit' || field === 'fuelName'
        ? value
        : sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);

    if (unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      const target = genDraft[kind][unitIdx];
      const leg = target?.extraFuels?.[extraIdx];
      if (target && leg) {
        const rateKey =
          kind === 'boilers'
            ? boilerExtraRateId(target.deviceId, extraIdx, leg.fuelUnit, leg.fuelMode)
            : genExtraRateId(target.deviceId, extraIdx, leg.fuelUnit, leg.fuelMode);
        markRateKeyDirty(rateKey);
      }
    }

    setGenDraft((prev) => {
      const list = [...prev[kind]];
      const cur = list[unitIdx];
      if (!cur) return prev;
      const extras = [...cur.extraFuels];
      const curEx = extras[extraIdx];
      if (!curEx) return prev;

      const nextEx: DeviceFuelDraft = { ...curEx };
      if (field === 'fuelMode') {
        const nextMode = cleanVal as SingleDeviceFuelMode;
        const opt = SINGLE_FUEL_OPTIONS.find((o) => o.mode === nextMode);
        const nextUnit = opt?.defaultUnit || defaultUnitForFuelMode(nextMode);
        nextEx.fuelMode = nextMode;
        nextEx.fuelUnit = nextUnit;
        if (nextMode !== 'solid') {
          nextEx.fuelName = undefined;
        }
        const rateLookup =
          kind === 'boilers'
            ? resolveRateForDate(
                boilerExtraRateId(cur.deviceId, extraIdx, nextUnit, nextMode)
              )
            : resolveRateForDate(
                genExtraRateId(cur.deviceId, extraIdx, nextUnit, nextMode)
              );
        if (rateLookup !== null) {
          nextEx.unitCost = formatCalcValue(rateLookup.unitCost, 4);
          const q = Number(nextEx.qty);
          if (nextEx.qty.trim() !== '' && Number.isFinite(q) && q >= 0) {
            nextEx.cost = formatCalcValue(q * rateLookup.unitCost, 2);
          }
        }
      } else if (field === 'fuelUnit') {
        nextEx.fuelUnit = cleanVal;
      } else if (field === 'fuelName') {
        nextEx.fuelName = cleanVal.slice(0, 40);
      } else if (field === 'unitCost') {
        nextEx.unitCost = cleanVal;
        const r = Number(cleanVal);
        const q = Number(curEx.qty);
        if (
          cleanVal.trim() !== '' &&
          curEx.qty.trim() !== '' &&
          Number.isFinite(r) &&
          r >= 0 &&
          Number.isFinite(q) &&
          q >= 0
        ) {
          nextEx.cost = formatCalcValue(q * r, 2);
        }
      } else if (field === 'qty') {
        nextEx.qty = cleanVal;
        const q = Number(cleanVal);
        const r = Number(curEx.unitCost);
        if (cleanVal.trim() === '') {
          nextEx.cost = '';
        } else if (
          curEx.unitCost.trim() !== '' &&
          Number.isFinite(q) &&
          q >= 0 &&
          Number.isFinite(r) &&
          r >= 0
        ) {
          nextEx.cost = formatCalcValue(q * r, 2);
        }
      } else if (field === 'cost') {
        nextEx.cost = cleanVal;
        const c = Number(cleanVal);
        const q = Number(curEx.qty);
        if (
          cleanVal.trim() !== '' &&
          curEx.qty.trim() !== '' &&
          Number.isFinite(c) &&
          c >= 0 &&
          Number.isFinite(q) &&
          q > 0
        ) {
          nextEx.unitCost = formatCalcValue(c / q, 4);
        }
      }

      extras[extraIdx] = nextEx;
      if (kind === 'boilers') {
        const nextBoilers = [...prev.boilers];
        nextBoilers[unitIdx] = { ...(cur as BoilerUnitDraft), extraFuels: extras };
        return { ...prev, boilers: nextBoilers };
      }
      const nextGens = [...prev.generators];
      nextGens[unitIdx] = { ...(cur as GenUnitDraft), extraFuels: extras };
      return { ...prev, generators: nextGens };
    });
  };

  const handleAddDeviceExtraFuel = (
    kind: 'boilers' | 'generators',
    unitIdx: number
  ) => {
    if (!isAdmin) return;
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);

    setGenDraft((prev) => {
      const cur = prev[kind][unitIdx];
      if (!cur || cur.extraFuels.length >= 5) return prev;
      const pMode: SingleDeviceFuelMode = isMultiFuelMode(cur.fuelMode)
        ? normalizeSingleFuelMode(cur.primaryFuelMode, cur.fuelUnit)
        : normalizeSingleFuelMode(cur.fuelMode, cur.fuelUnit);
      const used = new Set<SingleDeviceFuelMode>([
        pMode,
        ...cur.extraFuels.map((e) => e.fuelMode),
      ]);
      const pool =
        kind === 'generators'
          ? SINGLE_FUEL_OPTIONS.filter((o) => o.mode !== 'electric')
          : SINGLE_FUEL_OPTIONS;
      const nextOpt = pool.find((o) => !used.has(o.mode)) || pool[0];
      const nextExIdx = cur.extraFuels.length;
      const rateLookup =
        kind === 'boilers'
          ? resolveRateForDate(
              boilerExtraRateId(cur.deviceId, nextExIdx, nextOpt.defaultUnit, nextOpt.mode)
            )
          : resolveRateForDate(
              genExtraRateId(cur.deviceId, nextExIdx, nextOpt.defaultUnit, nextOpt.mode)
            );
      const nextExtra: DeviceFuelDraft = {
        fuelMode: nextOpt.mode,
        fuelUnit: nextOpt.defaultUnit,
        qty: '',
        unitCost: rateLookup !== null ? formatCalcValue(rateLookup.unitCost, 4) : '',
        cost: '',
      };

      const nextExtras = [...cur.extraFuels, nextExtra];
      if (kind === 'boilers') {
        const nextBoilers = [...prev.boilers];
        nextBoilers[unitIdx] = {
          ...(cur as BoilerUnitDraft),
          fuelMode: 'multi',
          primaryFuelMode: pMode,
          extraFuels: nextExtras,
        };
        return { ...prev, boilers: nextBoilers };
      }
      const nextGens = [...prev.generators];
      nextGens[unitIdx] = {
        ...(cur as GenUnitDraft),
        fuelMode: 'multi',
        primaryFuelMode: pMode,
        extraFuels: nextExtras,
      };
      return { ...prev, generators: nextGens };
    });
  };

  const handleRemoveDeviceExtraFuel = (
    kind: 'boilers' | 'generators',
    unitIdx: number,
    extraIdx: number
  ) => {
    if (!isAdmin) return;
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);

    setGenDraft((prev) => {
      const cur = prev[kind][unitIdx];
      if (!cur) return prev;
      const nextExtras = cur.extraFuels.filter((_, i) => i !== extraIdx);
      if (kind === 'boilers') {
        const nextBoilers = [...prev.boilers];
        nextBoilers[unitIdx] = {
          ...(cur as BoilerUnitDraft),
          extraFuels: nextExtras,
        };
        return { ...prev, boilers: nextBoilers };
      }
      const nextGens = [...prev.generators];
      nextGens[unitIdx] = {
        ...(cur as GenUnitDraft),
        extraFuels: nextExtras,
      };
      return { ...prev, generators: nextGens };
    });
  };

  const handleWaterPumpChange = (
    index: number,
    field: 'operatingHours' | 'consumption' | 'unitCost' | 'cost',
    value: string
  ) => {
    if (!unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      return;
    }
    const cleanVal = sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);
    if (unitCostUnlocked && (field === 'unitCost' || field === 'cost')) {
      const targetPump = genDraft.waterPumps[index];
      if (targetPump) {
        markRateKeyDirty(waterPumpRateId(targetPump.deviceId, targetPump.unit));
      }
    }
    setGenDraft((prev) => {
      const list = [...prev.waterPumps];
      const cur = list[index];
      if (!cur) return prev;
      const nextPump: WaterPumpUnitDraft = { ...cur, [field]: cleanVal };

      if (field === 'unitCost') {
        const r = Number(cleanVal);
        const c = Number(cur.consumption);
        if (
          cleanVal.trim() !== '' &&
          cur.consumption.trim() !== '' &&
          Number.isFinite(r) &&
          r >= 0 &&
          Number.isFinite(c) &&
          c >= 0
        ) {
          nextPump.cost = formatCalcValue(c * r, 2);
        }
      } else if (field === 'consumption') {
        const c = Number(cleanVal);
        const r = Number(cur.unitCost);
        if (cleanVal.trim() === '') {
          nextPump.cost = '';
        } else if (
          cur.unitCost.trim() !== '' &&
          Number.isFinite(c) &&
          c >= 0 &&
          Number.isFinite(r) &&
          r >= 0
        ) {
          nextPump.cost = formatCalcValue(c * r, 2);
        }
      } else if (field === 'cost') {
        const costVal = Number(cleanVal);
        const c = Number(cur.consumption);
        if (
          cleanVal.trim() !== '' &&
          cur.consumption.trim() !== '' &&
          Number.isFinite(costVal) &&
          costVal >= 0 &&
          Number.isFinite(c) &&
          c > 0
        ) {
          nextPump.unitCost = formatCalcValue(costVal / c, 4);
        }
      }

      list[index] = nextPump;
      return { ...prev, waterPumps: list };
    });
  };

  const handleSolarUnitChange = (
    index: number,
    field: 'operatingHours' | 'kwh' | 'unitCost' | 'savings',
    value: string
  ) => {
    if ((field === 'savings' || field === 'unitCost') && !unitCostUnlocked) {
      return;
    }
    const cleanVal = sanitizeNumericInput(value);
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setFeedback(null);
    setGenDirty(true);
    if (unitCostUnlocked && (field === 'unitCost' || field === 'savings')) {
      const targetSolar = genDraft.solarUnits[index];
      if (targetSolar) {
        markRateKeyDirty(solarDeviceRateId(targetSolar.deviceId));
      }
    }
    setGenDraft((prev) => {
      const list = [...prev.solarUnits];
      const cur = list[index];
      if (!cur) return prev;
      const nextUnit: SolarUnitDraft = { ...cur, [field]: cleanVal };

      if (field === 'kwh') {
        const k = Number(cleanVal);
        const rate =
          cur.unitCost.trim() !== '' ? Number(cur.unitCost) : activeElectricityRate;
        if (cleanVal.trim() === '') {
          nextUnit.savings = '';
        } else if (Number.isFinite(rate) && rate > 0 && Number.isFinite(k) && k >= 0) {
          nextUnit.savings = formatCalcValue(k * rate, 2);
          if (cur.unitCost.trim() === '' && activeElectricityRate > 0) {
            nextUnit.unitCost = formatCalcValue(activeElectricityRate, 4);
          }
        }
      } else if (field === 'unitCost') {
        const r = Number(cleanVal);
        const k = Number(cur.kwh);
        if (
          cleanVal.trim() !== '' &&
          cur.kwh.trim() !== '' &&
          Number.isFinite(r) &&
          r >= 0 &&
          Number.isFinite(k) &&
          k >= 0
        ) {
          nextUnit.savings = formatCalcValue(k * r, 2);
        }
      } else if (field === 'savings') {
        const sav = Number(cleanVal);
        const k = Number(cur.kwh);
        if (
          cleanVal.trim() !== '' &&
          cur.kwh.trim() !== '' &&
          Number.isFinite(sav) &&
          sav >= 0 &&
          Number.isFinite(k) &&
          k > 0
        ) {
          nextUnit.unitCost = formatCalcValue(sav / k, 4);
        }
      }

      list[index] = nextUnit;
      return { ...prev, solarUnits: list };
    });
  };

  const handleOpenUnlockModal = () => {
    setUnlockPassword('');
    setShowUnlockPassword(false);
    setUnlockError(null);
    setUnlockModalOpen(true);
  };

  const handleVerifyPasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockPassword.trim()) {
      setUnlockError('Please enter your account password to unlock Unit Rate.');
      return;
    }
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await verifyCurrentUserPassword(unlockPassword);
      setUnitCostUnlocked(true);
      setUnlockModalOpen(false);
      setUnlockPassword('');
      setFeedback({
        type: 'success',
        text: 'Unit Rates unlocked. Edit rates and click Save to lock again.',
      });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/wrong-password' ||
        code === 'auth/invalid-credential' ||
        code === 'auth/invalid-login-credentials'
      ) {
        setUnlockError('Incorrect password. Please try again.');
      } else if (code === 'auth/too-many-requests') {
        setUnlockError('Too many attempts. Please wait a moment and try again.');
      } else {
        setUnlockError(
          err instanceof Error ? err.message : 'Password verification failed.'
        );
      }
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleResetForm = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    clearStoredDraft(user?.uid, selectedCompany, selectedDate);
    setAutoSaveMsg(null);
    setFeedback(null);
    setDirtyUtilIds(new Set());
    setDirtyRateKeys(new Set());
    setRateChangeScope('fromDate');
    setGridDirty(false);
    setGenDirty(false);
    const next: Record<string, RowDraft> = {};
    for (const util of utilities) {
      next[util.id] = buildDraftRow(util.id);
    }
    setDrafts(next);
    setGridDrafts(buildGridDrafts());
    setGenDraft(buildGenerationDraft());
  };

  const handleCopyPreviousDay = () => {
    if (!previousLoggedDay) return;
    setFeedback(null);
    const prevByUtil = new Map<string, UtilityEntry>();
    for (const item of entries) {
      if (item.company === selectedCompany && item.date === previousLoggedDay) {
        prevByUtil.set(item.utilityId, item);
      }
    }
    if (prevByUtil.size === 0) return;

    const touched = new Set<string>();
    setDrafts((prev) => {
      const next = { ...prev };
      for (const util of formStandardUtilities) {
        const source = prevByUtil.get(util.id);
        if (!source) continue;
        touched.add(util.id);
        const savedRate = resolveRateForDate(util.id);
        const fixedRateStr =
          savedRate !== null
            ? formatCalcValue(savedRate.unitCost, 4)
            : prev[util.id]?.unitCost || '';
        const sourceRateStr =
          typeof source.unitCost === 'number' && Number.isFinite(source.unitCost)
            ? formatCalcValue(source.unitCost, 4)
            : source.consumption > 0
            ? formatCalcValue(source.cost / source.consumption, 4)
            : fixedRateStr;
        const derivedRate =
          !unitCostUnlocked && fixedRateStr !== '' ? fixedRateStr : sourceRateStr;
        const resolvedRateNum = Number(derivedRate);
        const computedCost =
          !unitCostUnlocked &&
          derivedRate !== '' &&
          Number.isFinite(resolvedRateNum) &&
          resolvedRateNum >= 0
            ? formatCalcValue(source.consumption * resolvedRateNum, 2)
            : String(source.cost);
        next[util.id] = {
          unitCost: derivedRate,
          consumption: String(source.consumption),
          operatingHours:
            (source.operatingHours ?? 0) > 0 ? String(source.operatingHours) : '',
          cost: computedCost,
          note: source.note,
        };
      }
      return next;
    });
    editVersionRef.current += 1;
    setAutoSaveMsg(null);
    setDirtyUtilIds(touched);
    setFeedback({
      type: 'success',
      text: `Copied readings from ${formatDate(previousLoggedDay)}. Auto-saving...`,
    });
  };

  interface SaveSnapshot {
    selectedDate: string;
    selectedCompany: string;
    selectedMonth: string;
    drafts: Record<string, RowDraft>;
    gridDrafts: Record<string, GridDraftRow>;
    genDraft: UnifiedGenDraft;
    formStandardUtilities: typeof formStandardUtilities;
    existingMap: Map<string, UtilityEntry>;
    duplicateUtilEntriesMap: Map<string, UtilityEntry[]>;
    existingGeneration: GenerationEntry | null;
    duplicateGenEntries: GenerationEntry[];
    unitCostUnlocked: boolean;
    rateChangeScope: 'fromDate' | 'singleDay';
    dirtyRateKeys: Set<string>;
    effectiveUnitRates: UserUnitRate[];
    companyRates: UserUnitRate[];
    userUnitRates: UserUnitRate[];
    showGridSection: boolean;
    gridSlots: GridSlot[];
    electricityUtility: (typeof utilities)[number] | null;
    showWaterPumpSection: boolean;
    waterUtility: (typeof utilities)[number] | null;
    plantSetup: typeof plantSetup;
    activeElectricityRate: number;
    versionAtStart: number;
  }

  const captureSnapshot = useCallback((): SaveSnapshot => {
    const clonedDrafts: Record<string, RowDraft> = {};
    for (const [k, v] of Object.entries(drafts)) {
      clonedDrafts[k] = { ...v };
    }
    const clonedGrid: Record<string, GridDraftRow> = {};
    for (const [k, v] of Object.entries(gridDrafts)) {
      clonedGrid[k] = { ...v };
    }
    const clonedGen: UnifiedGenDraft = {
      boilers: genDraft.boilers.map((b) => ({
        ...b,
        extraFuels: b.extraFuels.map((ex) => ({ ...ex })),
      })),
      generators: genDraft.generators.map((g) => ({
        ...g,
        extraFuels: g.extraFuels.map((ex) => ({ ...ex })),
      })),
      solarUnits: genDraft.solarUnits.map((s) => ({ ...s })),
      waterPumps: genDraft.waterPumps.map((w) => ({ ...w })),
      note: genDraft.note,
    };
    return {
      selectedDate,
      selectedCompany,
      selectedMonth,
      drafts: clonedDrafts,
      gridDrafts: clonedGrid,
      genDraft: clonedGen,
      formStandardUtilities,
      existingMap: new Map(existingMap),
      duplicateUtilEntriesMap: new Map(duplicateUtilEntriesMap),
      existingGeneration,
      duplicateGenEntries: [...duplicateGenEntries],
      unitCostUnlocked,
      rateChangeScope,
      dirtyRateKeys: new Set(dirtyRateKeys),
      effectiveUnitRates,
      companyRates,
      userUnitRates,
      showGridSection,
      gridSlots,
      electricityUtility,
      showWaterPumpSection,
      waterUtility,
      plantSetup,
      activeElectricityRate,
      versionAtStart: editVersionRef.current,
    };
  }, [
    selectedDate,
    selectedCompany,
    selectedMonth,
    drafts,
    gridDrafts,
    genDraft,
    formStandardUtilities,
    existingMap,
    duplicateUtilEntriesMap,
    existingGeneration,
    duplicateGenEntries,
    unitCostUnlocked,
    rateChangeScope,
    dirtyRateKeys,
    effectiveUnitRates,
    companyRates,
    userUnitRates,
    showGridSection,
    gridSlots,
    electricityUtility,
    showWaterPumpSection,
    waterUtility,
    plantSetup,
    activeElectricityRate,
  ]);

  // Single Unified Atomic Save (supports both auto-save and manual submit)
  const performSave = useCallback(
    async (snap: SaveSnapshot, options: { auto: boolean }) => {
      const { auto } = options;
      if (!user || !profile || !snap.selectedCompany || !snap.selectedDate) return;
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(snap.selectedDate) ||
        snap.selectedDate > todayISO
      ) {
        if (!auto) {
          setFeedback({
            type: 'error',
            text: 'Please choose a valid date on or before today.',
          });
        }
        return;
      }

      if (!auto) setFeedback(null);

      const rowsToSave = snap.formStandardUtilities.filter((util) => {
        const d = snap.drafts[util.id];
        if (!d) return false;
        return (
          d.consumption.trim() !== '' ||
          d.operatingHours.trim() !== '' ||
          d.cost.trim() !== '' ||
          d.note.trim() !== ''
        );
      });

      const rowsToDelete = snap.formStandardUtilities.filter((util) => {
        const d = snap.drafts[util.id];
        if (!d) return false;
        const isBlank =
          d.consumption.trim() === '' &&
          d.operatingHours.trim() === '' &&
          d.cost.trim() === '' &&
          d.note.trim() === '';
        return isBlank && snap.existingMap.has(util.id);
      });

      const ratesToPersist: Array<{
        rateDocId: string;
        utilId: string;
        rateVal: number;
        effectiveDate: string;
      }> = [];
      const queuedRateDocIds = new Set<string>();

      const reportValidationError = (msg: string) => {
        if (auto) {
          setAutoSaveMsg(msg);
        } else {
          setFeedback({ type: 'error', text: msg });
        }
      };

      const collectRate = (
        utilId: string,
        rateStr: string,
        qtyVal: number,
        costVal: number,
        label: string
      ): boolean => {
        const trimmed = rateStr.trim();
        let resolved: number | null = null;
        if (trimmed !== '') {
          const parsed = Number(trimmed);
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000000) {
            reportValidationError(
              `${label} unit rate must be between 0 and 10,000,000.`
            );
            return false;
          }
          resolved = parsed;
        } else if (qtyVal > 0 && costVal >= 0) {
          const computed = Number((costVal / qtyVal).toFixed(4));
          if (computed <= 10000000) resolved = computed;
        }

        // Only update the date-effective preset rate schedule when rates are unlocked,
        // scope is 'fromDate', and this specific rate was modified by the user.
        if (
          resolved !== null &&
          snap.unitCostUnlocked &&
          snap.rateChangeScope === 'fromDate' &&
          snap.dirtyRateKeys.has(utilId)
        ) {
          const targetEffDate = normalizeEffectiveDate(snap.selectedDate);

          // Preserve any legacy pre-existing baseline rate at '0000-00-00' in companyRates
          // so dates prior to targetEffDate retain their historical preset rate across all users.
          const hasPriorCompanyRate = snap.companyRates.some(
            (r) =>
              r.company === snap.selectedCompany &&
              r.utilityId === utilId &&
              normalizeEffectiveDate(r.effectiveDate) < targetEffDate
          );
          if (!hasPriorCompanyRate && targetEffDate > BASELINE_RATE_DATE) {
            const legacyPrior = snap.userUnitRates
              .filter(
                (r) =>
                  r.company === snap.selectedCompany &&
                  r.utilityId === utilId &&
                  normalizeEffectiveDate(r.effectiveDate) < targetEffDate
              )
              .sort((a, b) =>
                normalizeEffectiveDate(b.effectiveDate).localeCompare(
                  normalizeEffectiveDate(a.effectiveDate)
                )
              )[0];
            if (legacyPrior) {
              const legacyEffDate = normalizeEffectiveDate(legacyPrior.effectiveDate);
              const legacyDocId = getRateScheduleDocId(
                'crate',
                snap.selectedCompany,
                utilId,
                legacyEffDate
              );
              if (!queuedRateDocIds.has(legacyDocId)) {
                queuedRateDocIds.add(legacyDocId);
                ratesToPersist.push({
                  rateDocId: legacyDocId,
                  utilId,
                  rateVal: Math.min(
                    10000000,
                    Math.max(0, Number(legacyPrior.unitCost.toFixed(4)))
                  ),
                  effectiveDate: legacyEffDate,
                });
              }
            }
          }

          const targetDocId = getRateScheduleDocId(
            'crate',
            snap.selectedCompany,
            utilId,
            targetEffDate
          );
          if (!queuedRateDocIds.has(targetDocId)) {
            queuedRateDocIds.add(targetDocId);
            ratesToPersist.push({
              rateDocId: targetDocId,
              utilId,
              rateVal: resolved,
              effectiveDate: targetEffDate,
            });
          }
        }
        return true;
      };

      for (const util of snap.formStandardUtilities) {
        const d = snap.drafts[util.id];
        if (!d) continue;
        const consVal = d.consumption.trim() === '' ? 0 : Number(d.consumption);
        const costVal = d.cost.trim() === '' ? 0 : Number(d.cost);
        if (
          !collectRate(
            util.id,
            d.unitCost,
            d.consumption.trim() !== '' ? consVal : 0,
            d.cost.trim() !== '' ? costVal : 0,
            util.name
          )
        ) {
          return;
        }
      }

      const gridBreakdownRows: GridProviderReading[] = [];
      let hasGridInput = false;

      if (snap.showGridSection) {
        for (const slot of snap.gridSlots) {
          const gd = snap.gridDrafts[slot.key] || {
            unitCost: '',
            kwh: '',
            operatingHours: '',
            cost: '',
          };
          const kwhVal = gd.kwh.trim() === '' ? 0 : Number(gd.kwh);
          const hrsVal = gd.operatingHours.trim() === '' ? 0 : Number(gd.operatingHours);
          const costVal = gd.cost.trim() === '' ? 0 : Number(gd.cost);

          if (!Number.isFinite(kwhVal) || kwhVal < 0 || kwhVal > 1000000000) {
            reportValidationError(
              `${slot.label} kWh must be between 0 and 1,000,000,000.`
            );
            return;
          }
          if (!Number.isFinite(hrsVal) || hrsVal < 0 || hrsVal > 24) {
            reportValidationError(
              `${slot.label} operating hours must be between 0 and 24.`
            );
            return;
          }
          if (!Number.isFinite(costVal) || costVal < 0 || costVal > 100000000000) {
            reportValidationError(
              `${slot.label} cost must be between 0 and 100,000,000,000.`
            );
            return;
          }
          if (
            !collectRate(
              slot.rateUtilityId,
              gd.unitCost,
              kwhVal,
              costVal,
              slot.label
            )
          ) {
            return;
          }

          if (
            gd.kwh.trim() !== '' ||
            gd.operatingHours.trim() !== '' ||
            gd.cost.trim() !== ''
          ) {
            hasGridInput = true;
            gridBreakdownRows.push({
              provider: slot.provider,
              tariff: slot.tariff,
              kwh: kwhVal,
              operatingHours: hrsVal,
              unitCost: Number(gd.unitCost) || (kwhVal > 0 ? costVal / kwhVal : 0),
              cost: costVal,
            });
          }
        }
      }

      const snapGridTotalKwh = gridBreakdownRows.reduce((s, r) => s + r.kwh, 0);
      const snapGridTotalCost = gridBreakdownRows.reduce((s, r) => s + r.cost, 0);
      const snapGridTotalHours = Math.min(
        24,
        gridBreakdownRows.reduce((s, r) => s + (r.operatingHours || 0), 0)
      );

      for (const util of rowsToSave) {
        const d = snap.drafts[util.id];
        const consumption = d.consumption.trim() === '' ? 0 : Number(d.consumption);
        const hrs = d.operatingHours.trim() === '' ? 0 : Number(d.operatingHours);
        const cost = d.cost.trim() === '' ? 0 : Number(d.cost);
        if (
          !Number.isFinite(consumption) ||
          consumption < 0 ||
          consumption > 1000000000
        ) {
          reportValidationError(
            `${util.name} consumption must be between 0 and 1,000,000,000.`
          );
          return;
        }
        if (!Number.isFinite(hrs) || hrs < 0 || hrs > 24) {
          reportValidationError(
            `${util.name} operating hours must be between 0 and 24.`
          );
          return;
        }
        if (!Number.isFinite(cost) || cost < 0 || cost > 100000000000) {
          reportValidationError(
            `${util.name} cost must be between 0 and 100,000,000,000.`
          );
          return;
        }
      }

      const parseVal = (raw: string, max: number, label: string): number | null => {
        if (raw.trim() === '') return 0;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > max) {
          reportValidationError(
            `${label} must be between 0 and ${formatNumber(max, 0)}.`
          );
          return null;
        }
        return n;
      };

      const boilerUnitPayload: BoilerUnitReading[] = [];
      const boilerLegacyArray: number[] = [];
      let steamKg = 0;
      let boilerFuelQty = 0;
      let boilerFuelCost = 0;
      let boilerOperatingHours = 0;

      for (let i = 0; i < snap.genDraft.boilers.length; i++) {
        const b = snap.genDraft.boilers[i];
        const bLabel = b.deviceName || `Boiler #${i + 1}`;
        const hasExtra = b.extraFuels.length > 0 || isMultiFuelMode(b.fuelMode);
        const pMode: SingleDeviceFuelMode = hasExtra
          ? normalizeSingleFuelMode(b.primaryFuelMode, b.fuelUnit)
          : normalizeSingleFuelMode(b.fuelMode, b.fuelUnit);

        const bHrs = parseVal(b.operatingHours, 24, `${bLabel} operating hours`);
        const sVal = parseVal(b.steamKg, 1000000000, `${bLabel} steam`);
        const qVal = parseVal(b.fuelQty, 1000000000, `${bLabel} fuel qty`);
        const cVal = parseVal(b.fuelCost, 100000000000, `${bLabel} fuel cost`);
        if (bHrs === null || sVal === null || qVal === null || cVal === null) return;

        if (
          !collectRate(
            boilerDeviceRateId(b.deviceId, b.fuelUnit, pMode),
            b.fuelUnitCost,
            qVal,
            cVal,
            `${bLabel} fuel`
          )
        ) {
          return;
        }

        const resolvedRate =
          Number(b.fuelUnitCost) || (qVal > 0 ? Number((cVal / qVal).toFixed(4)) : 0);

        const extraFuelReadings: DeviceFuelReading[] = [];
        let extraQtySum = 0;
        let extraCostSum = 0;

        for (let exIdx = 0; exIdx < b.extraFuels.length; exIdx++) {
          const ex = b.extraFuels[exIdx];
          const exLabel = `${bLabel} fuel ${exIdx + 2}`;
          const eq = parseVal(ex.qty, 1000000000, `${exLabel} qty`);
          const ec = parseVal(ex.cost, 100000000000, `${exLabel} cost`);
          if (eq === null || ec === null) return;
          if (
            !collectRate(
              boilerExtraRateId(b.deviceId, exIdx, ex.fuelUnit, ex.fuelMode),
              ex.unitCost,
              eq,
              ec,
              exLabel
            )
          ) {
            return;
          }
          const resolvedExRate =
            Number(ex.unitCost) || (eq > 0 ? Number((ec / eq).toFixed(4)) : 0);
          const cleanExFuelName =
            ex.fuelMode === 'solid' ? sanitizeCustomFuelName(ex.fuelName) : undefined;
          extraFuelReadings.push({
            fuelMode: ex.fuelMode,
            fuelUnit: (ex.fuelUnit.trim() || defaultUnitForFuelMode(ex.fuelMode)).slice(0, 16),
            ...(cleanExFuelName ? { fuelName: cleanExFuelName } : {}),
            qty: eq,
            unitCost: resolvedExRate,
            cost: ec,
          });
          extraQtySum += eq;
          extraCostSum += ec;
        }

        const firstEx = extraFuelReadings[0];
        const unitTotalFuelCost = cVal + extraCostSum;
        const cleanPrimaryFuelName =
          pMode === 'solid' ? sanitizeCustomFuelName(b.fuelName) : undefined;
        boilerLegacyArray.push(sVal);
        boilerUnitPayload.push({
          unitIndex: i + 1,
          deviceId: b.deviceId,
          deviceName: bLabel.slice(0, 80),
          fuelMode: extraFuelReadings.length > 0 ? 'multi' : pMode,
          ...(cleanPrimaryFuelName ? { fuelName: cleanPrimaryFuelName } : {}),
          ...(extraFuelReadings.length > 0
            ? {
                primaryFuelMode: pMode,
                secondaryFuelMode: firstEx.fuelMode,
                secondaryFuelQty: firstEx.qty,
                secondaryFuelUnit: firstEx.fuelUnit,
                secondaryFuelUnitCost: firstEx.unitCost,
                secondaryFuelCost: firstEx.cost,
                extraFuels: extraFuelReadings,
              }
            : {}),
          operatingHours: bHrs,
          steamKg: sVal,
          fuelQty: qVal,
          fuelUnit: (b.fuelUnit.trim() || 'm³').slice(0, 16),
          fuelUnitCost: resolvedRate,
          fuelCost: cVal,
          totalFuelCost: unitTotalFuelCost,
        });
        steamKg += sVal;
        boilerFuelQty += qVal + extraQtySum;
        boilerFuelCost += unitTotalFuelCost;
        boilerOperatingHours += bHrs;
      }

      const unifiedGenPayload: GeneratorUnitReading[] = [];
      const dieselUnitPayload: GeneratorUnitReading[] = [];
      const gasUnitPayload: GeneratorUnitReading[] = [];
      const dieselLegacyArray: number[] = [];
      const gasLegacyArray: number[] = [];
      let dieselGenKwh = 0;
      let dieselFuelQty = 0;
      let dieselFuelCost = 0;
      let gasGenKwh = 0;
      let gasFuelQty = 0;
      let gasFuelCost = 0;
      let generatorOperatingHours = 0;

      for (let i = 0; i < snap.genDraft.generators.length; i++) {
        const g = snap.genDraft.generators[i];
        const gLabel = g.deviceName || `Generator #${i + 1}`;
        const hasExtra = g.extraFuels.length > 0 || isMultiFuelMode(g.fuelMode);
        const pMode: SingleDeviceFuelMode = hasExtra
          ? normalizeSingleFuelMode(g.primaryFuelMode, g.fuelUnit)
          : normalizeSingleFuelMode(g.fuelMode, g.fuelUnit);

        const gHrs = parseVal(g.operatingHours, 24, `${gLabel} operating hours`);
        const kVal = parseVal(g.kwh, 1000000000, `${gLabel} kWh`);
        const qVal = parseVal(g.fuelQty, 1000000000, `${gLabel} fuel qty`);
        const cVal = parseVal(g.fuelCost, 100000000000, `${gLabel} fuel cost`);
        if (gHrs === null || kVal === null || qVal === null || cVal === null) return;

        if (
          !collectRate(
            genDeviceRateId(g.deviceId, g.fuelUnit, pMode),
            g.fuelUnitCost,
            qVal,
            cVal,
            `${gLabel} fuel`
          )
        ) {
          return;
        }

        const resolvedRate =
          Number(g.fuelUnitCost) || (qVal > 0 ? Number((cVal / qVal).toFixed(4)) : 0);

        const extraFuelReadings: DeviceFuelReading[] = [];
        let extraCostSum = 0;

        for (let exIdx = 0; exIdx < g.extraFuels.length; exIdx++) {
          const ex = g.extraFuels[exIdx];
          const exLabel = `${gLabel} fuel ${exIdx + 2}`;
          const eq = parseVal(ex.qty, 1000000000, `${exLabel} qty`);
          const ec = parseVal(ex.cost, 100000000000, `${exLabel} cost`);
          if (eq === null || ec === null) return;
          if (
            !collectRate(
              genExtraRateId(g.deviceId, exIdx, ex.fuelUnit, ex.fuelMode),
              ex.unitCost,
              eq,
              ec,
              exLabel
            )
          ) {
            return;
          }
          const resolvedExRate =
            Number(ex.unitCost) || (eq > 0 ? Number((ec / eq).toFixed(4)) : 0);
          const cleanExFuelName =
            ex.fuelMode === 'solid' ? sanitizeCustomFuelName(ex.fuelName) : undefined;
          extraFuelReadings.push({
            fuelMode: ex.fuelMode,
            fuelUnit: (ex.fuelUnit.trim() || defaultUnitForFuelMode(ex.fuelMode)).slice(0, 16),
            ...(cleanExFuelName ? { fuelName: cleanExFuelName } : {}),
            qty: eq,
            unitCost: resolvedExRate,
            cost: ec,
          });
          extraCostSum += ec;
        }

        const firstEx = extraFuelReadings[0];
        const unitTotalFuelCost = cVal + extraCostSum;
        const cleanPrimaryFuelName =
          pMode === 'solid' ? sanitizeCustomFuelName(g.fuelName) : undefined;
        const genReading: GeneratorUnitReading = {
          unitIndex: i + 1,
          deviceId: g.deviceId,
          deviceName: gLabel.slice(0, 80),
          fuelMode: extraFuelReadings.length > 0 ? 'multi' : pMode,
          ...(cleanPrimaryFuelName ? { fuelName: cleanPrimaryFuelName } : {}),
          ...(extraFuelReadings.length > 0
            ? {
                primaryFuelMode: pMode,
                secondaryFuelMode: firstEx.fuelMode,
                secondaryFuelQty: firstEx.qty,
                secondaryFuelUnit: firstEx.fuelUnit,
                secondaryFuelUnitCost: firstEx.unitCost,
                secondaryFuelCost: firstEx.cost,
                extraFuels: extraFuelReadings,
              }
            : {}),
          operatingHours: gHrs,
          kwh: kVal,
          fuelQty: qVal,
          fuelUnit: (g.fuelUnit.trim() || 'L').slice(0, 16),
          fuelUnitCost: resolvedRate,
          fuelCost: cVal,
          totalFuelCost: unitTotalFuelCost,
        };

        unifiedGenPayload.push(genReading);
        generatorOperatingHours += gHrs;

        if (isGasLikeFuelMode(pMode)) {
          gasLegacyArray.push(kVal);
          gasUnitPayload.push(genReading);
          gasGenKwh += kVal;
          gasFuelQty += qVal;
          gasFuelCost += cVal;
        } else {
          dieselLegacyArray.push(kVal);
          dieselUnitPayload.push(genReading);
          dieselGenKwh += kVal;
          dieselFuelQty += qVal;
          dieselFuelCost += cVal;
        }

        for (const ex of extraFuelReadings) {
          if (isGasLikeFuelMode(ex.fuelMode)) {
            gasFuelQty += ex.qty;
            gasFuelCost += ex.cost;
          } else {
            dieselFuelQty += ex.qty;
            dieselFuelCost += ex.cost;
          }
        }
      }

      const solarUnitPayload: SolarUnitReading[] = [];
      const solarLegacyArray: number[] = [];
      let solarKwh = 0;
      let solarSavings = 0;
      let solarOperatingHours = 0;

      for (let i = 0; i < snap.genDraft.solarUnits.length; i++) {
        const s = snap.genDraft.solarUnits[i];
        const sLabel = s.deviceName || `Solar #${i + 1}`;
        const sHrs = parseVal(s.operatingHours, 24, `${sLabel} operating hours`);
        const kVal = parseVal(s.kwh, 1000000000, `${sLabel} kWh`);
        const savVal = parseVal(s.savings, 100000000000, `${sLabel} savings`);
        if (sHrs === null || kVal === null || savVal === null) return;

        if (
          s.unitCost.trim() !== '' &&
          !collectRate(
            solarDeviceRateId(s.deviceId),
            s.unitCost,
            kVal,
            savVal,
            `${sLabel} tariff`
          )
        ) {
          return;
        }

        const resolvedSolarRate =
          s.unitCost.trim() !== ''
            ? Number(s.unitCost)
            : kVal > 0 && savVal > 0
            ? Number((savVal / kVal).toFixed(4))
            : snap.activeElectricityRate > 0
            ? Number(snap.activeElectricityRate.toFixed(4))
            : 0;

        solarLegacyArray.push(kVal);
        solarUnitPayload.push({
          unitIndex: i + 1,
          deviceId: s.deviceId,
          deviceName: sLabel.slice(0, 80),
          operatingHours: sHrs,
          kwh: kVal,
          unitCost: resolvedSolarRate,
          savings: savVal,
        });
        solarKwh += kVal;
        solarSavings += savVal;
        solarOperatingHours += sHrs;
      }

      const waterPumpUnitPayload: WaterPumpUnitReading[] = [];
      let hasWaterPumpInput = false;
      let snapWaterTotalCons = 0;
      let snapWaterTotalCost = 0;
      let snapWaterRawHours = 0;
      const targetWaterUnit = snap.waterUtility?.unit || 'm³';

      if (snap.showWaterPumpSection) {
        for (let i = 0; i < snap.genDraft.waterPumps.length; i++) {
          const w = snap.genDraft.waterPumps[i];
          const wLabel = w.deviceName || `Deep Pump #${i + 1}`;
          const wHrs = parseVal(w.operatingHours, 24, `${wLabel} operating hours`);
          const wCons = parseVal(w.consumption, 1000000000, `${wLabel} usage`);
          const wCost = parseVal(w.cost, 100000000000, `${wLabel} cost`);
          if (wHrs === null || wCons === null || wCost === null) return;

          if (
            !collectRate(
              waterPumpRateId(w.deviceId, w.unit),
              w.unitCost,
              wCons,
              wCost,
              `${wLabel} rate`
            )
          ) {
            return;
          }

          if (
            w.consumption.trim() !== '' ||
            w.operatingHours.trim() !== '' ||
            w.cost.trim() !== ''
          ) {
            hasWaterPumpInput = true;
            const resolvedPumpRate =
              Number(w.unitCost) || (wCons > 0 ? Number((wCost / wCons).toFixed(4)) : 0);
            waterPumpUnitPayload.push({
              unitIndex: i + 1,
              deviceId: w.deviceId,
              deviceName: wLabel.slice(0, 80),
              operatingHours: wHrs,
              consumption: wCons,
              unit: w.unit.slice(0, 16),
              unitCost: resolvedPumpRate,
              cost: wCost,
            });
            snapWaterTotalCons += convertWaterVolume(wCons, w.unit, targetWaterUnit);
            snapWaterTotalCost += wCost;
            snapWaterRawHours += wHrs;
          }
        }
      }
      const snapWaterTotalHours = Math.min(24, snapWaterRawHours);

      const generatorKwh = dieselGenKwh + gasGenKwh;
      const generatorFuelQty = dieselFuelQty + gasFuelQty;
      const generatorFuelCost = dieselFuelCost + gasFuelCost;

      const hasGenerationData =
        steamKg > 0 ||
        boilerFuelQty > 0 ||
        boilerFuelCost > 0 ||
        boilerOperatingHours > 0 ||
        generatorKwh > 0 ||
        generatorFuelQty > 0 ||
        generatorFuelCost > 0 ||
        generatorOperatingHours > 0 ||
        solarKwh > 0 ||
        solarSavings > 0 ||
        solarOperatingHours > 0 ||
        hasGridInput ||
        hasWaterPumpInput ||
        snap.genDraft.note.trim() !== '';

      const shouldDeleteElectricityFromGrid =
        snap.showGridSection &&
        !hasGridInput &&
        Boolean(
          snap.electricityUtility && snap.existingMap.has(snap.electricityUtility.id)
        );

      const shouldDeleteWaterFromPumps =
        snap.showWaterPumpSection &&
        !hasWaterPumpInput &&
        Boolean(snap.waterUtility && snap.existingMap.has(snap.waterUtility.id));

      const shouldDeleteExistingGen =
        !hasGenerationData && snap.existingGeneration !== null;

      if (
        rowsToSave.length === 0 &&
        rowsToDelete.length === 0 &&
        ratesToPersist.length === 0 &&
        !hasGridInput &&
        !shouldDeleteElectricityFromGrid &&
        !hasWaterPumpInput &&
        !shouldDeleteWaterFromPumps &&
        !hasGenerationData &&
        !shouldDeleteExistingGen
      ) {
        if (!auto) {
          setFeedback({
            type: 'error',
            text: 'Enter at least one utility, generator, solar, water pump, or boiler reading before saving.',
          });
        }
        return;
      }

      setSaving(true);
      if (auto) setAutoSaveMsg('Saving...');

      let saveStage = 'init';
      let lastGenPayloadForDiag: Record<string, unknown> | null = null;
      const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
      const utf8Len = (s: string) =>
        textEncoder ? textEncoder.encode(s).length : s.length;
      const clampUtf8 = (s: string, max: number): string => {
        const sliced = s.slice(0, max);
        if (!textEncoder || textEncoder.encode(sliced).length <= max) return sliced;
        let out = '';
        for (const ch of sliced) {
          if (textEncoder.encode(out + ch).length > max) break;
          out += ch;
        }
        return out;
      };
      const clampFinite = (val: unknown, max: number): number => {
        const n = typeof val === 'number' ? val : Number(val);
        if (!Number.isFinite(n) || n < 0) return 0;
        return Math.min(max, n);
      };

      try {
        type BatchOp = {
          label: string;
          apply: (b: ReturnType<typeof writeBatch>) => void;
        };
        const pendingOps: BatchOp[] = [];

        const safeEnteredByName =
          clampUtf8(
            (profile.name || user.displayName || user.email || 'User').trim(),
            100
          ) || 'User';

        const canViewSelectedCompany =
          profile.role === 'admin' ||
          (profile.viewCompanies || []).includes(snap.selectedCompany) ||
          (profile.role === 'entry' && (profile.companies || []).includes(snap.selectedCompany));

        const nextEntriesMap = new Map(entries.map((item) => [item.id, item]));

        const upsertUtilityEntry = async (
          util: (typeof utilities)[number],
          consumption: number,
          cost: number,
          operatingHours: number,
          note: string,
          unitCostVal?: number
        ) => {
          let existing = snap.existingMap.get(util.id);
          const rawDocId = toSafeFirestoreId(
            'entry',
            `${snap.selectedDate}__${snap.selectedCompany}__${util.id}`
          );
          const lowerDocId = toSafeFirestoreId(
            'entry',
            `${snap.selectedDate}__${snap.selectedCompany.trim().toLowerCase()}__${util.id.trim().toLowerCase()}`
          );

          if (!existing) {
            const candidateIds =
              lowerDocId !== rawDocId ? [rawDocId, lowerDocId] : [rawDocId];
            for (const candId of candidateIds) {
              saveStage = `get:utilityEntries/${candId}`;
              const entryDocRef = doc(db, 'utilityEntries', candId);
              let existingSnap;
              try {
                existingSnap = await getDocFromServer(entryDocRef);
              } catch {
                existingSnap = await getDoc(entryDocRef);
              }
              if (existingSnap.exists()) {
                existing = {
                  id: existingSnap.id,
                  ...(existingSnap.data() as Omit<UtilityEntry, 'id'>),
                };
                break;
              }
            }
          }

          const docId = existing?.id || rawDocId;

          const dupEntries = snap.duplicateUtilEntriesMap.get(util.id) || [];
          for (const dup of dupEntries) {
            if (dup.id !== docId) {
              pendingOps.push({
                label: `delete:utilityEntries/${dup.id}`,
                apply: (b) => b.delete(doc(db, 'utilityEntries', dup.id)),
              });
              if (canViewSelectedCompany) nextEntriesMap.delete(dup.id);
            }
          }

          let needsUtilCreatedAtBackfill = false;
          if (existing && !existing.createdAt) {
            try {
              const serverSnap = await getDocFromServer(doc(db, 'utilityEntries', docId));
              if (serverSnap.exists()) {
                const srvCreatedAt = serverSnap.data()?.createdAt;
                needsUtilCreatedAtBackfill = !(
                  srvCreatedAt &&
                  typeof (srvCreatedAt as { toDate?: unknown }).toDate === 'function'
                );
              }
            } catch {
              needsUtilCreatedAtBackfill = false;
            }
          }

          const safeConsumption = Math.min(
            1000000000,
            Math.max(0, Number.isFinite(consumption) ? consumption : 0)
          );
          const safeCost = Math.min(
            100000000000,
            Math.max(0, Number.isFinite(cost) ? cost : 0)
          );
          const safeOperatingHours = Math.min(
            24,
            Math.max(0, Number.isFinite(operatingHours) ? operatingHours : 0)
          );
          const safeUtilName = clampUtf8(util.name.trim(), 80) || 'Utility';
          const safeUtilUnit = clampUtf8(util.unit.trim(), 30) || 'unit';

          const cleanUnitCost =
            typeof unitCostVal === 'number' && Number.isFinite(unitCostVal)
              ? Math.min(10000000, Math.max(0, Number(unitCostVal.toFixed(4))))
              : safeConsumption > 0
              ? Math.min(10000000, Math.max(0, Number((safeCost / safeConsumption).toFixed(4))))
              : undefined;

          const entryRef = doc(db, 'utilityEntries', docId);
          if (existing) {
            pendingOps.push({
              label: `update:utilityEntries/${docId}`,
              apply: (b) =>
                b.update(entryRef, {
                  utilityName: safeUtilName,
                  unit: safeUtilUnit,
                  consumption: safeConsumption,
                  cost: safeCost,
                  unitCost: cleanUnitCost !== undefined ? cleanUnitCost : deleteField(),
                  operatingHours: safeOperatingHours,
                  note,
                  enteredBy: user.uid,
                  enteredByName: safeEnteredByName,
                  ...(needsUtilCreatedAtBackfill ? { createdAt: serverTimestamp() } : {}),
                  updatedAt: serverTimestamp(),
                }),
            });
            if (canViewSelectedCompany) {
              nextEntriesMap.set(docId, {
                ...existing,
                utilityName: util.name,
                unit: util.unit,
                consumption: safeConsumption,
                cost: safeCost,
                ...(cleanUnitCost !== undefined ? { unitCost: cleanUnitCost } : {}),
                operatingHours: safeOperatingHours,
                note,
                enteredBy: user.uid,
                enteredByName: safeEnteredByName,
              });
            }
          } else {
            pendingOps.push({
              label: `create:utilityEntries/${docId}`,
              apply: (b) =>
                b.set(entryRef, {
                  date: snap.selectedDate,
                  company: snap.selectedCompany,
                  utilityId: util.id,
                  utilityName: safeUtilName,
                  unit: safeUtilUnit,
                  consumption: safeConsumption,
                  cost: safeCost,
                  ...(cleanUnitCost !== undefined ? { unitCost: cleanUnitCost } : {}),
                  operatingHours: safeOperatingHours,
                  note,
                  enteredBy: user.uid,
                  enteredByName: safeEnteredByName,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                }),
            });
            if (canViewSelectedCompany) {
              nextEntriesMap.set(docId, {
                id: docId,
                date: snap.selectedDate,
                company: snap.selectedCompany,
                utilityId: util.id,
                utilityName: util.name,
                unit: util.unit,
                consumption: safeConsumption,
                cost: safeCost,
                ...(cleanUnitCost !== undefined ? { unitCost: cleanUnitCost } : {}),
                operatingHours: safeOperatingHours,
                note,
                enteredBy: user.uid,
                enteredByName: safeEnteredByName,
                createdAt: null,
                updatedAt: null,
              });
            }
          }
        };

        for (const util of rowsToDelete) {
          const existing = snap.existingMap.get(util.id);
          const dupEntries = snap.duplicateUtilEntriesMap.get(util.id) || [];
          const allToDelete = [
            ...(existing ? [existing] : []),
            ...dupEntries.filter((d) => d.id !== existing?.id),
          ];
          for (const target of allToDelete) {
            pendingOps.push({
              label: `delete:utilityEntries/${target.id}`,
              apply: (b) => b.delete(doc(db, 'utilityEntries', target.id)),
            });
            if (canViewSelectedCompany) nextEntriesMap.delete(target.id);
          }
        }

        for (const util of rowsToSave) {
          const d = snap.drafts[util.id];
          const consumption = d.consumption.trim() === '' ? 0 : Number(d.consumption);
          const operatingHours =
            d.operatingHours.trim() === '' ? 0 : Number(d.operatingHours);
          const cost = d.cost.trim() === '' ? 0 : Number(d.cost);
          const unitCostVal =
            d.unitCost.trim() !== '' && Number.isFinite(Number(d.unitCost))
              ? Number(d.unitCost)
              : undefined;
          const note = clampUtf8(d.note.trim(), 300);
          await upsertUtilityEntry(
            util,
            consumption,
            cost,
            operatingHours,
            note,
            unitCostVal
          );
        }

        if (snap.showGridSection && snap.electricityUtility) {
          if (hasGridInput) {
            const gridSummaryNote = clampUtf8(
              gridBreakdownRows
                .map((r) => {
                  const tLabel =
                    r.tariff === 'peak'
                      ? ' Peak'
                      : r.tariff === 'offPeak'
                      ? ' Off-Peak'
                      : '';
                  return `${r.provider}${tLabel}: ${formatNumber(r.kwh)} kWh`;
                })
                .join(', '),
              300
            );
            const gridWeightedUnitCost =
              snapGridTotalKwh > 0
                ? Number((snapGridTotalCost / snapGridTotalKwh).toFixed(4))
                : gridBreakdownRows[0]?.unitCost;
            await upsertUtilityEntry(
              snap.electricityUtility,
              snapGridTotalKwh,
              snapGridTotalCost,
              snapGridTotalHours,
              gridSummaryNote,
              gridWeightedUnitCost
            );
          } else if (shouldDeleteElectricityFromGrid) {
            const existingElec = snap.existingMap.get(snap.electricityUtility.id);
            const dupElecs = snap.duplicateUtilEntriesMap.get(snap.electricityUtility.id) || [];
            const allElecToDelete = [
              ...(existingElec ? [existingElec] : []),
              ...dupElecs.filter((d) => d.id !== existingElec?.id),
            ];
            for (const target of allElecToDelete) {
              pendingOps.push({
                label: `delete:utilityEntries/${target.id}`,
                apply: (b) => b.delete(doc(db, 'utilityEntries', target.id)),
              });
              if (canViewSelectedCompany) nextEntriesMap.delete(target.id);
            }
          }
        }

        if (snap.showWaterPumpSection && snap.waterUtility) {
          if (hasWaterPumpInput) {
            const waterSummaryNote = clampUtf8(
              waterPumpUnitPayload
                .map(
                  (w) =>
                    `${w.deviceName || `Pump #${w.unitIndex}`}: ${formatNumber(w.consumption)} ${w.unit}`
                )
                .join(', '),
              300
            );
            const waterWeightedUnitCost =
              snapWaterTotalCons > 0
                ? Number((snapWaterTotalCost / snapWaterTotalCons).toFixed(4))
                : waterPumpUnitPayload[0]?.unitCost;
            await upsertUtilityEntry(
              snap.waterUtility,
              Number(snapWaterTotalCons.toFixed(2)),
              Number(snapWaterTotalCost.toFixed(2)),
              snapWaterTotalHours,
              waterSummaryNote,
              waterWeightedUnitCost
            );
          } else if (shouldDeleteWaterFromPumps) {
            const existingWater = snap.existingMap.get(snap.waterUtility.id);
            const dupWaters = snap.duplicateUtilEntriesMap.get(snap.waterUtility.id) || [];
            const allWaterToDelete = [
              ...(existingWater ? [existingWater] : []),
              ...dupWaters.filter((d) => d.id !== existingWater?.id),
            ];
            for (const target of allWaterToDelete) {
              pendingOps.push({
                label: `delete:utilityEntries/${target.id}`,
                apply: (b) => b.delete(doc(db, 'utilityEntries', target.id)),
              });
              if (canViewSelectedCompany) nextEntriesMap.delete(target.id);
            }
          }
        }

        for (const item of ratesToPersist) {
          const rateDocId = item.rateDocId;
          const rateRef = doc(db, 'companyRates', rateDocId);
          saveStage = `get:companyRates/${rateDocId}`;
          let rSnap;
          try {
            rSnap = await getDocFromServer(rateRef);
          } catch {
            rSnap = await getDoc(rateRef);
          }
          if (rSnap.exists()) {
            pendingOps.push({
              label: `update:companyRates/${rateDocId}`,
              apply: (b) =>
                b.update(rateRef, {
                  unitCost: item.rateVal,
                  effectiveDate: item.effectiveDate,
                  updatedBy: user.uid,
                  updatedAt: serverTimestamp(),
                }),
            });
          } else {
            pendingOps.push({
              label: `create:companyRates/${rateDocId}`,
              apply: (b) =>
                b.set(rateRef, {
                  company: snap.selectedCompany,
                  utilityId: item.utilId,
                  unitCost: item.rateVal,
                  effectiveDate: item.effectiveDate,
                  updatedBy: user.uid,
                  updatedAt: serverTimestamp(),
                }),
            });
          }
        }

        const rawGenDocId = toSafeFirestoreId(
          'gen',
          `${snap.selectedDate}__${snap.selectedCompany}`
        );
        const lowerGenDocId = toSafeFirestoreId(
          'gen',
          `${snap.selectedDate}__${snap.selectedCompany.trim().toLowerCase()}`
        );
        let existingGenDoc = snap.existingGeneration;
        if (!existingGenDoc) {
          const genCandidateIds =
            lowerGenDocId !== rawGenDocId
              ? [rawGenDocId, lowerGenDocId]
              : [rawGenDocId];
          for (const candGenId of genCandidateIds) {
            saveStage = `get:generationEntries/${candGenId}`;
            const genLookupRef = doc(db, 'generationEntries', candGenId);
            let gSnap;
            try {
              gSnap = await getDocFromServer(genLookupRef);
            } catch {
              gSnap = await getDoc(genLookupRef);
            }
            if (gSnap.exists()) {
              existingGenDoc = {
                id: gSnap.id,
                ...(gSnap.data() as Omit<GenerationEntry, 'id'>),
              };
              break;
            }
          }
        }
        const genDocId = existingGenDoc?.id || rawGenDocId;

        let needsGenCreatedAtBackfill = false;
        if (existingGenDoc && !existingGenDoc.createdAt) {
          try {
            const serverGenSnap = await getDocFromServer(
              doc(db, 'generationEntries', existingGenDoc.id)
            );
            if (serverGenSnap.exists()) {
              const srvCreatedAt = serverGenSnap.data()?.createdAt;
              needsGenCreatedAtBackfill = !(
                srvCreatedAt &&
                typeof (srvCreatedAt as { toDate?: unknown }).toDate === 'function'
              );
            }
          } catch {
            needsGenCreatedAtBackfill = false;
          }
        }

        const nextGenMap = new Map(generationEntries.map((item) => [item.id, item]));

        if (hasGenerationData) {
          const unitReadingsPayload: GenerationUnitReadings = {
            boilerUnits: boilerUnitPayload,
            generatorUnits: unifiedGenPayload,
            dieselGenUnits: dieselUnitPayload,
            gasGenUnits: gasUnitPayload,
            solarUnitDetails: solarUnitPayload,
            ...(waterPumpUnitPayload.length > 0
              ? { waterPumpUnits: waterPumpUnitPayload }
              : {}),
            boilers: boilerLegacyArray,
            dieselGens: dieselLegacyArray,
            gasGens: gasLegacyArray,
            solarUnits: solarLegacyArray,
          };
          let unitReadingsJson = JSON.stringify(unitReadingsPayload);
          if (unitReadingsJson.length > 16000 || utf8Len(unitReadingsJson) > 16000) {
            const compactPayload: GenerationUnitReadings = {
              boilerUnits: boilerUnitPayload,
              generatorUnits: unifiedGenPayload,
              solarUnitDetails: solarUnitPayload,
              ...(waterPumpUnitPayload.length > 0
                ? { waterPumpUnits: waterPumpUnitPayload }
                : {}),
            };
            unitReadingsJson = JSON.stringify(compactPayload);
          }
          if (unitReadingsJson.length > 16000 || utf8Len(unitReadingsJson) > 16000) {
            unitReadingsJson = JSON.stringify({
              boilerUnits: boilerUnitPayload.slice(0, 20),
              generatorUnits: unifiedGenPayload.slice(0, 20),
              solarUnitDetails: solarUnitPayload.slice(0, 20),
            });
          }
          if (unitReadingsJson.length > 16000 || utf8Len(unitReadingsJson) > 16000) {
            unitReadingsJson = '{}';
          }

          let gridBreakdownJson = JSON.stringify(gridBreakdownRows);
          if (gridBreakdownJson.length > 2500 || utf8Len(gridBreakdownJson) > 2500) {
            gridBreakdownJson = JSON.stringify(gridBreakdownRows.slice(0, 15));
          }
          if (gridBreakdownJson.length > 2500 || utf8Len(gridBreakdownJson) > 2500) {
            gridBreakdownJson = '[]';
          }

          const boilerUnitsDistinct = Array.from(
            new Set(
              boilerUnitPayload.flatMap((u) => [
                u.fuelUnit,
                ...(u.extraFuels || []).map((ex) => ex.fuelUnit),
              ])
            )
          );
          const primaryBoilerUnit =
            (boilerUnitsDistinct.length === 1
              ? boilerUnitsDistinct[0]
              : boilerUnitsDistinct.length > 1
              ? 'Mixed'
              : snap.plantSetup.boilerFuelUnit || 'm³'
            ).trim() || 'm³';

          const genFuelUnits = Array.from(
            new Set(
              unifiedGenPayload.flatMap((u) => [
                u.fuelUnit,
                ...(u.extraFuels || []).map((ex) => ex.fuelUnit),
              ])
            )
          );
          const genFuelUnit =
            (genFuelUnits.length === 1
              ? genFuelUnits[0]
              : genFuelUnits.length > 1
              ? 'Mixed'
              : snap.plantSetup.dieselGeneratorCount > 0
              ? 'L'
              : 'm³'
            ).trim() || 'm³';

          const genBaseFields = {
            boilerCount: clampFinite(snap.plantSetup.boilers.length, 500),
            steamKg: clampFinite(steamKg, 1000000000),
            boilerFuelQty: clampFinite(boilerFuelQty, 1000000000),
            boilerFuelUnit: clampUtf8(primaryBoilerUnit, 30) || 'm³',
            boilerFuelCost: clampFinite(boilerFuelCost, 100000000000),
            boilerOperatingHours: clampFinite(boilerOperatingHours, 1000),
            generatorCount: clampFinite(snap.plantSetup.generators.length, 500),
            generatorKwh: clampFinite(generatorKwh, 1000000000),
            generatorFuelQty: clampFinite(generatorFuelQty, 1000000000),
            generatorFuelUnit: clampUtf8(genFuelUnit, 30) || 'm³',
            generatorFuelCost: clampFinite(generatorFuelCost, 100000000000),
            generatorOperatingHours: clampFinite(generatorOperatingHours, 1000),
            dieselGeneratorCount: clampFinite(snap.plantSetup.dieselGeneratorCount, 500),
            dieselGenKwh: clampFinite(dieselGenKwh, 1000000000),
            dieselFuelQty: clampFinite(dieselFuelQty, 1000000000),
            dieselFuelCost: clampFinite(dieselFuelCost, 100000000000),
            gasGeneratorCount: clampFinite(snap.plantSetup.gasGeneratorCount, 500),
            gasGenKwh: clampFinite(gasGenKwh, 1000000000),
            gasFuelQty: clampFinite(gasFuelQty, 1000000000),
            gasFuelCost: clampFinite(gasFuelCost, 100000000000),
            solarSystemCount: clampFinite(snap.plantSetup.solars.length, 500),
            solarKwh: clampFinite(solarKwh, 1000000000),
            solarSavings: clampFinite(solarSavings, 100000000000),
            solarOperatingHours: clampFinite(solarOperatingHours, 1000),
            gridProviderBreakdown: gridBreakdownJson,
            unitReadings: unitReadingsJson,
            note: clampUtf8(snap.genDraft.note.trim(), 300),
            enteredBy: user.uid,
            enteredByName: safeEnteredByName,
          };

          lastGenPayloadForDiag = {
            ...genBaseFields,
            unitReadingsChars: unitReadingsJson.length,
            unitReadingsBytes: utf8Len(unitReadingsJson),
            gridChars: gridBreakdownJson.length,
            gridBytes: utf8Len(gridBreakdownJson),
            noteChars: genBaseFields.note.length,
            noteBytes: utf8Len(genBaseFields.note),
          };

          const genPayload = {
            ...genBaseFields,
            updatedAt: serverTimestamp(),
          };

          if (existingGenDoc) {
            const genRef = doc(db, 'generationEntries', existingGenDoc.id);
            pendingOps.push({
              label: `update:generationEntries/${existingGenDoc.id}`,
              apply: (b) =>
                b.update(genRef, {
                  ...genPayload,
                  ...(needsGenCreatedAtBackfill ? { createdAt: serverTimestamp() } : {}),
                }),
            });
            if (canViewSelectedCompany) {
              nextGenMap.set(existingGenDoc.id, {
                ...existingGenDoc,
                ...genPayload,
                createdAt: existingGenDoc.createdAt,
                updatedAt: existingGenDoc.updatedAt,
              });
            }
          } else {
            const genRef = doc(db, 'generationEntries', genDocId);
            pendingOps.push({
              label: `create:generationEntries/${genDocId}`,
              apply: (b) =>
                b.set(genRef, {
                  date: snap.selectedDate,
                  company: snap.selectedCompany,
                  ...genPayload,
                  createdAt: serverTimestamp(),
                }),
            });
            if (canViewSelectedCompany) {
              nextGenMap.set(genDocId, {
                id: genDocId,
                date: snap.selectedDate,
                company: snap.selectedCompany,
                ...genPayload,
                createdAt: null,
                updatedAt: null,
              });
            }
          }
        } else if (existingGenDoc) {
          const genRef = doc(db, 'generationEntries', existingGenDoc.id);
          pendingOps.push({
            label: `delete:generationEntries/${existingGenDoc.id}`,
            apply: (b) => b.delete(genRef),
          });
          if (canViewSelectedCompany) nextGenMap.delete(existingGenDoc.id);
        }

        for (const dupGen of snap.duplicateGenEntries) {
          if (dupGen.id !== existingGenDoc?.id) {
            pendingOps.push({
              label: `delete:generationEntries/${dupGen.id}`,
              apply: (b) => b.delete(doc(db, 'generationEntries', dupGen.id)),
            });
            if (canViewSelectedCompany) nextGenMap.delete(dupGen.id);
          }
        }

        // Commit in small batches (<= 3 ops each) so non-admin rule evaluations stay well below Firestore's 20-read batch cap.
        // If a multi-op chunk fails, isolate each op individually so valid writes still succeed and the exact failing op is pinpointed.
        const BATCH_CHUNK_SIZE = 3;
        for (let i = 0; i < pendingOps.length; i += BATCH_CHUNK_SIZE) {
          const chunk = pendingOps.slice(i, i + BATCH_CHUNK_SIZE);
          if (chunk.length === 1) {
            saveStage = `commit:${chunk[0].label}`;
            const batch = writeBatch(db);
            chunk[0].apply(batch);
            await batch.commit();
          } else {
            saveStage = `commit:[${chunk.map((op) => op.label).join(',')}]`;
            const batch = writeBatch(db);
            for (const op of chunk) {
              op.apply(batch);
            }
            try {
              await batch.commit();
            } catch {
              for (const op of chunk) {
                saveStage = `commit:${op.label}`;
                const singleBatch = writeBatch(db);
                op.apply(singleBatch);
                await singleBatch.commit();
              }
            }
          }
        }

        lastFailedSnapRef.current = null;
        autoRetryKeyRef.current = '';
        if (autoRetryTimerRef.current) {
          clearTimeout(autoRetryTimerRef.current);
          autoRetryTimerRef.current = null;
        }
        clearStoredDraft(user.uid, snap.selectedCompany, snap.selectedDate);

        const stillSameContext =
          latestContextRef.current.selectedDate === snap.selectedDate &&
          latestContextRef.current.selectedCompany === snap.selectedCompany;
        const noNewerEdits = editVersionRef.current === snap.versionAtStart;

        if (stillSameContext && noNewerEdits) {
          setDirtyUtilIds(new Set());
          setDirtyRateKeys(new Set());
          setGridDirty(false);
          setGenDirty(false);
        }

        if (!auto) {
          setUnitCostUnlocked(false);
          setRateChangeScope('fromDate');
        }

        const savedUtilityChanges =
          rowsToSave.length > 0 ||
          rowsToDelete.length > 0 ||
          hasGridInput ||
          shouldDeleteElectricityFromGrid ||
          hasWaterPumpInput ||
          shouldDeleteWaterFromPumps;

        if (auto) {
          if (stillSameContext) {
            setAutoSaveMsg('Auto-saved');
            setFeedback(null);
          }
          return;
        }

        if (!savedUtilityChanges && !hasGenerationData && !shouldDeleteExistingGen) {
          setAutoSaveMsg('Saved');
          setFeedback({
            type: 'success',
            text:
              ratesToPersist.length > 0
                ? `Saved unit rates effective from ${formatDate(
                    snap.selectedDate
                  )} onward for ${snap.selectedCompany}.`
                : `Locked unit rates for ${snap.selectedCompany}.`,
          });
          return;
        }

        const actionLabel = `Saved daily log for ${snap.selectedCompany} (${formatDate(
          snap.selectedDate
        )})`;

        const nextEntries = Array.from(nextEntriesMap.values());
        const nextGenerationEntries = Array.from(nextGenMap.values());
        const affectedTabs = canViewSelectedCompany
          ? [{ company: snap.selectedCompany, monthKey: snap.selectedMonth }]
          : undefined;
        const hasAnyRecordChange =
          savedUtilityChanges || hasGenerationData || shouldDeleteExistingGen;

        const canAutoSyncNow = Boolean(
          sheetsConfig &&
            sheetsConfig.autoSyncEnabled !== false &&
            Boolean(sheetsConfig.webhookUrl?.trim()) &&
            (profile.role === 'admin' ||
              (profile.role === 'entry' &&
                (profile.companies || []).includes(snap.selectedCompany)))
        );

        // On background keystroke auto-save (auto=true), let AppContext's 2.5s debounced push watcher coalesce and push to Sheets
        // so the Firestore saveQueueRef never stalls waiting for Apps Script network requests.
        if (!auto && canAutoSyncNow && canViewSelectedCompany && hasAnyRecordChange) {
          try {
            const pushedCount = await syncEntriesToConnectedSheet(
              nextEntries,
              affectedTabs,
              false,
              undefined,
              nextGenerationEntries
            );
            setAutoSaveMsg('Saved');
            setFeedback({
              type: 'success',
              text: `${actionLabel} — pushed ${formatNumber(pushedCount, 0)} rows to Google Sheets.`,
            });
          } catch (syncErr) {
            setAutoSaveMsg('Saved');
            setFeedback({
              type: 'error',
              text: `Saved to database, but Google Sheets push failed: ${
                syncErr instanceof Error ? syncErr.message : 'Unknown error'
              }`,
            });
          }
        } else if (!auto) {
          setAutoSaveMsg('Saved');
          setFeedback({
            type: 'success',
            text: `${actionLabel}.`,
          });
        }
      } catch (error) {
        const rawErr = error instanceof Error ? error.message : String(error);
        const lowerErr = rawErr.toLowerCase();
        const isPermissionDenied =
          lowerErr.includes('permission-denied') ||
          lowerErr.includes('missing or insufficient permissions');

        let permissionDiag: Record<string, unknown> | undefined;
        if (isPermissionDenied) {
          try {
            const readRawDoc = async (col: string, id: string) => {
              const ref = doc(db, col, id);
              try {
                return await getDocFromServer(ref);
              } catch {
                return await getDoc(ref);
              }
            };
            const userSnap = await readRawDoc('users', user.uid);
            const rawUser = userSnap.exists()
              ? (userSnap.data() as Record<string, unknown>)
              : null;
            const rawCompanies = Array.isArray(rawUser?.companies)
              ? rawUser!.companies.map(String)
              : [];
            const rawViewCompanies = Array.isArray(rawUser?.viewCompanies)
              ? rawUser!.viewCompanies.map(String)
              : [];

            let targetDiag: Record<string, unknown> | undefined;
            const stageMatch = saveStage.match(
              /^commit:(?:create|update|delete):(utilityEntries|generationEntries|companyRates)\/([A-Za-z0-9_-]+)$/
            );
            if (stageMatch) {
              const [, colName, targetId] = stageMatch;
              const targetSnap = await readRawDoc(colName, targetId);
              if (targetSnap.exists()) {
                const tData = targetSnap.data() as Record<string, unknown>;
                const targetKeys = Object.keys(tData).sort();
                const failedRuleChecks: string[] = [];
                if (colName === 'generationEntries' && lastGenPayloadForDiag) {
                  const dateVal = String(tData.date ?? '');
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
                    failedRuleChecks.push(`date:${JSON.stringify(tData.date)}`);
                  }
                  const numericCaps: Array<[string, number]> = [
                    ['boilerCount', 500],
                    ['steamKg', 1e9],
                    ['boilerFuelQty', 1e9],
                    ['boilerFuelCost', 1e11],
                    ['boilerOperatingHours', 1000],
                    ['generatorCount', 500],
                    ['generatorKwh', 1e9],
                    ['generatorFuelQty', 1e9],
                    ['generatorFuelCost', 1e11],
                    ['generatorOperatingHours', 1000],
                    ['dieselGeneratorCount', 500],
                    ['dieselGenKwh', 1e9],
                    ['dieselFuelQty', 1e9],
                    ['dieselFuelCost', 1e11],
                    ['gasGeneratorCount', 500],
                    ['gasGenKwh', 1e9],
                    ['gasFuelQty', 1e9],
                    ['gasFuelCost', 1e11],
                    ['solarSystemCount', 500],
                    ['solarKwh', 1e9],
                    ['solarSavings', 1e11],
                    ['solarOperatingHours', 1000],
                  ];
                  for (const [k, max] of numericCaps) {
                    const v = lastGenPayloadForDiag[k];
                    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) {
                      failedRuleChecks.push(`${k}=${String(v)}`);
                    }
                  }
                  const byteCaps: Array<[string, number, number]> = [
                    ['boilerFuelUnit', 0, 30],
                    ['generatorFuelUnit', 0, 30],
                    ['gridProviderBreakdown', 0, 2500],
                    ['unitReadings', 0, 16000],
                    ['note', 0, 300],
                    ['enteredByName', 1, 100],
                  ];
                  for (const [k, minB, maxB] of byteCaps) {
                    const v = String(lastGenPayloadForDiag[k] ?? '');
                    const bLen = utf8Len(v);
                    if (bLen < minB || bLen > maxB) {
                      failedRuleChecks.push(`${k}Bytes=${bLen}`);
                    }
                  }
                }
                const enteredByNameStr = String(lastGenPayloadForDiag?.enteredByName ?? '');
                targetDiag = {
                  targetDocExists: true,
                  targetDocDate: tData.date ?? null,
                  targetDocCompany: tData.company ?? null,
                  targetDocCompanyExactMatch: tData.company === snap.selectedCompany,
                  targetDocEnteredBy: tData.enteredBy ?? null,
                  targetDocEnteredByMatchesUid: tData.enteredBy === user.uid,
                  targetDocKeys: targetKeys,
                  targetDocHasCreatedAt: 'createdAt' in tData,
                  targetDocCreatedAtType:
                    tData.createdAt === null
                      ? 'null'
                      : typeof (tData.createdAt as { toDate?: unknown })?.toDate === 'function'
                      ? 'timestamp'
                      : typeof tData.createdAt,
                  targetDocNullFields: Object.keys(tData).filter((k) => tData[k] === null),
                  ...(failedRuleChecks.length > 0 ? { failedRuleChecks } : {}),
                  ...(colName === 'generationEntries' && lastGenPayloadForDiag
                    ? {
                        genPayloadSizes: {
                          unitReadingsChars: lastGenPayloadForDiag.unitReadingsChars,
                          unitReadingsBytes: lastGenPayloadForDiag.unitReadingsBytes,
                          gridChars: lastGenPayloadForDiag.gridChars,
                          gridBytes: lastGenPayloadForDiag.gridBytes,
                          noteChars: lastGenPayloadForDiag.noteChars,
                          noteBytes: lastGenPayloadForDiag.noteBytes,
                          boilerFuelUnit: lastGenPayloadForDiag.boilerFuelUnit,
                          generatorFuelUnit: lastGenPayloadForDiag.generatorFuelUnit,
                          enteredByNameBytes: utf8Len(enteredByNameStr),
                        },
                      }
                    : {}),
                };
              } else {
                targetDiag = { targetDocExists: false };
              }
            }

            permissionDiag = {
              rawUserExists: userSnap.exists(),
              rawUserRole: rawUser?.role ?? null,
              rawUserStatus: rawUser?.status ?? null,
              rawUserBypass: rawUser?.emailVerificationBypassed ?? null,
              rawCompanies,
              rawCompaniesExactMatch: rawCompanies.includes(snap.selectedCompany),
              rawViewCompanies,
              ...(targetDiag ? { targetDiag } : {}),
            };
          } catch {
            // Non-fatal diagnostic lookup
          }
        }

        console.error('DailyEntryPage save error:', {
          uid: user.uid,
          role: profile.role,
          company: snap.selectedCompany,
          date: snap.selectedDate,
          stage: saveStage,
          emailVerified: user.emailVerified,
          emailVerificationBypassed: profile.emailVerificationBypassed,
          assignedCompanies: profile.companies,
          ...(permissionDiag ? { permissionDiag } : {}),
          error,
        });

        let readableError = `Could not save entry for ${snap.selectedCompany} (${saveStage}): ${rawErr}`;
        let isPermanentAuthError = false;
        if (isPermissionDenied) {
          isPermanentAuthError = true;
          const whitespaceMismatch = Boolean(
            permissionDiag &&
              permissionDiag.rawCompaniesExactMatch === false &&
              profile.companies.includes(snap.selectedCompany)
          );
          const diagTarget = permissionDiag?.targetDiag as Record<string, unknown> | undefined;
          const verifiedOrBypassed = Boolean(
            user.emailVerified || permissionDiag?.rawUserBypass === true
          );
          const userApprovedWithCompany = Boolean(
            permissionDiag &&
              permissionDiag.rawUserStatus === 'approved' &&
              verifiedOrBypassed &&
              permissionDiag.rawCompaniesExactMatch === true &&
              (!diagTarget || diagTarget.targetDocCompanyExactMatch !== false) &&
              !diagTarget?.failedRuleChecks
          );
          const differentAuthorOnExistingDoc = Boolean(
            diagTarget?.targetDocExists === true &&
              diagTarget?.targetDocEnteredByMatchesUid === false
          );
          readableError = whitespaceMismatch
            ? `Factory assignment for "${snap.selectedCompany}" has trailing whitespace in Firestore. Ask an Administrator to open Admin Panel (which auto-repairs it) and try saving again.`
            : userApprovedWithCompany
            ? `Your account is approved for "${snap.selectedCompany}", so this write was blocked by the live Firestore Security Rules deployed on the Firebase project (at ${saveStage}${
                differentAuthorOnExistingDoc ? '; existing entry was authored by another user' : ''
              }). Ask an Administrator to publish the latest firestore.rules in Firebase Console.`
            : `Permission denied while saving for "${snap.selectedCompany}" at ${saveStage}. Please ensure your account is approved with entry access for this factory or sign out and back in.`;
        } else if (lowerErr.includes('unauthenticated')) {
          isPermanentAuthError = true;
          readableError = 'Your login session expired. Please sign in again to save.';
        } else if (
          lowerErr.includes('unavailable') ||
          lowerErr.includes('network') ||
          lowerErr.includes('offline') ||
          lowerErr.includes('deadline-exceeded')
        ) {
          readableError =
            'Network connection issue while saving. Your draft is preserved locally — click Retry Save.';
        }

        lastFailedSnapRef.current = snap;
        setAutoSaveMsg('Save retry needed');
        setFeedback({
          type: 'error',
          text: readableError,
        });

        if (isPermanentAuthError) {
          if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
            autoSaveTimerRef.current = null;
          }
          if (autoRetryTimerRef.current) {
            clearTimeout(autoRetryTimerRef.current);
            autoRetryTimerRef.current = null;
          }
          const lacksEntryAccess =
            profile.role !== 'admin' &&
            !(profile.companies || []).includes(snap.selectedCompany);
          if (lacksEntryAccess || permissionDiag?.rawCompaniesExactMatch === false) {
            clearStoredDraft(user.uid, snap.selectedCompany, snap.selectedDate);
          }
        }

        // Schedule a single automatic retry for transient errors when auto-saving
        const retryKey = `${snap.selectedCompany}::${snap.selectedDate}::${snap.versionAtStart}`;
        if (
          auto &&
          !isPermanentAuthError &&
          autoRetryKeyRef.current !== retryKey
        ) {
          autoRetryKeyRef.current = retryKey;
          if (autoRetryTimerRef.current) {
            clearTimeout(autoRetryTimerRef.current);
          }
          autoRetryTimerRef.current = setTimeout(() => {
            autoRetryTimerRef.current = null;
            const snapToRetry = lastFailedSnapRef.current;
            if (!snapToRetry) return;
            saveQueueRef.current = saveQueueRef.current
              .then(() => performSave(snapToRetry, { auto: true }))
              .catch(() => {});
          }, 2200);
        }
      } finally {
        setSaving(false);
      }
    },
    [
      user,
      profile,
      todayISO,
      entries,
      generationEntries,
      utilities,
      sheetsConfig,
      syncEntriesToConnectedSheet,
    ]
  );

  const enqueueSave = useCallback(
    (snap: SaveSnapshot, options: { auto: boolean }) => {
      saveQueueRef.current = saveQueueRef.current
        .then(() => performSave(snap, options))
        .catch(() => {});
      return saveQueueRef.current;
    },
    [performSave]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    const snap = captureSnapshot();
    await enqueueSave(snap, { auto: false });
  };

  const handleRetryFailedSave = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    const snap = lastFailedSnapRef.current || captureSnapshot();
    void enqueueSave(snap, { auto: false });
  }, [captureSnapshot, enqueueSave]);

  const flushUnsavedDraftNow = useCallback(() => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (autoRetryTimerRef.current) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    if (!hasUnsavedChanges) return;
    const snap = captureSnapshot();
    void enqueueSave(snap, { auto: true });
  }, [hasUnsavedChanges, captureSnapshot, enqueueSave]);

  const switchDateWithFlush = useCallback(
    (nextDate: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
      const clamped = nextDate > todayISO ? todayISO : nextDate;
      if (clamped === selectedDate) return;
      flushUnsavedDraftNow();
      setSelectedDate(clamped);
      setFeedback(null);
      setAutoSaveMsg(null);
    },
    [todayISO, selectedDate, flushUnsavedDraftNow]
  );

  const switchCompanyWithFlush = useCallback(
    (nextCompany: string) => {
      if (!nextCompany || nextCompany === selectedCompany) return;
      flushUnsavedDraftNow();
      setSelectedCompany(nextCompany);
      setFeedback(null);
      setAutoSaveMsg(null);
    },
    [selectedCompany, flushUnsavedDraftNow]
  );

  const switchContextWithFlush = useCallback(
    (nextDate: string, nextCompany?: string) => {
      const clamped = nextDate > todayISO ? todayISO : nextDate;
      if (clamped === selectedDate && (!nextCompany || nextCompany === selectedCompany)) {
        return;
      }
      flushUnsavedDraftNow();
      setSelectedDate(clamped);
      if (nextCompany) setSelectedCompany(nextCompany);
      setFeedback(null);
      setAutoSaveMsg(null);
    },
    [todayISO, selectedDate, selectedCompany, flushUnsavedDraftNow]
  );

  // Instant localStorage draft persistence + 900ms debounced Firestore auto-save
  useEffect(() => {
    if (dataLoading || !user?.uid || !selectedCompany || !selectedDate) return;
    if (!hasUnsavedChanges) return;

    if (typeof window !== 'undefined') {
      try {
        const payload: StoredDraftPayload = {
          drafts,
          gridDrafts,
          genDraft,
          dirtyUtilIds: Array.from(dirtyUtilIds),
          dirtyRateKeys: Array.from(dirtyRateKeys),
          rateChangeScope,
          gridDirty,
          genDirty,
          savedAtMs: Date.now(),
          baseHash: firestoreBaseHash,
        };
        window.localStorage.setItem(
          getDraftStorageKey(user.uid, selectedCompany, selectedDate),
          JSON.stringify(payload)
        );
      } catch {
        // ignore storage quota errors
      }
    }

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    const snap = captureSnapshot();
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void enqueueSave(snap, { auto: true });
    }, 900);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    dataLoading,
    user?.uid,
    selectedCompany,
    selectedDate,
    firestoreBaseHash,
    hasUnsavedChanges,
    drafts,
    gridDrafts,
    genDraft,
    dirtyUtilIds,
    dirtyRateKeys,
    rateChangeScope,
    gridDirty,
    genDirty,
    captureSnapshot,
    enqueueSave,
  ]);

  const hasUnsavedRef = useRef(false);
  const captureSnapshotRef = useRef(captureSnapshot);
  const enqueueSaveRef = useRef(enqueueSave);
  hasUnsavedRef.current = hasUnsavedChanges;
  captureSnapshotRef.current = captureSnapshot;
  enqueueSaveRef.current = enqueueSave;

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (autoRetryTimerRef.current) {
        clearTimeout(autoRetryTimerRef.current);
        autoRetryTimerRef.current = null;
      }
      if (hasUnsavedRef.current) {
        const snap = captureSnapshotRef.current();
        void enqueueSaveRef.current(snap, { auto: true });
      }
    };
  }, []);

  const handleDeleteGeneration = async (genId: string) => {
    setGenDeleting(true);
    const targetGen = generationEntries.find((item) => item.id === genId);
    try {
      const deletableDupIds = targetGen
        ? generationEntries
            .filter(
              (item) =>
                item.id !== genId &&
                item.date === targetGen.date &&
                item.company.trim().toLowerCase() ===
                  targetGen.company.trim().toLowerCase() &&
                (isAdmin || item.company === targetGen.company)
            )
            .map((item) => item.id)
        : [];
      const idsToDelete = [genId, ...deletableDupIds];
      const deletedIdSet = new Set(idsToDelete);

      for (const delId of idsToDelete) {
        await deleteDoc(doc(db, 'generationEntries', delId));
      }
      if (targetGen) {
        clearStoredDraft(user?.uid, targetGen.company, targetGen.date);
      }
      setConfirmDeleteGenId(null);
      setGenDirty(false);

      const canAutoSyncNow = Boolean(
        sheetsConfig &&
          sheetsConfig.autoSyncEnabled !== false &&
          Boolean(sheetsConfig.webhookUrl?.trim()) &&
          (profile?.role === 'admin' ||
            (profile?.role === 'entry' &&
              (!targetGen || (profile.companies || []).includes(targetGen.company))))
      );

      if (canAutoSyncNow) {
        try {
          const nextGen = generationEntries.filter((item) => !deletedIdSet.has(item.id));
          const ensureTabs = targetGen
            ? [{ company: targetGen.company, monthKey: targetGen.date.slice(0, 7) }]
            : undefined;
          const pushedCount = await syncEntriesToConnectedSheet(
            entries,
            ensureTabs,
            false,
            undefined,
            nextGen
          );
          setFeedback({
            type: 'success',
            text: `Generation log deleted — pushed ${formatNumber(pushedCount, 0)} rows to Google Sheets.`,
          });
        } catch (syncErr) {
          setFeedback({
            type: 'error',
            text: `Generation log deleted, but Google Sheets push failed: ${
              syncErr instanceof Error ? syncErr.message : 'Unknown error'
            }`,
          });
        }
      } else {
        setFeedback({ type: 'success', text: 'Generation log deleted.' });
      }
    } catch (error) {
      console.error('Failed to delete generation entry:', error);
      const raw = error instanceof Error ? error.message : String(error);
      setFeedback({
        type: 'error',
        text: raw.toLowerCase().includes('permission')
          ? 'Permission denied while deleting this generation log. Please confirm your factory assignment.'
          : `Could not delete generation log: ${raw}`,
      });
    } finally {
      setGenDeleting(false);
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    setDeletingId(entryId);
    const targetEntry = entries.find((item) => item.id === entryId);
    try {
      const deletableDupIds = targetEntry
        ? entries
            .filter(
              (item) =>
                item.id !== entryId &&
                item.date === targetEntry.date &&
                item.utilityId === targetEntry.utilityId &&
                item.company.trim().toLowerCase() ===
                  targetEntry.company.trim().toLowerCase() &&
                (isAdmin || item.company === targetEntry.company)
            )
            .map((item) => item.id)
        : [];
      const idsToDelete = [entryId, ...deletableDupIds];
      const deletedIdSet = new Set(idsToDelete);

      for (const delId of idsToDelete) {
        await deleteDoc(doc(db, 'utilityEntries', delId));
      }
      if (targetEntry) {
        clearStoredDraft(user?.uid, targetEntry.company, targetEntry.date);
      }
      setConfirmDeleteId(null);

      const canAutoSyncNow = Boolean(
        sheetsConfig &&
          sheetsConfig.autoSyncEnabled !== false &&
          Boolean(sheetsConfig.webhookUrl?.trim()) &&
          (profile?.role === 'admin' ||
            (profile?.role === 'entry' &&
              (!targetEntry || (profile.companies || []).includes(targetEntry.company))))
      );

      if (canAutoSyncNow) {
        try {
          const nextEntries = entries.filter((item) => !deletedIdSet.has(item.id));
          const ensureTabs = targetEntry
            ? [
                {
                  company: targetEntry.company,
                  monthKey: targetEntry.date.slice(0, 7),
                },
              ]
            : undefined;
          const pushedCount = await syncEntriesToConnectedSheet(
            nextEntries,
            ensureTabs,
            false,
            undefined,
            generationEntries
          );
          setFeedback({
            type: 'success',
            text: `Entry deleted — pushed ${formatNumber(pushedCount, 0)} rows to Google Sheets.`,
          });
        } catch (syncErr) {
          setFeedback({
            type: 'error',
            text: `Entry deleted from database, but Google Sheets push failed: ${
              syncErr instanceof Error ? syncErr.message : 'Unknown error'
            }`,
          });
        }
      } else {
        setFeedback({ type: 'success', text: 'Entry deleted.' });
      }
    } catch (error) {
      console.error('Failed to delete utility entry:', error);
      const raw = error instanceof Error ? error.message : String(error);
      setFeedback({
        type: 'error',
        text: raw.toLowerCase().includes('permission')
          ? 'Permission denied while deleting this entry. Please confirm your factory assignment.'
          : `Could not delete entry: ${raw}`,
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleOpenSyncSheets = async () => {
    const canSync =
      Boolean(sheetsConfig?.webhookUrl?.trim()) &&
      (profile?.role === 'admin' ||
        (profile?.role === 'entry' && (profile.companies || []).length > 0));
    if (!canSync) return;
    setFeedback(null);
    setSyncingSheets(true);
    try {
      const count = await syncEntriesToConnectedSheet(
        undefined,
        undefined,
        profile?.role === 'admin'
      );
      setFeedback({
        type: 'success',
        text: `Pushed ${formatNumber(count, 0)} rows to Google Sheets.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Failed to push data to Google Sheets.',
      });
    } finally {
      setSyncingSheets(false);
    }
  };

  const monthCalendarDays = useMemo(() => {
    const totalDays = getDaysInMonth(selectedMonth);
    const dayTotals = new Map<string, { cost: number; count: number }>();

    for (const entry of entries) {
      if (
        entry.company === selectedCompany &&
        entry.date.startsWith(`${selectedMonth}-`)
      ) {
        const cur = dayTotals.get(entry.date) || { cost: 0, count: 0 };
        cur.cost += entry.cost;
        cur.count += 1;
        dayTotals.set(entry.date, cur);
      }
    }
    for (const gen of generationEntries) {
      if (
        gen.company === selectedCompany &&
        gen.date.startsWith(`${selectedMonth}-`)
      ) {
        const cur = dayTotals.get(gen.date) || { cost: 0, count: 0 };
        cur.cost += (gen.boilerFuelCost || 0) + (gen.generatorFuelCost || 0);
        cur.count += 1;
        dayTotals.set(gen.date, cur);
      }
    }

    const list: Array<{
      iso: string;
      dayNum: number;
      isFuture: boolean;
      cost: number;
      count: number;
    }> = [];

    for (let d = 1; d <= totalDays; d++) {
      const iso = `${selectedMonth}-${String(d).padStart(2, '0')}`;
      const info = dayTotals.get(iso);
      list.push({
        iso,
        dayNum: d,
        isFuture: iso > todayISO,
        cost: info?.cost ?? 0,
        count: info?.count ?? 0,
      });
    }
    return list;
  }, [entries, generationEntries, selectedCompany, selectedMonth, todayISO]);

  const monthFactoryStats = useMemo(() => {
    let totalCost = 0;
    let loggedDays = 0;
    let availableDays = 0;
    for (const day of monthCalendarDays) {
      if (!day.isFuture) availableDays += 1;
      if (day.count > 0) {
        loggedDays += 1;
        totalCost += day.cost;
      }
    }
    return { totalCost, loggedDays, availableDays };
  }, [monthCalendarDays]);

  const monthlyGroupedDates = useMemo(() => {
    const allowedSet = new Set(allowedCompanies);
    const matchFactory = (comp: string) => {
      if (!allowedSet.has(comp)) return false;
      if (logFactoryFilter === 'SELECTED') return comp === selectedCompany;
      if (logFactoryFilter !== 'ALL' && comp !== logFactoryFilter) return false;
      return true;
    };

    const byDate = new Map<
      string,
      {
        date: string;
        totalCost: number;
        items: UtilityEntry[];
        generations: GenerationEntry[];
      }
    >();

    const ensureBucket = (date: string) => {
      let bucket = byDate.get(date);
      if (!bucket) {
        bucket = { date, totalCost: 0, items: [], generations: [] };
        byDate.set(date, bucket);
      }
      return bucket;
    };

    for (const entry of entries) {
      if (!entry.date.startsWith(`${selectedMonth}-`)) continue;
      if (!matchFactory(entry.company)) continue;
      const b = ensureBucket(entry.date);
      b.totalCost += entry.cost;
      b.items.push(entry);
    }

    for (const gen of generationEntries) {
      if (!gen.date.startsWith(`${selectedMonth}-`)) continue;
      if (!matchFactory(gen.company)) continue;
      const b = ensureBucket(gen.date);
      b.totalCost += (gen.boilerFuelCost || 0) + (gen.generatorFuelCost || 0);
      b.generations.push(gen);
    }

    return Array.from(byDate.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((group) => ({
        ...group,
        items: group.items.sort((a, b) => {
          const cCmp = a.company.localeCompare(b.company);
          if (cCmp !== 0) return cCmp;
          return a.utilityName.localeCompare(b.utilityName);
        }),
        generations: group.generations.sort((a, b) =>
          a.company.localeCompare(b.company)
        ),
      }));
  }, [
    entries,
    generationEntries,
    allowedCompanies,
    selectedMonth,
    logFactoryFilter,
    selectedCompany,
  ]);

  if (allowedCompanies.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center max-w-xl mx-auto">
        <AlertCircle className="w-10 h-10 text-amber-600 dark:text-amber-400 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          No Factories Assigned
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Ask an administrator to assign Entry Factories under User Management.
        </p>
      </div>
    );
  }

  const renderInlineRateBadge = (
    rateStr: string,
    unitLabel: string,
    fallbackText?: string
  ) => {
    const numRate = Number(rateStr);
    const hasRate = rateStr.trim() !== '' && Number.isFinite(numRate);
    return (
      <button
        type="button"
        onClick={handleOpenUnlockModal}
        title="Click to unlock and edit Unit Rate"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 transition-colors tabular-nums cursor-pointer"
      >
        <Lock className="w-3 h-3 text-slate-400 shrink-0" />
        {hasRate ? (
          <span>
            Rate:{' '}
            <strong className="font-mono-num text-slate-800 dark:text-slate-200">
              ৳ {formatNumber(numRate, 2)}/{unitLabel}
            </strong>
          </span>
        ) : (
          <span className="text-slate-500 dark:text-slate-400">{fallbackText || 'Rate not set'}</span>
        )}
      </button>
    );
  };

  // Unlocked-only rate input helper (only rendered when unitCostUnlocked is true)
  const renderEditableRateInput = (
    value: string,
    onChange: (v: string) => void,
    unitLabel: string,
    ariaLabel: string,
    customPlaceholder?: string
  ) => (
    <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-amber-300 dark:border-amber-700/70 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
      <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
        ৳/{unitLabel}
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={customPlaceholder ?? '0.00'}
        aria-label={ariaLabel}
        className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
      />
    </div>
  );

  const renderStandardUtilityRow = (util: (typeof utilities)[number]) => {
    const draft = drafts[util.id] || {
      unitCost: '',
      consumption: '',
      operatingHours: '',
      cost: '',
      note: '',
    };
    const consVal = Number(draft.consumption) || 0;
    const hrsVal = Number(draft.operatingHours) || 0;
    const hourlyRate = hrsVal > 0 && consVal > 0 ? consVal / hrsVal : null;
    const utilBase = factoryUtilBaselines(util.id);
    const rowHints = evaluateUtilityDraftHints({
      consumptionStr: draft.consumption,
      hoursStr: draft.operatingHours,
      costStr: draft.cost,
      unitLabel: util.unit,
      baselineRate: utilBase.avgRate,
      baselineHourly: utilBase.avgHourly,
    });
    return (
      <div
        key={util.id}
        className="p-2.5 sm:px-4 sm:py-3 space-y-2 hover:bg-slate-50/40 dark:hover:bg-slate-800/70 transition-colors"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className="w-2 h-2 rounded-sm shrink-0"
              style={{ backgroundColor: util.color }}
            />
            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {util.name}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">({util.unit})</span>
            {hourlyRate !== null && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 dark:text-teal-200 tabular-nums">
                · <Clock className="w-3 h-3 text-teal-700 dark:text-teal-300" />
                {formatNumber(hourlyRate, 2)} {util.unit}/hr
              </span>
            )}
          </div>
          {!unitCostUnlocked && renderInlineRateBadge(draft.unitCost, util.unit)}
        </div>

        <div
          className={`grid gap-2 ${
            unitCostUnlocked
              ? 'grid-cols-2 lg:grid-cols-4'
              : 'grid-cols-2 sm:grid-cols-3'
          }`}
        >
          {unitCostUnlocked && (
            <div>
              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                Tariff Rate
              </label>
              {renderEditableRateInput(
                draft.unitCost,
                (v) => handleFieldChange(util.id, 'unitCost', v),
                util.unit,
                `${util.name} unit rate`
              )}
            </div>
          )}

          <div>
            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
              Usage ({util.unit})
            </label>
            <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20 focus-within:border-teal-600">
              <input
                type="text"
                inputMode="decimal"
                value={draft.consumption}
                onChange={(e) =>
                  handleFieldChange(util.id, 'consumption', e.target.value)
                }
                placeholder="0"
                aria-label={`${util.name} usage`}
                className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
              />
              <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
                {util.unit}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
              Run Hrs (0–24)
            </label>
            <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20 focus-within:border-teal-600">
              <input
                type="text"
                inputMode="decimal"
                value={draft.operatingHours}
                onChange={(e) =>
                  handleFieldChange(util.id, 'operatingHours', e.target.value)
                }
                placeholder="0"
                aria-label={`${util.name} operating hours`}
                className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
              />
              <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
                hrs
              </span>
            </div>
          </div>

          <div className={unitCostUnlocked ? '' : 'col-span-2 sm:col-span-1'}>
            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
              Cost (৳)
            </label>
            <div
              className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                !unitCostUnlocked
                  ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
              }`}
            >
              <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
                ৳
              </span>
              <input
                type="text"
                inputMode="decimal"
                readOnly={!unitCostUnlocked}
                tabIndex={!unitCostUnlocked ? -1 : undefined}
                value={draft.cost}
                onChange={(e) => handleFieldChange(util.id, 'cost', e.target.value)}
                placeholder="0.00"
                aria-label={`${util.name} total cost`}
                className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                  !unitCostUnlocked
                    ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                    : 'text-slate-900 dark:text-slate-100 bg-transparent'
                }`}
              />
            </div>
          </div>
        </div>

        {rowHints.some((h) => h.tone === 'warning') && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
            {rowHints
              .filter((h) => h.tone === 'warning')
              .map((hint, hIdx) => (
                <span
                  key={`${util.id}-hint-${hIdx}`}
                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
                  {hint.text}
                </span>
              ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Compact Always-Visible Sticky Date & Factory Header */}
      <div className="sticky top-14 lg:top-16 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 sm:px-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <select
              id="entry-company"
              aria-label="Select factory"
              value={selectedCompany}
              onChange={(e) => switchCompanyWithFlush(e.target.value)}
              className="h-8 px-2.5 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 flex-1 sm:flex-initial min-w-[115px]"
            >
              {allowedCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => switchDateWithFlush(shiftDaysISO(selectedDate, -1))}
                aria-label="Previous day"
                className="w-8 h-8 flex items-center justify-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                id="entry-date"
                aria-label="Entry date"
                type="date"
                value={selectedDate}
                max={todayISO}
                onChange={(e) => switchDateWithFlush(e.target.value)}
                className="h-8 px-2 text-xs sm:text-sm font-semibold text-teal-900 dark:text-teal-200 bg-teal-50/70 dark:bg-teal-950/30 border border-teal-300 dark:border-teal-700/70 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 w-[124px] sm:w-auto"
              />
              <button
                type="button"
                disabled={selectedDate >= todayISO}
                onClick={() => {
                  const nextDay = shiftDaysISO(selectedDate, 1);
                  switchDateWithFlush(nextDay > todayISO ? todayISO : nextDay);
                }}
                aria-label="Next day"
                className="w-8 h-8 flex items-center justify-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              {selectedDate !== todayISO && (
                <button
                  type="button"
                  onClick={() => switchDateWithFlush(todayISO)}
                  className="h-8 px-2 text-[11px] font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 rounded-lg cursor-pointer shrink-0"
                >
                  Today
                </button>
              )}
            </div>

            <span className="hidden md:inline-flex items-center px-2 py-1 rounded-md bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 text-xs font-bold text-teal-900 dark:text-teal-200 tabular-nums whitespace-nowrap">
              {formatDate(selectedDate)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 text-[11px] w-full sm:w-auto">
            <span className="md:hidden text-xs font-bold text-teal-900 dark:text-teal-200 tabular-nums">
              {formatDate(selectedDate)}
            </span>

            <div className="flex items-center gap-1.5">
              <div className="px-2.5 py-1 rounded-md bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 tabular-nums whitespace-nowrap">
                <strong className="text-teal-800 dark:text-teal-200">
                  {formatCurrency(totalDraftCost)}
                </strong>
              </div>

              {autoSaveMsg === 'Save retry needed' && !saving ? (
                <button
                  type="button"
                  onClick={handleRetryFailedSave}
                  title={feedback?.type === 'error' ? feedback.text : 'Click to retry saving'}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold tabular-nums bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-700/70 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Retry save</span>
                </button>
              ) : (
                <span
                  className={`px-2 py-1 rounded-md font-semibold tabular-nums ${
                    saving
                      ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/70'
                      : hasUnsavedChanges
                      ? 'bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70'
                      : autoSaveMsg === 'Auto-saved' || autoSaveMsg === 'Saved' || isEditingExisting
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {saving
                    ? 'Saving...'
                    : hasUnsavedChanges
                    ? 'Unsaved...'
                    : autoSaveMsg || (isEditingExisting ? 'Saved' : 'Ready')}
                </span>
              )}

              <button
                type="button"
                onClick={() => setShowCalendar((prev) => !prev)}
                aria-label="Toggle monthly calendar"
                className={`inline-flex items-center gap-1 h-7 px-2 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                  showCalendar
                    ? 'bg-teal-700 border-teal-700 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <Calendar className="w-3 h-3" />
                <span className="hidden xs:inline">
                  {formatNumber(monthFactoryStats.loggedDays, 0)}/{formatNumber(monthFactoryStats.availableDays, 0)}d
                </span>
              </button>

              <button
                type="submit"
                form="daily-entry-form"
                disabled={saving}
                className="inline-flex items-center gap-1 h-7 px-2.5 bg-teal-700 text-white text-[11px] font-semibold rounded-md hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Save className="w-3 h-3" />
                <span>Save</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible 31-day Month Calendar (outside sticky header so it never covers form) */}
      {showCalendar && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 sm:p-3 grid grid-cols-4 sm:grid-cols-7 lg:grid-cols-10 gap-1.5">
          {monthCalendarDays.map((day) => {
            const isSelected = day.iso === selectedDate;
            const hasEntry = day.count > 0;
            return (
              <button
                key={day.iso}
                type="button"
                disabled={day.isFuture}
                onClick={() => {
                  switchDateWithFlush(day.iso);
                  setShowCalendar(false);
                }}
                className={`p-1.5 rounded-md border text-center transition-colors ${
                  day.isFuture
                    ? 'bg-slate-50 dark:bg-slate-800/60 border-slate-100 dark:border-slate-800/70 text-slate-300 cursor-not-allowed'
                    : isSelected
                    ? 'bg-teal-700 border-teal-700 text-white cursor-pointer'
                    : hasEntry
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer'
                }`}
              >
                <div className="text-[11px] font-bold tabular-nums leading-tight">
                  {String(day.dayNum).padStart(2, '0')}
                </div>
                <div
                  className={`text-[10px] tabular-nums break-words leading-tight mt-0.5 ${
                    isSelected
                      ? 'text-teal-100'
                      : hasEntry
                      ? 'text-emerald-700 dark:text-emerald-300 font-medium'
                      : 'text-slate-400'
                  }`}
                >
                  {hasEntry
                    ? day.cost > 0
                      ? formatCurrency(day.cost)
                      : 'OK'
                    : '—'}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* COMPACT AUTO-SAVING ENTRY FORM */}
      <form
        id="daily-entry-form"
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800"
      >
        {/* Slim Rate & Copy Toolbar */}
        <div className="px-3 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Daily Log</span>
            {totalDraftOperatingHours > 0 && (
              <span>· {formatNumber(totalDraftOperatingHours, 1)}h run</span>
            )}
            {genLiveMetrics.combinedSolarSavings > 0 && (
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                · Solar saved {formatCurrency(genLiveMetrics.combinedSolarSavings)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {unitCostUnlocked && (
              <div
                className="inline-flex items-center rounded-md border border-amber-300 dark:border-amber-700/70 bg-white dark:bg-slate-900 p-0.5"
                role="group"
                aria-label="Rate change scope"
              >
                <button
                  type="button"
                  onClick={() => setRateChangeScope('fromDate')}
                  title={`Apply edited rates starting from ${formatDate(
                    selectedDate
                  )} onward (earlier dates keep prior rates)`}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    rateChangeScope === 'fromDate'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  From {formatShortDate(selectedDate)} onward
                </button>
                <button
                  type="button"
                  onClick={() => setRateChangeScope('singleDay')}
                  title={`Apply edited rates to ${formatDate(
                    selectedDate
                  )} only without changing other dates`}
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    rateChangeScope === 'singleDay'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Only {formatShortDate(selectedDate)}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                if (unitCostUnlocked) {
                  setUnitCostUnlocked(false);
                  setFeedback({
                    type: 'success',
                    text: 'Unit Rates locked.',
                  });
                } else {
                  handleOpenUnlockModal();
                }
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                unitCostUnlocked
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700/70 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {unitCostUnlocked ? (
                <>
                  <Unlock className="w-3 h-3 text-amber-700 dark:text-amber-300" />
                  Lock Rates
                </>
              ) : (
                <>
                  <Lock className="w-3 h-3 text-teal-700 dark:text-teal-300" />
                  Unlock Rates
                </>
              )}
            </button>

            {!isEditingExisting && previousLoggedDay && (
              <button
                type="button"
                onClick={handleCopyPreviousDay}
                className="inline-flex items-center gap-1 px-2.5 py-1 font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Copy className="w-3 h-3 text-teal-700 dark:text-teal-300" />
                Copy Prev
              </button>
            )}
          </div>
        </div>

        {/* STEP 1: GRID ELECTRICITY (FLAT OR OFF-PEAK / PEAK) */}
        {(showGridSection || showSingleElectricityTop) && (
          <div>
            <div className="w-full px-3 sm:px-4 py-2 bg-blue-50/40 dark:bg-blue-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-blue-50/70 transition-colors">
              <button
                type="button"
                onClick={() => toggleSection('grid')}
                className="flex-1 min-w-0 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                  <Zap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  1. Grid Electricity
                  {plantSetup.gridHasPeakOffPeak && (
                    <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                      (
                      {activeGridTariffOrder === 'offPeakFirst'
                        ? 'Off-Peak / Peak'
                        : 'Peak / Off-Peak'}
                      )
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-2 font-semibold text-blue-900 dark:text-blue-200 tabular-nums text-[11px]">
                  {showGridSection && gridTotals.totalKwh > 0 && (
                    <span>
                      {formatNumber(gridTotals.totalKwh)} kWh ·{' '}
                      {formatCurrency(gridTotals.totalCost)}
                    </span>
                  )}
                  {collapsedSections.grid ? (
                    <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  ) : (
                    <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  )}
                </span>
              </button>

              {plantSetup.gridHasPeakOffPeak && showGridSection && (
                <button
                  type="button"
                  onClick={handleToggleGridTariffOrder}
                  title="Switch Peak / Off-Peak input and display order"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-200 dark:border-blue-800/70 bg-white dark:bg-slate-900 text-[11px] font-medium text-blue-800 dark:text-blue-200 hover:bg-blue-50 dark:hover:bg-blue-950/50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowUpDown className="w-3 h-3" />
                  {activeGridTariffOrder === 'offPeakFirst'
                    ? 'Off-Peak First'
                    : 'Peak First'}
                </button>
              )}
            </div>

            {!collapsedSections.grid &&
              (showGridSection ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {gridSlots.map((slot) => {
                    const gd = gridDrafts[slot.key] || {
                      unitCost: '',
                      kwh: '',
                      operatingHours: '',
                      cost: '',
                    };
                    const slotKwh = Number(gd.kwh) || 0;
                    const slotHrs = Number(gd.operatingHours) || 0;
                    const slotAvgKw =
                      slotHrs > 0 && slotKwh > 0 ? slotKwh / slotHrs : null;
                    const elecBase = electricityUtility
                      ? factoryUtilBaselines(electricityUtility.id)
                      : { avgRate: null, avgHourly: null };
                    const slotHints = evaluateUtilityDraftHints({
                      consumptionStr: gd.kwh,
                      hoursStr: gd.operatingHours,
                      costStr: gd.cost,
                      unitLabel: 'kWh',
                      baselineRate: elecBase.avgRate,
                      baselineHourly: null,
                    });
                    return (
                      <div
                        key={slot.key}
                        className="p-2.5 sm:px-4 sm:py-3 space-y-2 hover:bg-slate-50/40 dark:hover:bg-slate-800/70 transition-colors"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-sm shrink-0 ${
                                slot.tariff === 'peak'
                                  ? 'bg-indigo-600'
                                  : slot.tariff === 'offPeak'
                                  ? 'bg-sky-500'
                                  : 'bg-blue-600'
                              }`}
                            />
                            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {slot.label}
                            </span>
                            {slotAvgKw !== null && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-800 dark:text-blue-200 tabular-nums">
                                · {formatNumber(slotAvgKw, 1)} kW avg
                              </span>
                            )}
                          </div>
                          {!unitCostUnlocked && renderInlineRateBadge(gd.unitCost, 'kWh')}
                        </div>

                        <div
                          className={`grid gap-2 ${
                            unitCostUnlocked
                              ? 'grid-cols-2 lg:grid-cols-4'
                              : 'grid-cols-2 sm:grid-cols-3'
                          }`}
                        >
                          {unitCostUnlocked && (
                            <div>
                              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                Tariff Rate
                              </label>
                              {renderEditableRateInput(
                                gd.unitCost,
                                (v) => handleGridFieldChange(slot.key, 'unitCost', v),
                                'kWh',
                                `${slot.label} unit rate`
                              )}
                            </div>
                          )}

                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              Meter (kWh)
                            </label>
                            <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20 focus-within:border-teal-600">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={gd.kwh}
                                onChange={(e) =>
                                  handleGridFieldChange(slot.key, 'kwh', e.target.value)
                                }
                                placeholder="0"
                                aria-label={`${slot.label} usage kWh`}
                                className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
                              />
                              <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
                                kWh
                              </span>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              Run Hrs (0–24)
                            </label>
                            <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20 focus-within:border-teal-600">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={gd.operatingHours}
                                onChange={(e) =>
                                  handleGridFieldChange(
                                    slot.key,
                                    'operatingHours',
                                    e.target.value
                                  )
                                }
                                placeholder="0"
                                aria-label={`${slot.label} operating hours`}
                                className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100 bg-transparent focus:outline-none"
                              />
                              <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
                                hrs
                              </span>
                            </div>
                          </div>

                          <div className={unitCostUnlocked ? '' : 'col-span-2 sm:col-span-1'}>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              Cost (৳)
                            </label>
                            <div
                              className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                                !unitCostUnlocked
                                  ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
                              }`}
                            >
                              <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center select-none shrink-0">
                                ৳
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                readOnly={!unitCostUnlocked}
                                tabIndex={!unitCostUnlocked ? -1 : undefined}
                                value={gd.cost}
                                onChange={(e) =>
                                  handleGridFieldChange(slot.key, 'cost', e.target.value)
                                }
                                placeholder="0.00"
                                aria-label={`${slot.label} cost`}
                                className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                  !unitCostUnlocked
                                    ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                                    : 'text-slate-900 dark:text-slate-100 bg-transparent'
                                }`}
                              />
                            </div>
                          </div>
                        </div>

                        {slotHints.some((h) => h.tone === 'warning') && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                            {slotHints
                              .filter((h) => h.tone === 'warning')
                              .map((hint, hIdx) => (
                                <span
                                  key={`${slot.key}-hint-${hIdx}`}
                                  className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium"
                                >
                                  <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
                                  {hint.text}
                                </span>
                              ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                electricityUtility && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {renderStandardUtilityRow(electricityUtility)}
                  </div>
                )
              ))}
          </div>
        )}

        {/* STEP 2: NAMED GENERATORS (SINGLE OR DUAL-FUEL, LOCKED UNITS) */}
        {hasGenerators && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('gen')}
              className="w-full px-3 sm:px-4 py-2 bg-amber-50/40 dark:bg-amber-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-left cursor-pointer hover:bg-amber-50/70 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                <Fuel className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                2. Generators ({genDraft.generators.length})
              </span>
              <span className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 tabular-nums text-[11px]">
                {genLiveMetrics.combinedGenKwh > 0 && (
                  <span>
                    {formatNumber(genLiveMetrics.combinedGenKwh)} kWh
                    {genLiveMetrics.combinedGenFuelCost > 0 &&
                      ` · ${formatCurrency(genLiveMetrics.combinedGenFuelCost)}`}
                  </span>
                )}
                {collapsedSections.gen ? (
                  <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                ) : (
                  <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                )}
              </span>
            </button>

            {!collapsedSections.gen && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {genDraft.generators.map((unit, idx) => {
                  const hrsVal = Number(unit.operatingHours) || 0;
                  const kwhVal = Number(unit.kwh) || 0;
                  const fQtyVal = Number(unit.fuelQty) || 0;
                  const fCostVal = Number(unit.fuelCost) || 0;
                  const isMulti =
                    unit.extraFuels.length > 0 || isMultiFuelMode(unit.fuelMode);
                  const extraFuelsQtySum = unit.extraFuels.reduce(
                    (acc, ex) => acc + (Number(ex.qty) || 0),
                    0
                  );
                  const extraFuelsCost = unit.extraFuels.reduce(
                    (acc, ex) => acc + (Number(ex.cost) || 0),
                    0
                  );
                  const totalUnitFuelCost = fCostVal + extraFuelsCost;
                  const anyFuelQty = fQtyVal + extraFuelsQtySum;
                  const unitCostPerKwh =
                    kwhVal > 0 && totalUnitFuelCost > 0
                      ? totalUnitFuelCost / kwhVal
                      : null;
                  const unitYield =
                    !isMulti && fQtyVal > 0 && kwhVal > 0
                      ? kwhVal / fQtyVal
                      : null;
                  const avgKw = hrsVal > 0 && kwhVal > 0 ? kwhVal / hrsVal : null;
                  const fuelPerHr =
                    !isMulti && hrsVal > 0 && fQtyVal > 0 ? fQtyVal / hrsVal : null;
                  const pMode: SingleDeviceFuelMode = isMultiFuelMode(unit.fuelMode)
                    ? normalizeSingleFuelMode(unit.primaryFuelMode, unit.fuelUnit)
                    : normalizeSingleFuelMode(unit.fuelMode, unit.fuelUnit);
                  const primaryFuelLabel = getFuelLabel(pMode, unit.fuelUnit, unit.fuelName);
                  const badgeText = isMulti
                    ? [
                        `${primaryFuelLabel} (${unit.fuelUnit})`,
                        ...unit.extraFuels.map(
                          (ex) =>
                            `${getFuelLabel(ex.fuelMode, ex.fuelUnit, ex.fuelName)} (${ex.fuelUnit})`
                        ),
                      ].join(' + ')
                    : formatDeviceFuelBadge(unit);

                  return (
                    <div
                      key={unit.deviceId || `gen-${idx}`}
                      className="p-2.5 sm:px-4 sm:py-3 space-y-2 hover:bg-slate-50/40 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isMulti
                                ? 'bg-indigo-600'
                                : pMode === 'gas'
                                ? 'bg-teal-600'
                                : pMode === 'cng'
                                ? 'bg-sky-600'
                                : pMode === 'lng'
                                ? 'bg-cyan-600'
                                : pMode === 'lpg'
                                ? 'bg-orange-500'
                                : pMode === 'sng'
                                ? 'bg-violet-600'
                                : pMode === 'solid'
                                ? 'bg-stone-500'
                                : 'bg-amber-500'
                            }`}
                          />
                          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {unit.deviceName}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                            · {badgeText}
                          </span>
                          {(avgKw !== null || fuelPerHr !== null) && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 dark:text-teal-200 tabular-nums">
                              · {avgKw !== null ? `${formatNumber(avgKw, 1)} kW` : ''}
                              {avgKw !== null && fuelPerHr !== null ? ' · ' : ''}
                              {fuelPerHr !== null
                                ? `${formatNumber(fuelPerHr, 2)} ${unit.fuelUnit}/hr`
                                : ''}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 font-medium tabular-nums">
                          {!unitCostUnlocked &&
                            renderInlineRateBadge(unit.fuelUnitCost, unit.fuelUnit)}
                          {(unitCostPerKwh !== null ||
                            unitYield !== null ||
                            totalUnitFuelCost > 0) && (
                            <span>
                              {unitYield !== null &&
                                `${formatNumber(unitYield, 2)} kWh/${unit.fuelUnit}`}
                              {unitYield !== null && unitCostPerKwh !== null && ' · '}
                              {unitCostPerKwh !== null &&
                                `৳${formatNumber(unitCostPerKwh, 2)}/kWh`}
                              {isMulti && totalUnitFuelCost > 0 && (
                                <span className="ml-1.5 text-slate-900 dark:text-slate-100 font-semibold">
                                  ({formatCurrency(totalUnitFuelCost)})
                                </span>
                              )}
                            </span>
                          )}
                          {isAdmin && unit.extraFuels.length < 5 && (
                            <button
                              type="button"
                              onClick={() => handleAddDeviceExtraFuel('generators', idx)}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 text-[11px] font-medium text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              Add Fuel
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        className={`grid gap-2 ${
                          unitCostUnlocked
                            ? 'grid-cols-2 lg:grid-cols-5'
                            : 'grid-cols-2 lg:grid-cols-4'
                        }`}
                      >
                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Run Hrs (0–24)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={unit.operatingHours}
                              onChange={(e) =>
                                handleGenUnitChange(idx, 'operatingHours', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${unit.deviceName} operating hours`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              hrs
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Generated (kWh)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={unit.kwh}
                              onChange={(e) =>
                                handleGenUnitChange(idx, 'kwh', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${unit.deviceName} output kWh`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              kWh
                            </span>
                          </div>
                        </div>

                        {unitCostUnlocked && (
                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              {isMulti ? `${primaryFuelLabel} Rate` : 'Fuel Rate'}
                            </label>
                            {renderEditableRateInput(
                              unit.fuelUnitCost,
                              (v) => handleGenUnitChange(idx, 'fuelUnitCost', v),
                              unit.fuelUnit,
                              `${unit.deviceName} ${primaryFuelLabel} rate`
                            )}
                          </div>
                        )}

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            {isMulti
                              ? `${primaryFuelLabel} (${unit.fuelUnit})`
                              : `Fuel (${unit.fuelUnit})`}
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={unit.fuelQty}
                              onChange={(e) =>
                                handleGenUnitChange(idx, 'fuelQty', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${unit.deviceName} ${primaryFuelLabel} quantity`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              {unit.fuelUnit}
                            </span>
                          </div>
                        </div>

                        <div className={unitCostUnlocked ? 'col-span-2 lg:col-span-1' : ''}>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            {isMulti ? `${primaryFuelLabel} Cost` : 'Fuel Cost (৳)'}
                          </label>
                          <div
                            className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                              !unitCostUnlocked
                                ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
                            }`}
                          >
                            <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              ৳
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              readOnly={!unitCostUnlocked}
                              tabIndex={!unitCostUnlocked ? -1 : undefined}
                              value={unit.fuelCost}
                              onChange={(e) =>
                                handleGenUnitChange(idx, 'fuelCost', e.target.value)
                              }
                              placeholder="0.00"
                              aria-label={`${unit.deviceName} ${primaryFuelLabel} cost`}
                              className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                !unitCostUnlocked
                                  ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                                  : 'text-slate-900 dark:text-slate-100 bg-transparent'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {unit.extraFuels.map((ex, exIdx) => {
                        const exLabel = getFuelLabel(ex.fuelMode, ex.fuelUnit, ex.fuelName);
                        const exQtyVal = Number(ex.qty) || 0;
                        const exUnitOptions = getUnitOptionsForFuelMode(ex.fuelMode);
                        return (
                          <div
                            key={`${unit.deviceId}-ex-${exIdx}`}
                            className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-800 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-700 dark:text-slate-300">
                                  Fuel #{exIdx + 2}:
                                </span>
                                {isAdmin ? (
                                  <>
                                    <select
                                      value={ex.fuelMode}
                                      onChange={(e) =>
                                        handleDeviceExtraFuelChange(
                                          'generators',
                                          idx,
                                          exIdx,
                                          'fuelMode',
                                          e.target.value
                                        )
                                      }
                                      aria-label={`${unit.deviceName} fuel ${exIdx + 2} type`}
                                      className="h-6 px-1.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                                    >
                                      {SINGLE_FUEL_OPTIONS.filter(
                                        (o) => o.mode !== 'electric'
                                      ).map((o) => (
                                        <option key={o.mode} value={o.mode}>
                                          {o.label}
                                        </option>
                                      ))}
                                    </select>
                                    {ex.fuelMode === 'solid' && (
                                      <input
                                        type="text"
                                        maxLength={40}
                                        value={ex.fuelName || ''}
                                        placeholder="Solid fuel name"
                                        onChange={(e) =>
                                          handleDeviceExtraFuelChange(
                                            'generators',
                                            idx,
                                            exIdx,
                                            'fuelName',
                                            e.target.value
                                          )
                                        }
                                        aria-label={`${unit.deviceName} fuel ${exIdx + 2} solid fuel name`}
                                        className="h-6 w-32 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                                      />
                                    )}
                                    {exUnitOptions.length > 1 && (
                                      <select
                                        value={ex.fuelUnit}
                                        onChange={(e) =>
                                          handleDeviceExtraFuelChange(
                                            'generators',
                                            idx,
                                            exIdx,
                                            'fuelUnit',
                                            e.target.value
                                          )
                                        }
                                        aria-label={`${unit.deviceName} fuel ${exIdx + 2} unit`}
                                        className="h-6 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                                      >
                                        {exUnitOptions.map((uOpt) => (
                                          <option key={uOpt} value={uOpt}>
                                            {uOpt}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                                    {exLabel} ({ex.fuelUnit})
                                  </span>
                                )}
                                {exQtyVal > 0 && kwhVal > 0 && (
                                  <span className="text-slate-400 tabular-nums">
                                    ({formatNumber(kwhVal / exQtyVal, 2)} kWh/{ex.fuelUnit})
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {!unitCostUnlocked &&
                                  renderInlineRateBadge(ex.unitCost, ex.fuelUnit)}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemoveDeviceExtraFuel('generators', idx, exIdx)
                                    }
                                    title="Remove extra fuel"
                                    aria-label={`Remove ${exLabel} from ${unit.deviceName}`}
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div
                              className={`grid gap-2 ${
                                unitCostUnlocked ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2'
                              }`}
                            >
                              {unitCostUnlocked && (
                                <div>
                                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                    {exLabel} Rate
                                  </label>
                                  {renderEditableRateInput(
                                    ex.unitCost,
                                    (v) =>
                                      handleDeviceExtraFuelChange(
                                        'generators',
                                        idx,
                                        exIdx,
                                        'unitCost',
                                        v
                                      ),
                                    ex.fuelUnit,
                                    `${unit.deviceName} ${exLabel} rate`
                                  )}
                                </div>
                              )}

                              <div>
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                  {exLabel} ({ex.fuelUnit})
                                </label>
                                <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={ex.qty}
                                    onChange={(e) =>
                                      handleDeviceExtraFuelChange(
                                        'generators',
                                        idx,
                                        exIdx,
                                        'qty',
                                        e.target.value
                                      )
                                    }
                                    placeholder="0"
                                    aria-label={`${unit.deviceName} ${exLabel} quantity`}
                                    className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                                  />
                                  <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                                    {ex.fuelUnit}
                                  </span>
                                </div>
                              </div>

                              <div>
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                  {exLabel} Cost (৳)
                                </label>
                                <div
                                  className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                                    !unitCostUnlocked
                                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
                                  }`}
                                >
                                  <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                                    ৳
                                  </span>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    readOnly={!unitCostUnlocked}
                                    tabIndex={!unitCostUnlocked ? -1 : undefined}
                                    value={ex.cost}
                                    onChange={(e) =>
                                      handleDeviceExtraFuelChange(
                                        'generators',
                                        idx,
                                        exIdx,
                                        'cost',
                                        e.target.value
                                      )
                                    }
                                    placeholder="0.00"
                                    aria-label={`${unit.deviceName} ${exLabel} cost`}
                                    className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                      !unitCostUnlocked
                                        ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                                        : 'text-slate-900 dark:text-slate-100 bg-transparent'
                                    }`}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {(() => {
                        const genHints: { level: 'error' | 'warn' | 'info'; text: string }[] = [];
                        if (hrsVal > 24) {
                          genHints.push({
                            level: 'error',
                            text: 'Operating hours cannot exceed 24 hrs/day.',
                          });
                        } else if (hrsVal > 0 && kwhVal === 0) {
                          genHints.push({
                            level: 'warn',
                            text: 'Run hours logged with 0 kWh generated — verify meter output.',
                          });
                        }
                        if (anyFuelQty > 0 && totalUnitFuelCost === 0) {
                          genHints.push({
                            level: 'warn',
                            text: 'Fuel quantity logged with ৳0 fuel cost — verify fuel unit rate.',
                          });
                        }
                        if (genHints.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                            {genHints.map((h, hIdx) => (
                              <span
                                key={hIdx}
                                className={`inline-flex items-center gap-1 font-medium ${
                                  h.level === 'error'
                                    ? 'text-rose-700 dark:text-rose-300'
                                    : 'text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {h.text}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* STEP 3: SOLAR GENERATION — EDITABLE TARIFF RATE & ADDITIVE SAVINGS */}
        {plantSetup.solars.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('solar')}
              className="w-full px-3 sm:px-4 py-2 bg-emerald-50/50 dark:bg-emerald-950/30 border-b border-emerald-100 dark:border-emerald-900/60 flex flex-wrap items-center justify-between gap-2 text-xs text-left cursor-pointer hover:bg-emerald-50/80 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-950 dark:text-emerald-200 text-xs sm:text-sm">
                <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                3. Solar Power ({plantSetup.solars.length})
              </span>
              <span className="inline-flex items-center gap-2 text-emerald-800 dark:text-emerald-200 font-semibold tabular-nums text-[11px]">
                <span>
                  {genLiveMetrics.combinedSolarKwh > 0
                    ? `${formatNumber(genLiveMetrics.combinedSolarKwh)} kWh · Saved ${formatCurrency(
                        genLiveMetrics.combinedSolarSavings
                      )}`
                    : 'Savings tracked'}
                </span>
                {collapsedSections.solar ? (
                  <ChevronDown className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                ) : (
                  <ChevronUp className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                )}
              </span>
            </button>

            {!collapsedSections.solar && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {genDraft.solarUnits.map((solar, idx) => {
                  const sKwh = Number(solar.kwh) || 0;
                  const sHrs = Number(solar.operatingHours) || 0;
                  const sAvgKw = sHrs > 0 && sKwh > 0 ? sKwh / sHrs : null;
                  return (
                    <div
                      key={solar.deviceId || `solar-${idx}`}
                      className="p-2.5 sm:px-4 sm:py-3 space-y-2 hover:bg-emerald-50/20 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="w-2 h-2 rounded-sm bg-emerald-600 shrink-0" />
                          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {solar.deviceName}
                          </span>
                          {sAvgKw !== null && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                              · {formatNumber(sAvgKw, 1)} kW avg
                            </span>
                          )}
                        </div>
                        {!unitCostUnlocked &&
                          renderInlineRateBadge(
                            solar.unitCost,
                            'kWh',
                            activeElectricityRate > 0
                              ? `Ref: ৳ ${formatCalcValue(activeElectricityRate, 2)}/kWh`
                              : 'Rate not set'
                          )}
                      </div>

                      <div
                        className={`grid gap-2 ${
                          unitCostUnlocked
                            ? 'grid-cols-2 lg:grid-cols-4'
                            : 'grid-cols-2 sm:grid-cols-3'
                        }`}
                      >
                        {unitCostUnlocked && (
                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              Solar Rate
                            </label>
                            {renderEditableRateInput(
                              solar.unitCost,
                              (v) => handleSolarUnitChange(idx, 'unitCost', v),
                              'kWh',
                              `${solar.deviceName} tariff rate`,
                              activeElectricityRate > 0
                                ? `Ref ${formatCalcValue(activeElectricityRate, 2)}`
                                : undefined
                            )}
                          </div>
                        )}

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Sun Hrs (0–24)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-emerald-300 dark:border-emerald-700/70 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-emerald-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={solar.operatingHours}
                              onChange={(e) =>
                                handleSolarUnitChange(idx, 'operatingHours', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${solar.deviceName} operating hours`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-emerald-50 dark:bg-emerald-950/40 border-l border-emerald-200 dark:border-emerald-800/70 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center shrink-0">
                              hrs
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Solar (kWh)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-emerald-300 dark:border-emerald-700/70 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-emerald-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={solar.kwh}
                              onChange={(e) =>
                                handleSolarUnitChange(idx, 'kwh', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${solar.deviceName} kWh`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-emerald-50 dark:bg-emerald-950/40 border-l border-emerald-200 dark:border-emerald-800/70 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center shrink-0">
                              kWh
                            </span>
                          </div>
                        </div>

                        <div className={unitCostUnlocked ? '' : 'col-span-2 sm:col-span-1'}>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Saved (৳)
                          </label>
                          <div
                            className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                              !unitCostUnlocked
                                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30'
                                : 'border-emerald-300 dark:border-emerald-700/70 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-emerald-600/20'
                            }`}
                          >
                            <span
                              className="px-2 bg-emerald-50 dark:bg-emerald-950/40 border-r border-emerald-200 dark:border-emerald-800/70 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center shrink-0"
                              title="Money Saved by Solar (Additive)"
                            >
                              ৳
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              readOnly={!unitCostUnlocked}
                              tabIndex={!unitCostUnlocked ? -1 : undefined}
                              value={solar.savings}
                              onChange={(e) =>
                                handleSolarUnitChange(idx, 'savings', e.target.value)
                              }
                              placeholder="0.00"
                              aria-label={`${solar.deviceName} savings BDT`}
                              className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                !unitCostUnlocked
                                  ? 'text-emerald-800 dark:text-emerald-200 bg-transparent cursor-not-allowed'
                                  : 'text-slate-900 dark:text-slate-100 bg-transparent'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {(() => {
                        const solarHints: { level: 'error' | 'warn' | 'info'; text: string }[] = [];
                        if (sHrs > 24) {
                          solarHints.push({
                            level: 'error',
                            text: 'Sun / run hours cannot exceed 24 hrs/day.',
                          });
                        } else if (sHrs > 0 && sKwh === 0) {
                          solarHints.push({
                            level: 'warn',
                            text: 'Run hours logged with 0 kWh solar yield — verify inverter reading.',
                          });
                        }
                        if (solarHints.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                            {solarHints.map((h, hIdx) => (
                              <span
                                key={hIdx}
                                className={`inline-flex items-center gap-1 font-medium ${
                                  h.level === 'error'
                                    ? 'text-rose-700 dark:text-rose-300'
                                    : 'text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {h.text}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* STEP 4: NAMED BOILERS — STEAM PRODUCTION & ADMIN-ASSIGNED FUEL(S) */}
        {plantSetup.boilers.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('boiler')}
              className="w-full px-3 sm:px-4 py-2 bg-orange-50/40 dark:bg-orange-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-left cursor-pointer hover:bg-orange-50/70 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                <Flame className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
                4. Boilers ({genDraft.boilers.length})
              </span>
              <span className="inline-flex items-center gap-2 font-semibold text-orange-800 dark:text-orange-200 tabular-nums text-[11px]">
                {(genLiveMetrics.combinedSteamKg > 0 ||
                  genLiveMetrics.combinedBoilerFuelCost > 0) && (
                  <span>
                    {formatNumber(genLiveMetrics.combinedSteamKg)} kg
                    {genLiveMetrics.combinedBoilerFuelCost > 0 &&
                      ` · ${formatCurrency(genLiveMetrics.combinedBoilerFuelCost)}`}
                  </span>
                )}
                {collapsedSections.boiler ? (
                  <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                ) : (
                  <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                )}
              </span>
            </button>

            {!collapsedSections.boiler && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {genDraft.boilers.map((boiler, idx) => {
                  const bHrsVal = Number(boiler.operatingHours) || 0;
                  const steamVal = Number(boiler.steamKg) || 0;
                  const fQtyVal = Number(boiler.fuelQty) || 0;
                  const fCostVal = Number(boiler.fuelCost) || 0;
                  const isMulti =
                    boiler.extraFuels.length > 0 || isMultiFuelMode(boiler.fuelMode);
                  const extraFuelsQtySum = boiler.extraFuels.reduce(
                    (acc, ex) => acc + (Number(ex.qty) || 0),
                    0
                  );
                  const extraFuelsCost = boiler.extraFuels.reduce(
                    (acc, ex) => acc + (Number(ex.cost) || 0),
                    0
                  );
                  const totalBoilerFuelCost = fCostVal + extraFuelsCost;
                  const anyFuelQty = fQtyVal + extraFuelsQtySum;
                  const costPerKg =
                    steamVal > 0 && totalBoilerFuelCost > 0
                      ? totalBoilerFuelCost / steamVal
                      : null;
                  const yieldPerFuel =
                    !isMulti && fQtyVal > 0 && steamVal > 0
                      ? steamVal / fQtyVal
                      : null;
                  const steamPerHr =
                    bHrsVal > 0 && steamVal > 0 ? steamVal / bHrsVal : null;
                  const fuelPerHr =
                    !isMulti && bHrsVal > 0 && fQtyVal > 0 ? fQtyVal / bHrsVal : null;
                  const pMode: SingleDeviceFuelMode = isMultiFuelMode(boiler.fuelMode)
                    ? normalizeSingleFuelMode(boiler.primaryFuelMode, boiler.fuelUnit)
                    : normalizeSingleFuelMode(boiler.fuelMode, boiler.fuelUnit);
                  const primaryFuelLabel = getFuelLabel(pMode, boiler.fuelUnit, boiler.fuelName);
                  const badgeText = isMulti
                    ? [
                        `${primaryFuelLabel} (${boiler.fuelUnit})`,
                        ...boiler.extraFuels.map(
                          (ex) =>
                            `${getFuelLabel(ex.fuelMode, ex.fuelUnit, ex.fuelName)} (${ex.fuelUnit})`
                        ),
                      ].join(' + ')
                    : formatDeviceFuelBadge(boiler);

                  return (
                    <div
                      key={boiler.deviceId || `boiler-${idx}`}
                      className="p-2.5 sm:px-4 sm:py-3 space-y-2 hover:bg-slate-50/40 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isMulti
                                ? 'bg-purple-600'
                                : pMode === 'diesel'
                                ? 'bg-amber-600'
                                : pMode === 'cng'
                                ? 'bg-sky-600'
                                : pMode === 'lng'
                                ? 'bg-cyan-600'
                                : pMode === 'lpg'
                                ? 'bg-orange-600'
                                : pMode === 'sng'
                                ? 'bg-violet-600'
                                : pMode === 'solid'
                                ? 'bg-stone-500'
                                : 'bg-orange-500'
                            }`}
                          />
                          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {boiler.deviceName}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                            · {badgeText}
                          </span>
                          {(steamPerHr !== null || fuelPerHr !== null) && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-800 dark:text-orange-200 tabular-nums">
                              · {steamPerHr !== null ? `${formatNumber(steamPerHr, 1)} kg/hr` : ''}
                              {steamPerHr !== null && fuelPerHr !== null ? ' · ' : ''}
                              {fuelPerHr !== null
                                ? `${formatNumber(fuelPerHr, 2)} ${boiler.fuelUnit}/hr`
                                : ''}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-orange-800 dark:text-orange-200 font-medium tabular-nums">
                          {!unitCostUnlocked &&
                            renderInlineRateBadge(boiler.fuelUnitCost, boiler.fuelUnit)}
                          {(yieldPerFuel !== null ||
                            costPerKg !== null ||
                            totalBoilerFuelCost > 0) && (
                            <span>
                              {yieldPerFuel !== null &&
                                `${formatNumber(yieldPerFuel, 2)} kg/${boiler.fuelUnit}`}
                              {yieldPerFuel !== null && costPerKg !== null && ' · '}
                              {costPerKg !== null && `৳${formatNumber(costPerKg, 2)}/kg`}
                              {isMulti && totalBoilerFuelCost > 0 && (
                                <span className="ml-1.5 text-slate-900 dark:text-slate-100 font-semibold">
                                  ({formatCurrency(totalBoilerFuelCost)})
                                </span>
                              )}
                            </span>
                          )}
                          {isAdmin && boiler.extraFuels.length < 5 && (
                            <button
                              type="button"
                              onClick={() => handleAddDeviceExtraFuel('boilers', idx)}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-orange-200 dark:border-orange-800/70 bg-orange-50/70 dark:bg-orange-950/30 text-[11px] font-medium text-orange-800 dark:text-orange-200 hover:bg-orange-100 dark:hover:bg-orange-900/50 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              Add Fuel
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        className={`grid gap-2 ${
                          unitCostUnlocked
                            ? 'grid-cols-2 lg:grid-cols-5'
                            : 'grid-cols-2 lg:grid-cols-4'
                        }`}
                      >
                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Run Hrs (0–24)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={boiler.operatingHours}
                              onChange={(e) =>
                                handleBoilerUnitChange(
                                  idx,
                                  'operatingHours',
                                  e.target.value
                                )
                              }
                              placeholder="0"
                              aria-label={`${boiler.deviceName} operating hours`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              hrs
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Steam (kg)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={boiler.steamKg}
                              onChange={(e) =>
                                handleBoilerUnitChange(idx, 'steamKg', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${boiler.deviceName} steam kg`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              kg
                            </span>
                          </div>
                        </div>

                        {unitCostUnlocked && (
                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              {isMulti ? `${primaryFuelLabel} Rate` : 'Fuel Rate'}
                            </label>
                            {renderEditableRateInput(
                              boiler.fuelUnitCost,
                              (v) => handleBoilerUnitChange(idx, 'fuelUnitCost', v),
                              boiler.fuelUnit,
                              `${boiler.deviceName} ${primaryFuelLabel} rate`
                            )}
                          </div>
                        )}

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            {isMulti
                              ? `${primaryFuelLabel} (${boiler.fuelUnit})`
                              : `Fuel (${boiler.fuelUnit})`}
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={boiler.fuelQty}
                              onChange={(e) =>
                                handleBoilerUnitChange(idx, 'fuelQty', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${boiler.deviceName} ${primaryFuelLabel} quantity`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              {boiler.fuelUnit}
                            </span>
                          </div>
                        </div>

                        <div className={unitCostUnlocked ? 'col-span-2 lg:col-span-1' : ''}>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            {isMulti ? `${primaryFuelLabel} Cost` : 'Fuel Cost (৳)'}
                          </label>
                          <div
                            className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                              !unitCostUnlocked
                                ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
                            }`}
                          >
                            <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              ৳
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              readOnly={!unitCostUnlocked}
                              tabIndex={!unitCostUnlocked ? -1 : undefined}
                              value={boiler.fuelCost}
                              onChange={(e) =>
                                handleBoilerUnitChange(idx, 'fuelCost', e.target.value)
                              }
                              placeholder="0.00"
                              aria-label={`${boiler.deviceName} ${primaryFuelLabel} cost`}
                              className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                !unitCostUnlocked
                                  ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                                  : 'text-slate-900 dark:text-slate-100 bg-transparent'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {boiler.extraFuels.map((ex, exIdx) => {
                        const exLabel = getFuelLabel(ex.fuelMode, ex.fuelUnit, ex.fuelName);
                        const exQtyVal = Number(ex.qty) || 0;
                        const exUnitOptions = getUnitOptionsForFuelMode(ex.fuelMode);
                        return (
                          <div
                            key={`${boiler.deviceId}-ex-${exIdx}`}
                            className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-800 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-700 dark:text-slate-300">
                                  Fuel #{exIdx + 2}:
                                </span>
                                {isAdmin ? (
                                  <>
                                    <select
                                      value={ex.fuelMode}
                                      onChange={(e) =>
                                        handleDeviceExtraFuelChange(
                                          'boilers',
                                          idx,
                                          exIdx,
                                          'fuelMode',
                                          e.target.value
                                        )
                                      }
                                      aria-label={`${boiler.deviceName} fuel ${exIdx + 2} type`}
                                      className="h-6 px-1.5 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                                    >
                                      {SINGLE_FUEL_OPTIONS.map((o) => (
                                        <option key={o.mode} value={o.mode}>
                                          {o.label}
                                        </option>
                                      ))}
                                    </select>
                                    {ex.fuelMode === 'solid' && (
                                      <input
                                        type="text"
                                        maxLength={40}
                                        value={ex.fuelName || ''}
                                        placeholder="Solid fuel name"
                                        onChange={(e) =>
                                          handleDeviceExtraFuelChange(
                                            'boilers',
                                            idx,
                                            exIdx,
                                            'fuelName',
                                            e.target.value
                                          )
                                        }
                                        aria-label={`${boiler.deviceName} fuel ${exIdx + 2} solid fuel name`}
                                        className="h-6 w-32 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                                      />
                                    )}
                                    {exUnitOptions.length > 1 && (
                                      <select
                                        value={ex.fuelUnit}
                                        onChange={(e) =>
                                          handleDeviceExtraFuelChange(
                                            'boilers',
                                            idx,
                                            exIdx,
                                            'fuelUnit',
                                            e.target.value
                                          )
                                        }
                                        aria-label={`${boiler.deviceName} fuel ${exIdx + 2} unit`}
                                        className="h-6 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-teal-600"
                                      >
                                        {exUnitOptions.map((uOpt) => (
                                          <option key={uOpt} value={uOpt}>
                                            {uOpt}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                                    {exLabel} ({ex.fuelUnit})
                                  </span>
                                )}
                                {exQtyVal > 0 && steamVal > 0 && (
                                  <span className="text-slate-400 tabular-nums">
                                    ({formatNumber(steamVal / exQtyVal, 2)} kg/{ex.fuelUnit})
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {!unitCostUnlocked &&
                                  renderInlineRateBadge(ex.unitCost, ex.fuelUnit)}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemoveDeviceExtraFuel('boilers', idx, exIdx)
                                    }
                                    title="Remove extra fuel"
                                    aria-label={`Remove ${exLabel} from ${boiler.deviceName}`}
                                    className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            <div
                              className={`grid gap-2 ${
                                unitCostUnlocked ? 'grid-cols-2 lg:grid-cols-3' : 'grid-cols-2'
                              }`}
                            >
                              {unitCostUnlocked && (
                                <div>
                                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                    {exLabel} Rate
                                  </label>
                                  {renderEditableRateInput(
                                    ex.unitCost,
                                    (v) =>
                                      handleDeviceExtraFuelChange(
                                        'boilers',
                                        idx,
                                        exIdx,
                                        'unitCost',
                                        v
                                      ),
                                    ex.fuelUnit,
                                    `${boiler.deviceName} ${exLabel} rate`
                                  )}
                                </div>
                              )}

                              <div>
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                  {exLabel} ({ex.fuelUnit})
                                </label>
                                <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={ex.qty}
                                    onChange={(e) =>
                                      handleDeviceExtraFuelChange(
                                        'boilers',
                                        idx,
                                        exIdx,
                                        'qty',
                                        e.target.value
                                      )
                                    }
                                    placeholder="0"
                                    aria-label={`${boiler.deviceName} ${exLabel} quantity`}
                                    className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                                  />
                                  <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                                    {ex.fuelUnit}
                                  </span>
                                </div>
                              </div>

                              <div>
                                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                                  {exLabel} Cost (৳)
                                </label>
                                <div
                                  className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                                    !unitCostUnlocked
                                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
                                  }`}
                                >
                                  <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                                    ৳
                                  </span>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    readOnly={!unitCostUnlocked}
                                    tabIndex={!unitCostUnlocked ? -1 : undefined}
                                    value={ex.cost}
                                    onChange={(e) =>
                                      handleDeviceExtraFuelChange(
                                        'boilers',
                                        idx,
                                        exIdx,
                                        'cost',
                                        e.target.value
                                      )
                                    }
                                    placeholder="0.00"
                                    aria-label={`${boiler.deviceName} ${exLabel} cost`}
                                    className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                      !unitCostUnlocked
                                        ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                                        : 'text-slate-900 dark:text-slate-100 bg-transparent'
                                    }`}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {(() => {
                        const boilerHints: { level: 'error' | 'warn' | 'info'; text: string }[] = [];
                        if (bHrsVal > 24) {
                          boilerHints.push({
                            level: 'error',
                            text: 'Boiler operating hours cannot exceed 24 hrs/day.',
                          });
                        } else if (bHrsVal > 0 && steamVal === 0 && anyFuelQty === 0) {
                          boilerHints.push({
                            level: 'warn',
                            text: 'Run hours logged with 0 kg steam and 0 fuel — verify readings.',
                          });
                        }
                        if (anyFuelQty > 0 && totalBoilerFuelCost === 0) {
                          boilerHints.push({
                            level: 'warn',
                            text: 'Fuel quantity logged with ৳0 fuel cost — verify fuel unit rate.',
                          });
                        }
                        if (boilerHints.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                            {boilerHints.map((h, hIdx) => (
                              <span
                                key={hIdx}
                                className={`inline-flex items-center gap-1 font-medium ${
                                  h.level === 'error'
                                    ? 'text-rose-700 dark:text-rose-300'
                                    : 'text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {h.text}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* STEP 5: WATER / DEEP PUMPS */}
        {showWaterPumpSection && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('waterPumps')}
              className="w-full px-3 sm:px-4 py-2 bg-cyan-50/40 dark:bg-cyan-950/30 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-left cursor-pointer hover:bg-cyan-50/70 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                <Droplets className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                5. Water / Deep Pumps ({genDraft.waterPumps.length})
              </span>
              <span className="inline-flex items-center gap-2 font-semibold text-cyan-900 dark:text-cyan-200 tabular-nums text-[11px]">
                {(waterPumpTotals.totalConsInWaterUnit > 0 ||
                  waterPumpTotals.totalCost > 0) && (
                  <span>
                    {formatNumber(waterPumpTotals.totalConsInWaterUnit)}{' '}
                    {waterPumpTotals.waterUnit}
                    {waterPumpTotals.totalCost > 0 &&
                      ` · ${formatCurrency(waterPumpTotals.totalCost)}`}
                  </span>
                )}
                {collapsedSections.waterPumps ? (
                  <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                ) : (
                  <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                )}
              </span>
            </button>

            {!collapsedSections.waterPumps && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {genDraft.waterPumps.map((pump, idx) => {
                  const pHrs = Number(pump.operatingHours) || 0;
                  const pCons = Number(pump.consumption) || 0;
                  const pCost = Number(pump.cost) || 0;
                  const flowPerHr = pHrs > 0 && pCons > 0 ? pCons / pHrs : null;
                  const pumpHints: { level: 'error' | 'warn'; text: string }[] = [];
                  if (pHrs > 24) {
                    pumpHints.push({
                      level: 'error',
                      text: 'Pump operating hours cannot exceed 24 hrs/day.',
                    });
                  } else if (pHrs > 0 && pCons === 0) {
                    pumpHints.push({
                      level: 'warn',
                      text: `Run hours logged with 0 ${pump.unit} — verify meter reading.`,
                    });
                  }
                  if (pCons > 0 && pCost === 0) {
                    pumpHints.push({
                      level: 'warn',
                      text: 'Volume logged with ৳0 cost — verify unit rate.',
                    });
                  }

                  return (
                    <div
                      key={pump.deviceId || `pump-${idx}`}
                      className="p-2.5 sm:px-4 sm:py-3 space-y-2 hover:bg-slate-50/40 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="w-2 h-2 rounded-sm bg-cyan-600 shrink-0" />
                          <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {pump.deviceName}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                            ({pump.unit})
                          </span>
                          {flowPerHr !== null && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-800 dark:text-cyan-200 tabular-nums">
                              · {formatNumber(flowPerHr, 2)} {pump.unit}/hr
                            </span>
                          )}
                        </div>

                        {!unitCostUnlocked &&
                          renderInlineRateBadge(pump.unitCost, pump.unit)}
                      </div>

                      <div
                        className={`grid gap-2 ${
                          unitCostUnlocked
                            ? 'grid-cols-2 lg:grid-cols-4'
                            : 'grid-cols-2 sm:grid-cols-3'
                        }`}
                      >
                        {unitCostUnlocked && (
                          <div>
                            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                              Unit Rate
                            </label>
                            {renderEditableRateInput(
                              pump.unitCost,
                              (v) => handleWaterPumpChange(idx, 'unitCost', v),
                              pump.unit,
                              `${pump.deviceName} rate`
                            )}
                          </div>
                        )}

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Usage ({pump.unit})
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={pump.consumption}
                              onChange={(e) =>
                                handleWaterPumpChange(idx, 'consumption', e.target.value)
                              }
                              placeholder="0"
                              aria-label={`${pump.deviceName} usage ${pump.unit}`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              {pump.unit}
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Run Hrs (0–24)
                          </label>
                          <div className="flex items-stretch h-8 sm:h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-teal-600/20">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={pump.operatingHours}
                              onChange={(e) =>
                                handleWaterPumpChange(
                                  idx,
                                  'operatingHours',
                                  e.target.value
                                )
                              }
                              placeholder="0"
                              aria-label={`${pump.deviceName} operating hours`}
                              className="w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums bg-transparent focus:outline-none"
                            />
                            <span className="px-2 bg-slate-50 dark:bg-slate-800/60 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              hrs
                            </span>
                          </div>
                        </div>

                        <div className={unitCostUnlocked ? '' : 'col-span-2 sm:col-span-1'}>
                          <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                            Cost (৳)
                          </label>
                          <div
                            className={`flex items-stretch h-8 sm:h-9 rounded-md border overflow-hidden ${
                              !unitCostUnlocked
                                ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60'
                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-teal-600/20'
                            }`}
                          >
                            <span className="px-2 bg-slate-100/80 dark:bg-slate-800/70 border-r border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center shrink-0">
                              ৳
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              readOnly={!unitCostUnlocked}
                              tabIndex={!unitCostUnlocked ? -1 : undefined}
                              value={pump.cost}
                              onChange={(e) =>
                                handleWaterPumpChange(idx, 'cost', e.target.value)
                              }
                              placeholder="0.00"
                              aria-label={`${pump.deviceName} cost`}
                              className={`w-full min-w-0 px-2 text-xs sm:text-sm text-right font-mono-num tabular-nums font-semibold focus:outline-none ${
                                !unitCostUnlocked
                                  ? 'text-teal-800 dark:text-teal-200 bg-transparent cursor-not-allowed'
                                  : 'text-slate-900 dark:text-slate-100 bg-transparent'
                              }`}
                            />
                          </div>
                        </div>
                      </div>

                      {pumpHints.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                          {pumpHints.map((h, hIdx) => (
                            <span
                              key={hIdx}
                              className={`inline-flex items-center gap-1 font-medium ${
                                h.level === 'error'
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {h.text}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* OTHER ALLOWED UTILITIES (GAS, ETC.) */}
        {otherUtilities.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('other')}
              className="w-full px-3 sm:px-4 py-2 bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-left cursor-pointer hover:bg-slate-100/70 transition-colors"
            >
              <span className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                {showWaterPumpSection ? '6' : '5'}. Other Utilities ({otherUtilities.length})
              </span>
              {collapsedSections.other ? (
                <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              ) : (
                <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              )}
            </button>
            {!collapsedSections.other && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {otherUtilities.map((util) => renderStandardUtilityRow(util))}
              </div>
            )}
          </div>
        )}

        {/* STEP 6: SINGLE DAILY NOTE & SAVE */}
        <div className="px-3 sm:px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          <input
            type="text"
            maxLength={300}
            value={genDraft.note}
            onChange={(e) => {
              editVersionRef.current += 1;
              setAutoSaveMsg(null);
              setFeedback(null);
              setGenDirty(true);
              setGenDraft((prev) => ({ ...prev, note: e.target.value }));
            }}
            placeholder="Optional daily note (e.g. maintenance, outage, shift remark)..."
            aria-label="Daily note"
            className="w-full h-8 sm:h-9 px-2.5 text-xs sm:text-sm bg-slate-50/70 dark:bg-slate-800/50 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
          />
        </div>

        <div className="px-3 sm:px-4 py-3 bg-slate-50 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex-1 space-y-0.5">
            {feedback && (
              <div
                className={`inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium ${
                  feedback.type === 'success' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}
            {!feedback && (draftHoursCompleteness.eligible > 0 || draftHoursCompleteness.warnings > 0) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {draftHoursCompleteness.eligible > 0 && (
                  <span
                    className={`inline-flex items-center gap-1 ${
                      draftHoursCompleteness.filled === draftHoursCompleteness.eligible
                        ? 'text-emerald-700 dark:text-emerald-300 font-medium'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Clock className="w-3 h-3 shrink-0" />
                    Hrs:{' '}
                    <strong className="font-mono-num">
                      {draftHoursCompleteness.filled}/{draftHoursCompleteness.eligible}
                    </strong>{' '}
                    active
                  </span>
                )}
                {draftHoursCompleteness.warnings > 0 && (
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {draftHoursCompleteness.warnings} check
                    {draftHoursCompleteness.warnings === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">

            {sheetsConfig &&
              Boolean(sheetsConfig.webhookUrl?.trim()) &&
              (profile?.role === 'admin' ||
                (profile?.role === 'entry' && (profile.companies || []).length > 0)) && (
              <button
                type="button"
                disabled={syncingSheets}
                onClick={() => void handleOpenSyncSheets()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                {syncingSheets ? 'Pushing...' : 'Push Sheets'}
              </button>
            )}

            {hasUnsavedChanges && (
              <button
                type="button"
                disabled={saving}
                onClick={handleResetForm}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 bg-teal-700 text-white text-xs sm:text-sm font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving
                ? 'Saving...'
                : isEditingExisting
                ? 'Update & Sync'
                : 'Save & Sync'}
            </button>
          </div>
        </div>
      </form>

      {/* Clean Monthly Entries History */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-3 sm:px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
              {formatMonthTitle(selectedMonth)} — Logged Days (
              {formatNumber(monthlyGroupedDates.length, 0)})
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="recent-company-filter" className="text-xs text-slate-600 dark:text-slate-400">
              Factory:
            </label>
            <select
              id="recent-company-filter"
              value={logFactoryFilter}
              onChange={(e) => setLogFactoryFilter(e.target.value)}
              className="px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="SELECTED">{selectedCompany} Only</option>
              {allowedCompanies.length > 1 && (
                <option value="ALL">All Assigned Factories</option>
              )}
              {allowedCompanies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {monthlyGroupedDates.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            No entries logged for {formatMonthTitle(selectedMonth)} yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {monthlyGroupedDates.map((group) => (
              <div key={group.date}>
                <div className="px-3 sm:px-4 py-2 bg-slate-50 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800/70">
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatDate(group.date)}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatNumber(group.items.length, 0)}{' '}
                      {group.items.length === 1 ? 'utility' : 'utilities'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs sm:text-sm font-bold text-teal-800 dark:text-teal-200 tabular-nums">
                      {formatCurrency(group.totalCost)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const comp =
                          group.items[0]?.company || group.generations[0]?.company;
                        switchContextWithFlush(group.date, comp);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  </div>
                </div>

                {group.items.length > 0 && (
                  <>
                    {/* Mobile Compact Cards */}
                    <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800/70">
                      {group.items.map((entry) => {
                        const matchedUtil = utilities.find(
                          (u) => u.id === entry.utilityId
                        );
                        const unitLabel = matchedUtil?.unit || entry.unit;
                        const entryHrs = Number(entry.operatingHours) || 0;
                        return (
                          <div
                            key={`mob-${entry.id}`}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100 truncate">
                                <span
                                  className="w-2 h-2 rounded-sm shrink-0"
                                  style={{
                                    backgroundColor: matchedUtil?.color || '#64748B',
                                  }}
                                />
                                <span className="truncate">
                                  {matchedUtil?.name || entry.utilityName}
                                </span>
                                <span className="text-slate-400 font-normal truncate">
                                  · {entry.company}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                                {formatNumber(entry.consumption)} {unitLabel}
                                {entryHrs > 0 ? ` · ${formatNumber(entryHrs, 1)}h` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                                {formatCurrency(entry.cost)}
                              </span>
                              {confirmDeleteId === entry.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingId === entry.id}
                                    onClick={() => void handleDeleteEntry(entry.id)}
                                    className="px-1.5 py-0.5 text-[11px] font-medium bg-rose-600 text-white rounded cursor-pointer"
                                  >
                                    Del
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(entry.id)}
                                  aria-label="Delete entry"
                                  className="p-1 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Table */}
                    <div className="hidden sm:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-100 dark:border-slate-800/70 text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                            <th className="py-1.5 px-4">Factory</th>
                            <th className="py-1.5 px-3">Utility</th>
                            <th className="py-1.5 px-3 text-right">Usage</th>
                            <th className="py-1.5 px-3 text-right">Run Hrs</th>
                            <th className="py-1.5 px-3 text-right">Rate/Hr</th>
                            <th className="py-1.5 px-3 text-right">Unit Rate</th>
                            <th className="py-1.5 px-3 text-right">Cost</th>
                            <th className="py-1.5 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs sm:text-sm">
                          {group.items.map((entry) => {
                            const matchedUtil = utilities.find(
                              (u) => u.id === entry.utilityId
                            );
                            const unitLabel = matchedUtil?.unit || entry.unit;
                            const unitCost =
                              entry.consumption > 0
                                ? entry.cost / entry.consumption
                                : typeof entry.unitCost === 'number'
                                ? entry.unitCost
                                : null;
                            const entryHrs = Number(entry.operatingHours) || 0;
                            const ratePerHr =
                              entryHrs > 0 && entry.consumption > 0
                                ? entry.consumption / entryHrs
                                : null;

                            return (
                              <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70">
                                <td className="py-1.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {entry.company}
                                </td>
                                <td className="py-1.5 px-3 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-2 text-slate-800 dark:text-slate-200">
                                    <span
                                      className="w-2 h-2 rounded-sm shrink-0"
                                      style={{
                                        backgroundColor: matchedUtil?.color || '#64748B',
                                      }}
                                    />
                                    {matchedUtil?.name || entry.utilityName}
                                  </span>
                                </td>
                                <td className="py-1.5 px-3 text-right tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                  {formatNumber(entry.consumption)} {unitLabel}
                                </td>
                                <td className="py-1.5 px-3 text-right tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {entryHrs > 0 ? `${formatNumber(entryHrs, 1)} hr` : '—'}
                                </td>
                                <td className="py-1.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                  {ratePerHr !== null
                                    ? `${formatNumber(ratePerHr, 2)} ${unitLabel}/hr`
                                    : '—'}
                                </td>
                                <td className="py-1.5 px-3 text-right tabular-nums text-teal-800 dark:text-teal-200 font-medium whitespace-nowrap">
                                  {unitCost !== null
                                    ? `৳ ${formatNumber(unitCost, 2)}/${unitLabel}`
                                    : '—'}
                                </td>
                                <td className="py-1.5 px-3 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {formatCurrency(entry.cost)}
                                </td>
                                <td className="py-1.5 px-4 text-right whitespace-nowrap">
                                  {confirmDeleteId === entry.id ? (
                                    <div className="inline-flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={deletingId === entry.id}
                                        onClick={() => void handleDeleteEntry(entry.id)}
                                        className="px-2 py-0.5 text-xs font-medium bg-rose-600 text-white rounded hover:bg-rose-700 cursor-pointer"
                                      >
                                        {deletingId === entry.id
                                          ? 'Deleting...'
                                          : 'Confirm'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="text-xs text-slate-600 dark:text-slate-400 cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(entry.id)}
                                      title="Delete entry"
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Delete
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {group.generations.length > 0 && (
                  <div className="px-4 sm:px-5 py-2.5 bg-slate-50/50 dark:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800/70 space-y-1.5">
                    {group.generations.map((gen) => {
                      const steamRate =
                        gen.steamKg > 0 && gen.boilerFuelCost > 0
                          ? gen.boilerFuelCost / gen.steamKg
                          : null;
                      const genFuelTotalCost = gen.generatorFuelCost || 0;
                      const genCompanyObj = companies.find(
                        (c) => c.name === gen.company
                      );
                      const genTariffOrder = resolveGridTariffOrder(
                        genCompanyObj,
                        tariffOrderByCompany[gen.company]
                      );
                      const gridRows = sortGridReadingsByTariffOrder(
                        parseGridBreakdownJson(gen.gridProviderBreakdown),
                        genTariffOrder,
                        genCompanyObj?.gridProviders || []
                      );
                      const parsedHistoryUnits = parseUnitReadingsJson(gen.unitReadings);
                      const histGenerators =
                        parsedHistoryUnits.generatorUnits &&
                        parsedHistoryUnits.generatorUnits.length > 0
                          ? parsedHistoryUnits.generatorUnits
                          : [
                              ...(parsedHistoryUnits.dieselGenUnits || []),
                              ...(parsedHistoryUnits.gasGenUnits || []),
                            ];
                      const histBoilers = parsedHistoryUnits.boilerUnits || [];
                      const histSolars = parsedHistoryUnits.solarUnitDetails || [];
                      const histWaterPumps = parsedHistoryUnits.waterPumpUnits || [];

                      return (
                        <div
                          key={gen.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 rounded-lg px-3 py-2"
                        >
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {gen.company}:
                            </span>
                            {gridRows.length > 0 && (
                              <span className="text-blue-800 dark:text-blue-200">
                                Grid (
                                {gridRows
                                  .map((r) => {
                                    const t =
                                      r.tariff === 'peak'
                                        ? ' Peak'
                                        : r.tariff === 'offPeak'
                                        ? ' Off-Peak'
                                        : '';
                                    const rHrs = Number(r.operatingHours) || 0;
                                    return `${r.provider}${t}: ${formatNumber(r.kwh)} kWh${
                                      rHrs > 0 ? ` / ${formatNumber(rHrs, 1)}h` : ''
                                    }`;
                                  })
                                  .join(' · ')}
                                )
                              </span>
                            )}
                            {histGenerators.length > 0 ? (
                              histGenerators.map((g, gIdx) => {
                                const gCost = getGenReadingTotalCost(g);
                                const gHrs = Number(g.operatingHours) || 0;
                                if ((g.kwh || 0) <= 0 && gCost <= 0 && gHrs <= 0) return null;
                                const gAvgKw =
                                  gHrs > 0 && (g.kwh || 0) > 0
                                    ? g.kwh / gHrs
                                    : null;
                                return (
                                  <span key={`hist-gen-${gIdx}`}>
                                    {g.deviceName || `Gen #${gIdx + 1}`}:{' '}
                                    <strong>{formatNumber(g.kwh)} kWh</strong>
                                    {gHrs > 0 && ` · ${formatNumber(gHrs, 1)}h`}
                                    {gAvgKw !== null && ` (${formatNumber(gAvgKw, 1)} kW)`}
                                    {gCost > 0 && ` · ${formatCurrency(gCost)}`}
                                  </span>
                                );
                              })
                            ) : (
                              (gen.generatorCount > 0 || gen.generatorKwh > 0) && (
                                <span>
                                  Gen: <strong>{formatNumber(gen.generatorKwh)} kWh</strong>
                                  {(gen.generatorOperatingHours || 0) > 0 &&
                                    ` · ${formatNumber(Number(gen.generatorOperatingHours) || 0, 1)}h`}
                                  {genFuelTotalCost > 0 &&
                                    ` (${formatCurrency(genFuelTotalCost)})`}
                                </span>
                              )
                            )}
                            {(gen.solarKwh > 0 ||
                              gen.solarSystemCount > 0 ||
                              (gen.solarOperatingHours || 0) > 0) && (
                              <span className="text-emerald-700 dark:text-emerald-300">
                                Solar: <strong>{formatNumber(gen.solarKwh)} kWh</strong>
                                {(() => {
                                  const sHrs =
                                    gen.solarOperatingHours ||
                                    histSolars.reduce(
                                      (acc, s) => acc + (Number(s.operatingHours) || 0),
                                      0
                                    );
                                  if (sHrs <= 0) return null;
                                  const sKw = gen.solarKwh > 0 ? gen.solarKwh / sHrs : null;
                                  return ` · ${formatNumber(sHrs, 1)}h${
                                    sKw !== null ? ` (${formatNumber(sKw, 1)} kW)` : ''
                                  }`;
                                })()}
                                {gen.solarSavings > 0 &&
                                  ` (Saved ${formatCurrency(gen.solarSavings)})`}
                              </span>
                            )}
                            {histBoilers.length > 0 ? (
                              histBoilers.map((b, bIdx) => {
                                const bCost = getBoilerReadingTotalCost(b);
                                const bHrs = Number(b.operatingHours) || 0;
                                if ((b.steamKg || 0) <= 0 && bCost <= 0 && bHrs <= 0) return null;
                                const bRateHr =
                                  bHrs > 0 && (b.steamKg || 0) > 0
                                    ? b.steamKg / bHrs
                                    : null;
                                return (
                                  <span key={`hist-boiler-${bIdx}`}>
                                    {b.deviceName || `Boiler #${bIdx + 1}`}:{' '}
                                    <strong>{formatNumber(b.steamKg)} kg</strong>
                                    {bHrs > 0 && ` · ${formatNumber(bHrs, 1)}h`}
                                    {bRateHr !== null && ` (${formatNumber(bRateHr, 1)} kg/hr)`}
                                    {bCost > 0 && ` · ${formatCurrency(bCost)}`}
                                  </span>
                                );
                              })
                            ) : (
                              (gen.boilerCount > 0 || gen.steamKg > 0 || gen.boilerFuelCost > 0) && (
                                <span>
                                  Steam: <strong>{formatNumber(gen.steamKg)} kg</strong>
                                  {(gen.boilerOperatingHours || 0) > 0 &&
                                    ` · ${formatNumber(Number(gen.boilerOperatingHours) || 0, 1)}h`}
                                  {gen.boilerFuelCost > 0 &&
                                    ` (${formatCurrency(gen.boilerFuelCost)})`}
                                  {steamRate !== null &&
                                    ` · ৳${formatNumber(steamRate, 2)}/kg`}
                                </span>
                              )
                            )}
                            {histWaterPumps.length > 0 &&
                              histWaterPumps.map((wp, wIdx) => {
                                const wCons = Number(wp.consumption) || 0;
                                const wHrs = Number(wp.operatingHours) || 0;
                                const wCost = Number(wp.cost) || 0;
                                if (wCons <= 0 && wHrs <= 0 && wCost <= 0) return null;
                                return (
                                  <span key={`hist-wp-${wIdx}`} className="text-cyan-800 dark:text-cyan-200">
                                    {wp.deviceName || `Deep Pump #${wIdx + 1}`}:{' '}
                                    <strong>
                                      {formatNumber(wCons)} {wp.unit}
                                    </strong>
                                    {wHrs > 0 && ` · ${formatNumber(wHrs, 1)}h`}
                                    {wCost > 0 && ` · ${formatCurrency(wCost)}`}
                                  </span>
                                );
                              })}
                          </div>

                          <div className="flex items-center gap-2">
                            {confirmDeleteGenId === gen.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={genDeleting}
                                  onClick={() => void handleDeleteGeneration(gen.id)}
                                  className="px-2 py-0.5 bg-rose-600 text-white rounded font-medium cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteGenId(null)}
                                  className="text-slate-500 dark:text-slate-400 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteGenId(gen.id)}
                                className="inline-flex items-center gap-1 font-medium text-rose-700 dark:text-rose-300 hover:underline cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Password Verification Modal for Unlocking Locked Unit Rates */}
      {unlockModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlock-modal-title"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                </div>
                <div>
                  <h3
                    id="unlock-modal-title"
                    className="text-base font-bold text-slate-900 dark:text-slate-100"
                  >
                    Unlock Unit Rates
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[260px]">
                    {user?.email || 'Current user'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => setUnlockModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {hasPasswordProvider(user) ? (
              <form onSubmit={handleVerifyPasswordUnlock} className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Enter your account password to unlock and update fixed Unit Rates for{' '}
                  <strong>{selectedCompany}</strong>.
                </p>

                <div>
                  <label
                    htmlFor="unlock-unit-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="unlock-unit-password"
                      type={showUnlockPassword ? 'text' : 'password'}
                      autoFocus
                      value={unlockPassword}
                      onChange={(e) => {
                        setUnlockPassword(e.target.value);
                        setUnlockError(null);
                      }}
                      placeholder="Enter your password"
                      className="w-full h-10 pl-3.5 pr-10 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowUnlockPassword((prev) => !prev)}
                      aria-label={
                        showUnlockPassword ? 'Hide password' : 'Show password'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showUnlockPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {unlockError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{unlockError}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={unlockBusy}
                    onClick={() => setUnlockModalOpen(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={unlockBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    {unlockBusy ? 'Verifying...' : 'Unlock'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Your account does not have a password set yet. Open <strong>User Profile → Password &amp; Account Security</strong> and click <strong>Send Password Setup Email</strong> to create your password first.
                </p>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setUnlockModalOpen(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
