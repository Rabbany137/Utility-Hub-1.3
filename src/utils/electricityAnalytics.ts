import type {
  CompanyItem,
  GenerationEntry,
  GridProviderReading,
  GridTariffOrder,
  UtilityEntry,
  UtilityItem,
} from '../types';
import { formatMonthLabel, formatShortDate } from './formatters';
import { resolveGridTariffOrder } from './equipment';

export interface ElectricityTrendPoint {
  key: string;
  label: string;
  offPeakKwh: number;
  peakKwh: number;
  flatKwh: number;
  totalKwh: number;
  offPeakCost: number;
  peakCost: number;
  flatCost: number;
  totalCost: number;
  offPeakRate: number;
  peakRate: number;
  flatRate: number;
}

export interface ElectricityAnalyticsSummary {
  hasData: boolean;
  hasPeakOffPeak: boolean;
  hasFlatFallback: boolean;
  tariffOrder: GridTariffOrder;
  totalKwh: number;
  totalCost: number;
  offPeakKwh: number;
  offPeakCost: number;
  avgOffPeakRate: number;
  peakKwh: number;
  peakCost: number;
  avgPeakRate: number;
  flatKwh: number;
  flatCost: number;
  avgFlatRate: number;
  points: ElectricityTrendPoint[];
}

function parseGridBreakdown(raw?: string): GridProviderReading[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GridProviderReading[]) : [];
  } catch {
    return [];
  }
}

export function isElectricityUtility(u?: Pick<UtilityItem, 'id' | 'name' | 'unit'> | null): boolean {
  if (!u) return false;
  const id = (u.id || '').toLowerCase();
  const name = (u.name || '').toLowerCase();
  return id === 'electricity' || name.includes('electric') || name.includes('grid');
}

