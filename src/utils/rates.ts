import type { UserUnitRate } from '../types';
import { toSafeFirestoreId } from './formatters';

export const BASELINE_RATE_DATE = '0000-00-00';

export function normalizeEffectiveDate(dateStr?: string | null): string {
  const trimmed = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  return BASELINE_RATE_DATE;
}

export function getRateScheduleDocId(
  prefix: 'crate' | 'rate',
  company: string,
  utilityId: string,
  effectiveDate?: string | null
): string {
  const norm = normalizeEffectiveDate(effectiveDate);
  if (norm === BASELINE_RATE_DATE) {
    return toSafeFirestoreId(prefix, `${company}__${utilityId}`);
  }
  return toSafeFirestoreId(prefix, `${company}__${utilityId}__${norm}`);
}

export function mergeRateSchedules(
  companyRates: UserUnitRate[],
  userUnitRates: UserUnitRate[]
): UserUnitRate[] {
  const byKey = new Map<string, UserUnitRate>();

  // Load legacy user-level rates first
  for (const r of userUnitRates) {
    if (!r.company || !r.utilityId) continue;
    const normDate = normalizeEffectiveDate(r.effectiveDate);
    const key = `${r.company}|||${r.utilityId}|||${normDate}`;
    byKey.set(key, {
      ...r,
      effectiveDate: normDate,
    });
  }

  // Shared company-wide rates override user-level rates for the same (company, utilityId, effectiveDate)
  for (const r of companyRates) {
    if (!r.company || !r.utilityId) continue;
    const normDate = normalizeEffectiveDate(r.effectiveDate);
    const key = `${r.company}|||${r.utilityId}|||${normDate}`;
    byKey.set(key, {
      ...r,
      effectiveDate: normDate,
    });
  }

  return Array.from(byKey.values());
}

export interface ResolvedRateMatch {
  unitCost: number;
  effectiveDate: string;
  source: 'exact' | 'prior' | 'earliest';
  rateRecord: UserUnitRate;
}

export function resolveEffectiveRateForDate(
  rates: UserUnitRate[],
  company: string,
  utilityId: string,
  targetDate: string
): ResolvedRateMatch | null {
  if (!company || !utilityId) return null;
  const matching = rates
    .filter((r) => r.company === company && r.utilityId === utilityId)
    .map((r) => ({
      record: r,
      effDate: normalizeEffectiveDate(r.effectiveDate),
    }))
    .sort((a, b) => b.effDate.localeCompare(a.effDate));

  if (matching.length === 0) return null;

  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? targetDate : '9999-99-99';

  for (const item of matching) {
    if (item.effDate <= cleanDate) {
      return {
        unitCost: item.record.unitCost,
        effectiveDate: item.effDate,
        source: item.effDate === cleanDate ? 'exact' : 'prior',
        rateRecord: item.record,
      };
    }
  }

  // Fallback to earliest known rate if targetDate predates all dated rates
  const earliest = matching[matching.length - 1];
  return {
    unitCost: earliest.record.unitCost,
    effectiveDate: earliest.effDate,
    source: 'earliest',
    rateRecord: earliest.record,
  };
}