export function computeElectricityAnalytics({
  entries,
  generationEntries,
  companies,
  utilities,
  startDate,
  endDate,
  scopeCompanies,
  granularity = 'daily',
}: {
  entries: UtilityEntry[];
  generationEntries: GenerationEntry[];
  companies: CompanyItem[];
  utilities: UtilityItem[];
  startDate: string;
  endDate: string;
  scopeCompanies: string[];
  granularity?: 'daily' | 'monthly';
}): ElectricityAnalyticsSummary {
  const companyMap = new Map(companies.map((c) => [c.name, c]));
  const scopeSet = new Set(scopeCompanies);
  const elecUtilIds = new Set(
    utilities.filter((u) => isElectricityUtility(u)).map((u) => u.id)
  );
  elecUtilIds.add('electricity');

  const buckets = new Map<
    string,
    {
      key: string;
      offPeakKwh: number;
      peakKwh: number;
      flatKwh: number;
      offPeakCost: number;
      peakCost: number;
      flatCost: number;
    }
  >();

  const ensureBucket = (key: string) => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        key,
        offPeakKwh: 0,
        peakKwh: 0,
        flatKwh: 0,
        offPeakCost: 0,
        peakCost: 0,
        flatCost: 0,
      };
      buckets.set(key, b);
    }
    return b;
  };

  let totalOffPeakKwh = 0;
  let totalOffPeakCost = 0;
  let totalPeakKwh = 0;
  let totalPeakCost = 0;
  let totalFlatKwh = 0;
  let totalFlatCost = 0;

  // Track which (date ||| company) already have detailed grid breakdown so we never double-count UtilityEntry
  const coveredGridDays = new Set<string>();

  for (const gen of generationEntries) {
    if (gen.date < startDate || gen.date > endDate) continue;
    if (scopeSet.size > 0 && !scopeSet.has(gen.company)) continue;

    const slices = parseGridBreakdown(gen.gridProviderBreakdown).filter(
      (s) => (Number(s.kwh) || 0) > 0 || (Number(s.cost) || 0) > 0
    );
    if (slices.length === 0) continue;

    coveredGridDays.add(`${gen.date}|||${gen.company}`);
    const bucketKey = granularity === 'monthly' ? gen.date.slice(0, 7) : gen.date;
    const b = ensureBucket(bucketKey);

    for (const slice of slices) {
      const kwh = Math.max(0, Number(slice.kwh) || 0);
      const cost = Math.max(0, Number(slice.cost) || 0);
      if (slice.tariff === 'offPeak') {
        b.offPeakKwh += kwh;
        b.offPeakCost += cost;
        totalOffPeakKwh += kwh;
        totalOffPeakCost += cost;
      } else if (slice.tariff === 'peak') {
        b.peakKwh += kwh;
        b.peakCost += cost;
        totalPeakKwh += kwh;
        totalPeakCost += cost;
      } else {
        b.flatKwh += kwh;
        b.flatCost += cost;
        totalFlatKwh += kwh;
        totalFlatCost += cost;
      }
    }
  }

  for (const entry of entries) {
    if (entry.date < startDate || entry.date > endDate) continue;
    if (scopeSet.size > 0 && !scopeSet.has(entry.company)) continue;
    const isElec =
      elecUtilIds.has(entry.utilityId) ||
      entry.utilityName.toLowerCase().includes('electric') ||
      entry.utilityName.toLowerCase().includes('grid');
    if (!isElec) continue;
    if (coveredGridDays.has(`${entry.date}|||${entry.company}`)) continue;

    const kwh = Math.max(0, Number(entry.consumption) || 0);
    const cost = Math.max(0, Number(entry.cost) || 0);
    if (kwh <= 0 && cost <= 0) continue;

    const bucketKey = granularity === 'monthly' ? entry.date.slice(0, 7) : entry.date;
    const b = ensureBucket(bucketKey);
    b.flatKwh += kwh;
    b.flatCost += cost;
    totalFlatKwh += kwh;
    totalFlatCost += cost;
  }

  const scopedCompanyObjs =
    scopeCompanies.length > 0
      ? scopeCompanies.map((name) => companyMap.get(name)).filter((c): c is CompanyItem => Boolean(c))
      : companies;

  const hasPeakOffPeak =
    totalPeakKwh > 0 ||
    totalOffPeakKwh > 0 ||
    totalPeakCost > 0 ||
    totalOffPeakCost > 0 ||
    scopedCompanyObjs.some((c) => Boolean(c.gridHasPeakOffPeak));

  const tariffOrder: GridTariffOrder =
    scopedCompanyObjs.length === 1
      ? resolveGridTariffOrder(scopedCompanyObjs[0])
      : 'offPeakFirst';

  const points: ElectricityTrendPoint[] = Array.from(buckets.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((b) => {
      const totalKwh = b.offPeakKwh + b.peakKwh + b.flatKwh;
      const totalCost = b.offPeakCost + b.peakCost + b.flatCost;
      return {
        key: b.key,
        label:
          granularity === 'monthly'
            ? formatMonthLabel(b.key)
            : formatShortDate(b.key),
        offPeakKwh: Number(b.offPeakKwh.toFixed(2)),
        peakKwh: Number(b.peakKwh.toFixed(2)),
        flatKwh: Number(b.flatKwh.toFixed(2)),
        totalKwh: Number(totalKwh.toFixed(2)),
        offPeakCost: Number(b.offPeakCost.toFixed(2)),
        peakCost: Number(b.peakCost.toFixed(2)),
        flatCost: Number(b.flatCost.toFixed(2)),
        totalCost: Number(totalCost.toFixed(2)),
        offPeakRate: b.offPeakKwh > 0 ? Number((b.offPeakCost / b.offPeakKwh).toFixed(2)) : 0,
        peakRate: b.peakKwh > 0 ? Number((b.peakCost / b.peakKwh).toFixed(2)) : 0,
        flatRate: b.flatKwh > 0 ? Number((b.flatCost / b.flatKwh).toFixed(2)) : 0,
      };
    });

  const totalKwh = totalOffPeakKwh + totalPeakKwh + totalFlatKwh;
  const totalCost = totalOffPeakCost + totalPeakCost + totalFlatCost;

  return {
    hasData: totalKwh > 0 || totalCost > 0 || points.length > 0,
    hasPeakOffPeak,
    hasFlatFallback: totalFlatKwh > 0 || totalFlatCost > 0,
    tariffOrder,
    totalKwh,
    totalCost,
    offPeakKwh: totalOffPeakKwh,
    offPeakCost: totalOffPeakCost,
    avgOffPeakRate: totalOffPeakKwh > 0 ? totalOffPeakCost / totalOffPeakKwh : 0,
    peakKwh: totalPeakKwh,
    peakCost: totalPeakCost,
    avgPeakRate: totalPeakKwh > 0 ? totalPeakCost / totalPeakKwh : 0,
    flatKwh: totalFlatKwh,
    flatCost: totalFlatCost,
    avgFlatRate: totalFlatKwh > 0 ? totalFlatCost / totalFlatKwh : 0,
    points,
  };
}
