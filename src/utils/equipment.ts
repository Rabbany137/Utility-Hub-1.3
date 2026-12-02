import type {
  BoilerUnitReading,
  CompanyDeviceConfigs,
  CompanyItem,
  DeviceFuelMode,
  DeviceFuelReading,
  GenerationEntry,
  GenerationUnitReadings,
  GeneratorUnitReading,
  GridTariffOrder,
  GridTariffPeriod,
  PlantDeviceConfig,
  PlantDeviceFuelSpec,
  SingleDeviceFuelMode,
  SolarDeviceConfig,
  UtilityItem,
  WaterPumpDeviceConfig,
} from '../types';

export const SINGLE_FUEL_OPTIONS: Array<{
  mode: SingleDeviceFuelMode;
  label: string;
  shortLabel: string;
  defaultUnit: string;
}> = [
  { mode: 'gas', label: 'Natural Gas (m³)', shortLabel: 'Natural Gas', defaultUnit: 'm³' },
  { mode: 'cng', label: 'CNG (m³)', shortLabel: 'CNG', defaultUnit: 'm³' },
  { mode: 'lng', label: 'LNG (m³)', shortLabel: 'LNG', defaultUnit: 'm³' },
  { mode: 'lpg', label: 'LPG (kg)', shortLabel: 'LPG', defaultUnit: 'kg' },
  { mode: 'sng', label: 'SNG (m³)', shortLabel: 'SNG', defaultUnit: 'm³' },
  { mode: 'diesel', label: 'Diesel / HFO (L)', shortLabel: 'Diesel', defaultUnit: 'L' },
  { mode: 'solid', label: 'Solid Fuel (kg)', shortLabel: 'Solid Fuel', defaultUnit: 'kg' },
  { mode: 'electric', label: 'Electric (kWh)', shortLabel: 'Electric', defaultUnit: 'kWh' },
];

export const BOILER_FUEL_MODES: Array<{
  mode: DeviceFuelMode;
  label: string;
  shortLabel: string;
  defaultUnit: string;
  primaryMode?: SingleDeviceFuelMode;
  secondaryMode?: SingleDeviceFuelMode;
  secondaryUnit?: string;
}> = [
  { mode: 'gas', label: 'Natural Gas (m³)', shortLabel: 'Natural Gas', defaultUnit: 'm³' },
  { mode: 'cng', label: 'CNG (m³)', shortLabel: 'CNG', defaultUnit: 'm³' },
  { mode: 'lng', label: 'LNG (m³)', shortLabel: 'LNG', defaultUnit: 'm³' },
  { mode: 'lpg', label: 'LPG (kg)', shortLabel: 'LPG', defaultUnit: 'kg' },
  { mode: 'sng', label: 'SNG (m³)', shortLabel: 'SNG', defaultUnit: 'm³' },
  { mode: 'diesel', label: 'Diesel / HFO (L)', shortLabel: 'Diesel', defaultUnit: 'L' },
  {
    mode: 'multi',
    label: 'Multiple Fuels (2+ Fuels)',
    shortLabel: 'Multiple Fuels',
    defaultUnit: 'm³',
    primaryMode: 'gas',
    secondaryMode: 'diesel',
    secondaryUnit: 'L',
  },
  { mode: 'solid', label: 'Solid Fuel (kg)', shortLabel: 'Solid Fuel', defaultUnit: 'kg' },
  { mode: 'electric', label: 'Electric (kWh)', shortLabel: 'Electric', defaultUnit: 'kWh' },
];

export const GENERATOR_FUEL_MODES: Array<{
  mode: DeviceFuelMode;
  label: string;
  shortLabel: string;
  defaultUnit: string;
  primaryMode?: SingleDeviceFuelMode;
  secondaryMode?: SingleDeviceFuelMode;
  secondaryUnit?: string;
}> = [
  { mode: 'diesel', label: 'Diesel / HFO (L)', shortLabel: 'Diesel', defaultUnit: 'L' },
  { mode: 'gas', label: 'Natural Gas (m³)', shortLabel: 'Natural Gas', defaultUnit: 'm³' },
  { mode: 'cng', label: 'CNG (m³)', shortLabel: 'CNG', defaultUnit: 'm³' },
  { mode: 'lng', label: 'LNG (m³)', shortLabel: 'LNG', defaultUnit: 'm³' },
  { mode: 'lpg', label: 'LPG (kg)', shortLabel: 'LPG', defaultUnit: 'kg' },
  { mode: 'sng', label: 'SNG (m³)', shortLabel: 'SNG', defaultUnit: 'm³' },
  {
    mode: 'multi',
    label: 'Multiple Fuels (2+ Fuels)',
    shortLabel: 'Multiple Fuels',
    defaultUnit: 'm³',
    primaryMode: 'gas',
    secondaryMode: 'diesel',
    secondaryUnit: 'L',
  },
  { mode: 'solid', label: 'Solid Fuel (kg)', shortLabel: 'Solid Fuel', defaultUnit: 'kg' },
];

export function isMultiFuelMode(mode?: DeviceFuelMode): boolean {
  return mode === 'multi' || mode === 'dual';
}

export function isGasLikeFuelMode(mode: DeviceFuelMode): boolean {
  return (
    mode === 'gas' ||
    mode === 'cng' ||
    mode === 'lng' ||
    mode === 'lpg' ||
    mode === 'sng'
  );
}

export function getUnitOptionsForFuelMode(mode: DeviceFuelMode): string[] {
  switch (mode) {
    case 'cng':
    case 'sng':
      return ['m³', 'kg'];
    case 'lng':
      return ['m³', 'kg', 'L'];
    case 'lpg':
      return ['kg', 'L', 'm³'];
    default:
      return [];
  }
}

export function unitToFuelMode(unit?: string): SingleDeviceFuelMode {
  const normalized = (unit || '').trim().toLowerCase();
  if (normalized === 'l' || normalized === 'liter' || normalized === 'liters') return 'diesel';
  if (normalized === 'kg') return 'solid';
  if (normalized === 'kwh') return 'electric';
  return 'gas';
}

export function normalizeSingleFuelMode(
  raw: unknown,
  fallbackUnit?: string
): SingleDeviceFuelMode {
  if (
    raw === 'gas' ||
    raw === 'cng' ||
    raw === 'lng' ||
    raw === 'lpg' ||
    raw === 'sng' ||
    raw === 'diesel' ||
    raw === 'solid' ||
    raw === 'electric'
  ) {
    return raw;
  }
  return unitToFuelMode(fallbackUnit);
}

export function defaultUnitForFuelMode(mode: DeviceFuelMode): string {
  switch (mode) {
    case 'diesel':
      return 'L';
    case 'lpg':
    case 'solid':
      return 'kg';
    case 'electric':
      return 'kWh';
    case 'cng':
    case 'lng':
    case 'sng':
    case 'dual':
    case 'multi':
    case 'gas':
    default:
      return 'm³';
  }
}

export function sanitizeCustomFuelName(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().slice(0, 40);
  return cleaned || undefined;
}

export function getFuelLabelForUnit(unit: string, customName?: string): string {
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'l' || normalized === 'liter' || normalized === 'liters') return 'Diesel';
  if (normalized === 'm³' || normalized === 'm3') return 'Natural Gas';
  if (normalized === 'kg') return sanitizeCustomFuelName(customName) || 'Solid Fuel';
  if (normalized === 'kwh') return 'Electric';
  return unit;
}

export function getFuelLabel(
  mode?: DeviceFuelMode,
  unit?: string,
  customName?: string
): string {
  switch (mode) {
    case 'cng':
      return 'CNG';
    case 'lng':
      return 'LNG';
    case 'lpg':
      return 'LPG';
    case 'sng':
      return 'SNG';
    case 'gas':
      return 'Natural Gas';
    case 'diesel':
      return 'Diesel';
    case 'solid':
      return sanitizeCustomFuelName(customName) || 'Solid Fuel';
    case 'electric':
      return 'Electric';
    case 'multi':
    case 'dual':
      return 'Multi-Fuel';
    default:
      return getFuelLabelForUnit(unit || 'm³', customName);
  }
}

export function getConfigFuelSpecs(
  device: Pick<
    PlantDeviceConfig,
    | 'fuelMode'
    | 'fuelUnit'
    | 'fuelName'
    | 'primaryFuelMode'
    | 'secondaryFuelMode'
    | 'secondaryFuelUnit'
    | 'extraFuels'
  >
): PlantDeviceFuelSpec[] {
  const pMode = isMultiFuelMode(device.fuelMode)
    ? device.primaryFuelMode || normalizeSingleFuelMode(undefined, device.fuelUnit || 'm³')
    : normalizeSingleFuelMode(device.fuelMode, device.fuelUnit);
  const pUnit = (device.fuelUnit || '').trim() || defaultUnitForFuelMode(pMode);
  const pName = pMode === 'solid' ? sanitizeCustomFuelName(device.fuelName) : undefined;
  const specs: PlantDeviceFuelSpec[] = [
    {
      fuelMode: pMode,
      fuelUnit: pUnit,
      ...(pName ? { fuelName: pName } : {}),
    },
  ];

  if (Array.isArray(device.extraFuels) && device.extraFuels.length > 0) {
    for (const ex of device.extraFuels) {
      if (!ex) continue;
      const exMode = normalizeSingleFuelMode(ex.fuelMode, ex.fuelUnit || 'L');
      const exUnit = (ex.fuelUnit || '').trim() || defaultUnitForFuelMode(exMode);
      const exName = exMode === 'solid' ? sanitizeCustomFuelName(ex.fuelName) : undefined;
      specs.push({
        fuelMode: exMode,
        fuelUnit: exUnit,
        ...(exName ? { fuelName: exName } : {}),
      });
    }
  } else if (isMultiFuelMode(device.fuelMode) || device.secondaryFuelMode || device.secondaryFuelUnit) {
    const sMode =
      device.secondaryFuelMode ||
      normalizeSingleFuelMode(undefined, device.secondaryFuelUnit || 'L');
    const sUnit = (device.secondaryFuelUnit || '').trim() || defaultUnitForFuelMode(sMode);
    specs.push({ fuelMode: sMode, fuelUnit: sUnit });
  }

  return specs;
}

export function getReadingFuelLegs(
  reading: Partial<BoilerUnitReading> | Partial<GeneratorUnitReading>,
  fallbackCfg?: Partial<PlantDeviceConfig> | null
): DeviceFuelReading[] {
  const cfgSpecs = fallbackCfg
    ? getConfigFuelSpecs({
        fuelMode: fallbackCfg.fuelMode || 'gas',
        fuelUnit: fallbackCfg.fuelUnit || reading.fuelUnit || 'm³',
        fuelName: fallbackCfg.fuelName,
        primaryFuelMode: fallbackCfg.primaryFuelMode,
        secondaryFuelMode: fallbackCfg.secondaryFuelMode,
        secondaryFuelUnit: fallbackCfg.secondaryFuelUnit,
        extraFuels: fallbackCfg.extraFuels,
      })
    : [];

  const pMode: SingleDeviceFuelMode = reading.primaryFuelMode
    ? normalizeSingleFuelMode(reading.primaryFuelMode, reading.fuelUnit)
    : !isMultiFuelMode(reading.fuelMode) && reading.fuelMode
    ? normalizeSingleFuelMode(reading.fuelMode, reading.fuelUnit)
    : cfgSpecs[0]?.fuelMode || unitToFuelMode(reading.fuelUnit);

  const pUnit = (reading.fuelUnit || '').trim() || defaultUnitForFuelMode(pMode);
  const pName =
    pMode === 'solid'
      ? sanitizeCustomFuelName(reading.fuelName) || cfgSpecs[0]?.fuelName
      : undefined;
  const pQty = Number(reading.fuelQty) || 0;
  const pRate = Number(reading.fuelUnitCost) || 0;
  const pCost = Number(reading.fuelCost) || 0;

  const legs: DeviceFuelReading[] = [
    {
      fuelMode: pMode,
      fuelUnit: pUnit,
      ...(pName ? { fuelName: pName } : {}),
      qty: pQty,
      unitCost: pRate,
      cost: pCost,
    },
  ];

  // Strictly avoid double counting: prefer extraFuels when present; otherwise fallback to legacy secondaryFuel*
  if (Array.isArray(reading.extraFuels) && reading.extraFuels.length > 0) {
    reading.extraFuels.forEach((ex, exIdx) => {
      if (!ex) return;
      const eMode = normalizeSingleFuelMode(ex.fuelMode, ex.fuelUnit || 'L');
      const eUnit = (ex.fuelUnit || '').trim() || defaultUnitForFuelMode(eMode);
      const eName =
        eMode === 'solid'
          ? sanitizeCustomFuelName(ex.fuelName) || cfgSpecs[exIdx + 1]?.fuelName
          : undefined;
      legs.push({
        fuelMode: eMode,
        fuelUnit: eUnit,
        ...(eName ? { fuelName: eName } : {}),
        qty: Number(ex.qty) || 0,
        unitCost: Number(ex.unitCost) || 0,
        cost: Number(ex.cost) || 0,
      });
    });
  } else if (
    isMultiFuelMode(reading.fuelMode) ||
    reading.secondaryFuelMode !== undefined ||
    (Number(reading.secondaryFuelQty) || 0) > 0 ||
    (Number(reading.secondaryFuelCost) || 0) > 0
  ) {
    const sMode =
      reading.secondaryFuelMode ||
      fallbackCfg?.secondaryFuelMode ||
      unitToFuelMode(reading.secondaryFuelUnit || fallbackCfg?.secondaryFuelUnit || 'L');
    const sUnit =
      (reading.secondaryFuelUnit || fallbackCfg?.secondaryFuelUnit || '').trim() ||
      defaultUnitForFuelMode(sMode);
    const sName =
      sMode === 'solid' ? sanitizeCustomFuelName(cfgSpecs[1]?.fuelName) : undefined;
    legs.push({
      fuelMode: sMode,
      fuelUnit: sUnit,
      ...(sName ? { fuelName: sName } : {}),
      qty: Number(reading.secondaryFuelQty) || 0,
      unitCost: Number(reading.secondaryFuelUnitCost) || 0,
      cost: Number(reading.secondaryFuelCost) || 0,
    });
  }

  return legs;
}

export function getDeviceFuelUnitsSummary(
  reading: Partial<BoilerUnitReading> | Partial<GeneratorUnitReading>,
  fallbackCfg?: Partial<PlantDeviceConfig> | null
): string {
  const legs = getReadingFuelLegs(reading, fallbackCfg).filter(
    (leg, idx) => idx === 0 || leg.qty > 0 || leg.cost > 0
  );
  const units = Array.from(new Set(legs.map((l) => l.fuelUnit).filter(Boolean)));
  return units.join(' + ') || reading.fuelUnit || '';
}

export function formatDeviceFuelBadge(
  device: Pick<
    PlantDeviceConfig,
    | 'fuelMode'
    | 'fuelUnit'
    | 'fuelName'
    | 'primaryFuelMode'
    | 'secondaryFuelMode'
    | 'secondaryFuelUnit'
    | 'extraFuels'
  >
): string {
  const specs = getConfigFuelSpecs(device);
  if (isMultiFuelMode(device.fuelMode) || specs.length > 1) {
    const listText = specs
      .map((s) => `${getFuelLabel(s.fuelMode, s.fuelUnit, s.fuelName)} (${s.fuelUnit})`)
      .join(' + ');
    return `Multi-Fuel (${specs.length}): ${listText}`;
  }
  const unit = specs[0]?.fuelUnit || device.fuelUnit || defaultUnitForFuelMode(device.fuelMode);
  const label = getFuelLabel(
    specs[0]?.fuelMode || device.fuelMode,
    unit,
    specs[0]?.fuelName || device.fuelName
  );
  return `${label} (${unit})`;
}

export function createDeviceId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function normalizeFuelMode(raw: unknown, fallbackUnit: string): DeviceFuelMode {
  if (
    raw === 'gas' ||
    raw === 'cng' ||
    raw === 'lng' ||
    raw === 'lpg' ||
    raw === 'sng' ||
    raw === 'diesel' ||
    raw === 'dual' ||
    raw === 'multi' ||
    raw === 'solid' ||
    raw === 'electric'
  ) {
    return raw;
  }
  return unitToFuelMode(fallbackUnit);
}

function normalizePlantDeviceItem(
  rawItem: Partial<PlantDeviceConfig> | undefined,
  idx: number,
  defaultPrefix: string,
  defaultTitle: string,
  defaultUnitFallback: string
): PlantDeviceConfig {
  const fuelUnit =
    typeof rawItem?.fuelUnit === 'string' && rawItem.fuelUnit.trim()
      ? rawItem.fuelUnit.trim().slice(0, 20)
      : defaultUnitFallback;
  const fuelMode = normalizeFuelMode(rawItem?.fuelMode, fuelUnit);
  const hasMulti = isMultiFuelMode(fuelMode) || (Array.isArray(rawItem?.extraFuels) && rawItem.extraFuels.length > 0);

  let primaryFuelMode: SingleDeviceFuelMode | undefined;
  let secondaryFuelMode: SingleDeviceFuelMode | undefined;
  let secondaryFuelUnit: string | undefined;
  let extraFuels: PlantDeviceFuelSpec[] | undefined;

  if (hasMulti) {
    primaryFuelMode = normalizeSingleFuelMode(rawItem?.primaryFuelMode, fuelUnit);
    if (Array.isArray(rawItem?.extraFuels) && rawItem.extraFuels.length > 0) {
      extraFuels = rawItem.extraFuels.slice(0, 5).map((ex) => {
        const eUnit =
          typeof ex?.fuelUnit === 'string' && ex.fuelUnit.trim()
            ? ex.fuelUnit.trim().slice(0, 20)
            : 'L';
        const eMode = normalizeSingleFuelMode(ex?.fuelMode, eUnit);
        const eName = eMode === 'solid' ? sanitizeCustomFuelName(ex?.fuelName) : undefined;
        return {
          fuelMode: eMode,
          fuelUnit: eUnit || defaultUnitForFuelMode(eMode),
          ...(eName ? { fuelName: eName } : {}),
        };
      });
    } else {
      const sUnit =
        typeof rawItem?.secondaryFuelUnit === 'string' && rawItem.secondaryFuelUnit.trim()
          ? rawItem.secondaryFuelUnit.trim().slice(0, 20)
          : 'L';
      const sMode = normalizeSingleFuelMode(rawItem?.secondaryFuelMode, sUnit);
      extraFuels = [{ fuelMode: sMode, fuelUnit: sUnit || defaultUnitForFuelMode(sMode) }];
    }

    if (extraFuels.length > 0) {
      secondaryFuelMode = extraFuels[0].fuelMode;
      secondaryFuelUnit = extraFuels[0].fuelUnit;
    }
  }

  const customPrimaryFuelName =
    (hasMulti ? primaryFuelMode === 'solid' : fuelMode === 'solid')
      ? sanitizeCustomFuelName(rawItem?.fuelName)
      : undefined;

  return {
    id:
      typeof rawItem?.id === 'string' && rawItem.id.trim()
        ? rawItem.id.trim().slice(0, 64)
        : `${defaultPrefix}_${idx + 1}`,
    name:
      typeof rawItem?.name === 'string' && rawItem.name.trim()
        ? rawItem.name.trim().slice(0, 80)
        : `${defaultTitle} #${idx + 1}`,
    fuelMode: hasMulti ? (fuelMode === 'dual' ? 'dual' : 'multi') : fuelMode,
    fuelUnit: hasMulti ? fuelUnit : fuelUnit || defaultUnitForFuelMode(fuelMode),
    ...(customPrimaryFuelName ? { fuelName: customPrimaryFuelName } : {}),
    ...(primaryFuelMode ? { primaryFuelMode } : {}),
    ...(secondaryFuelMode ? { secondaryFuelMode } : {}),
    ...(secondaryFuelUnit ? { secondaryFuelUnit } : {}),
    ...(extraFuels && extraFuels.length > 0 ? { extraFuels } : {}),
  };
}

export function parseCompanyDeviceConfigs(raw?: string): CompanyDeviceConfigs | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CompanyDeviceConfigs>;
    if (!parsed || typeof parsed !== 'object') return null;

    const boilers: PlantDeviceConfig[] = Array.isArray(parsed.boilers)
      ? parsed.boilers
          .slice(0, 50)
          .map((b, idx) => normalizePlantDeviceItem(b, idx, 'boiler', 'Boiler', 'm³'))
      : [];

    const generators: PlantDeviceConfig[] = Array.isArray(parsed.generators)
      ? parsed.generators
          .slice(0, 50)
          .map((g, idx) => normalizePlantDeviceItem(g, idx, 'gen', 'Generator', 'L'))
      : [];

    const solars: SolarDeviceConfig[] = Array.isArray(parsed.solars)
      ? parsed.solars.slice(0, 50).map((s, idx) => ({
          id:
            typeof s?.id === 'string' && s.id.trim()
              ? s.id.trim().slice(0, 64)
              : `solar_${idx + 1}`,
          name:
            typeof s?.name === 'string' && s.name.trim()
              ? s.name.trim().slice(0, 80)
              : `Solar #${idx + 1}`,
        }))
      : [];

    const waterPumps: WaterPumpDeviceConfig[] = Array.isArray(parsed.waterPumps)
      ? parsed.waterPumps.slice(0, 50).map((w, idx) => ({
          id:
            typeof w?.id === 'string' && w.id.trim()
              ? w.id.trim().slice(0, 64)
              : `water_pump_${idx + 1}`,
          name:
            typeof w?.name === 'string' && w.name.trim()
              ? w.name.trim().slice(0, 80)
              : `Deep Pump #${idx + 1}`,
          unit:
            typeof w?.unit === 'string' && w.unit.trim()
              ? w.unit.trim().slice(0, 16)
              : 'm³',
        }))
      : [];

    const gridTariffOrder: GridTariffOrder | undefined =
      parsed.gridTariffOrder === 'peakFirst'
        ? 'peakFirst'
        : parsed.gridTariffOrder === 'offPeakFirst'
        ? 'offPeakFirst'
        : undefined;

    return {
      boilers,
      generators,
      solars,
      ...(waterPumps.length > 0 ? { waterPumps } : {}),
      ...(gridTariffOrder ? { gridTariffOrder } : {}),
    };
  } catch {
    return null;
  }
}

export function resolveGridTariffOrder(
  company?: Partial<CompanyItem> | null,
  overrideOrder?: GridTariffOrder | null
): GridTariffOrder {
  if (overrideOrder === 'peakFirst' || overrideOrder === 'offPeakFirst') {
    return overrideOrder;
  }
  const parsed = parseCompanyDeviceConfigs(company?.deviceConfigs);
  if (parsed?.gridTariffOrder === 'peakFirst') return 'peakFirst';
  return 'offPeakFirst';
}

export function getOrderedGridTariffPeriods(
  order: GridTariffOrder = 'offPeakFirst'
): ['offPeak', 'peak'] | ['peak', 'offPeak'] {
  return order === 'peakFirst' ? ['peak', 'offPeak'] : ['offPeak', 'peak'];
}

export function sortGridReadingsByTariffOrder<
  T extends { provider?: string; tariff?: GridTariffPeriod }
>(
  rows: T[],
  order: GridTariffOrder = 'offPeakFirst',
  providerOrder: string[] = []
): T[] {
  const providerRank = new Map<string, number>();
  providerOrder.forEach((p, idx) => providerRank.set(p.trim().toLowerCase(), idx));

  const tariffRank = (t?: GridTariffPeriod): number => {
    if (t === 'offPeak') return order === 'peakFirst' ? 1 : 0;
    if (t === 'peak') return order === 'peakFirst' ? 0 : 1;
    return 2;
  };

  return [...rows].sort((a, b) => {
    const pA = String(a.provider || '').trim();
    const pB = String(b.provider || '').trim();
    if (pA.toLowerCase() !== pB.toLowerCase()) {
      const rA = providerRank.get(pA.toLowerCase());
      const rB = providerRank.get(pB.toLowerCase());
      if (rA !== undefined && rB !== undefined && rA !== rB) return rA - rB;
      if (rA !== undefined && rB === undefined) return -1;
      if (rA === undefined && rB !== undefined) return 1;
      return pA.localeCompare(pB);
    }
    return tariffRank(a.tariff) - tariffRank(b.tariff);
  });
}

export function resolveCompanyDeviceConfigs(
  company?: Partial<CompanyItem> | null,
  fallbackGen?: GenerationEntry | null
): CompanyDeviceConfigs {
  const parsed = parseCompanyDeviceConfigs(company?.deviceConfigs);
  if (parsed) {
    return {
      boilers: parsed.boilers,
      generators: parsed.generators,
      solars: parsed.solars,
      waterPumps: parsed.waterPumps || [],
      ...(parsed.gridTariffOrder ? { gridTariffOrder: parsed.gridTariffOrder } : {}),
    };
  }

  const hasExplicitCounts = Boolean(
    company &&
      (company.equipmentConfigured ||
        company.boilerCount !== undefined ||
        company.dieselGeneratorCount !== undefined ||
        company.gasGeneratorCount !== undefined ||
        company.solarCount !== undefined ||
        company.waterPumpCount !== undefined)
  );

  const bCount = Math.max(
    0,
    hasExplicitCounts ? company?.boilerCount ?? 0 : fallbackGen?.boilerCount ?? 0
  );
  const bUnit =
    (hasExplicitCounts ? company?.boilerFuelUnit : fallbackGen?.boilerFuelUnit) || 'm³';
  const bMode = unitToFuelMode(bUnit);

  const dCount = Math.max(
    0,
    hasExplicitCounts
      ? company?.dieselGeneratorCount ?? 0
      : fallbackGen?.dieselGeneratorCount ?? fallbackGen?.generatorCount ?? 0
  );
  const gCount = Math.max(
    0,
    hasExplicitCounts ? company?.gasGeneratorCount ?? 0 : fallbackGen?.gasGeneratorCount ?? 0
  );
  const sCount = Math.max(
    0,
    hasExplicitCounts ? company?.solarCount ?? 0 : fallbackGen?.solarSystemCount ?? 0
  );
  const wCount = Math.max(0, company?.waterPumpCount ?? 0);

  const boilers: PlantDeviceConfig[] = Array.from({ length: bCount }, (_, idx) => ({
    id: `boiler_${idx + 1}`,
    name: `Boiler #${idx + 1}`,
    fuelMode: bMode,
    fuelUnit: bUnit === 'Mixed' ? 'm³' : bUnit,
  }));

  const generators: PlantDeviceConfig[] = [
    ...Array.from({ length: dCount }, (_, idx) => ({
      id: `diesel_gen_${idx + 1}`,
      name: `Diesel Gen #${idx + 1}`,
      fuelMode: 'diesel' as DeviceFuelMode,
      fuelUnit: 'L',
    })),
    ...Array.from({ length: gCount }, (_, idx) => ({
      id: `gas_gen_${idx + 1}`,
      name: `Gas Gen #${idx + 1}`,
      fuelMode: 'gas' as DeviceFuelMode,
      fuelUnit: 'm³',
    })),
  ];

  const solars: SolarDeviceConfig[] = Array.from({ length: sCount }, (_, idx) => ({
    id: `solar_${idx + 1}`,
    name: sCount === 1 ? 'Solar Power' : `Solar #${idx + 1}`,
  }));

  const waterPumps: WaterPumpDeviceConfig[] = Array.from({ length: wCount }, (_, idx) => ({
    id: `water_pump_${idx + 1}`,
    name: `Deep Pump #${idx + 1}`,
    unit: 'm³',
  }));

  return { boilers, generators, solars, waterPumps };
}

export function getBoilerReadingTotalCost(b: Partial<BoilerUnitReading>): number {
  if (typeof b.totalFuelCost === 'number' && Number.isFinite(b.totalFuelCost)) {
    return b.totalFuelCost;
  }
  const base = Number(b.fuelCost) || 0;
  if (Array.isArray(b.extraFuels) && b.extraFuels.length > 0) {
    return base + b.extraFuels.reduce((sum, ex) => sum + (Number(ex?.cost) || 0), 0);
  }
  return base + (Number(b.secondaryFuelCost) || 0);
}

export function getGenReadingTotalCost(g: Partial<GeneratorUnitReading>): number {
  if (typeof g.totalFuelCost === 'number' && Number.isFinite(g.totalFuelCost)) {
    return g.totalFuelCost;
  }
  const base = Number(g.fuelCost) || 0;
  if (Array.isArray(g.extraFuels) && g.extraFuels.length > 0) {
    return base + g.extraFuels.reduce((sum, ex) => sum + (Number(ex?.cost) || 0), 0);
  }
  return base + (Number(g.secondaryFuelCost) || 0);
}

export function getBoilerReadingTotalFuelQty(b: Partial<BoilerUnitReading>): number {
  return getReadingFuelLegs(b).reduce((sum, leg) => sum + (Number(leg.qty) || 0), 0);
}

export function getGenReadingTotalFuelQty(g: Partial<GeneratorUnitReading>): number {
  return getReadingFuelLegs(g).reduce((sum, leg) => sum + (Number(leg.qty) || 0), 0);
}

export interface ResolvedFuelTarget {
  id: string;
  name: string;
  unit: string;
  color: string;
  isUtilityMatch: boolean;
}

export interface PlantFuelAllocation extends ResolvedFuelTarget {
  consumption: number;
  cost: number;
}

const SYNTHETIC_FUEL_META: Record<
  SingleDeviceFuelMode,
  { id: string; name: string; defaultUnit: string; color: string }
> = {
  gas: { id: '__fuel_gas__', name: 'Natural Gas', defaultUnit: 'm³', color: '#2F6FDE' },
  cng: { id: '__fuel_cng__', name: 'CNG', defaultUnit: 'm³', color: '#0284C7' },
  lng: { id: '__fuel_lng__', name: 'LNG', defaultUnit: 'm³', color: '#0891B2' },
  lpg: { id: '__fuel_lpg__', name: 'LPG', defaultUnit: 'kg', color: '#EA580C' },
  sng: { id: '__fuel_sng__', name: 'SNG', defaultUnit: 'm³', color: '#6366F1' },
  diesel: { id: '__fuel_diesel__', name: 'Diesel', defaultUnit: 'Liters', color: '#B5472B' },
  solid: { id: '__fuel_solid__', name: 'Solid Fuel', defaultUnit: 'kg', color: '#78716C' },
  electric: {
    id: '__fuel_electric__',
    name: 'Electricity',
    defaultUnit: 'kWh',
    color: '#0F766E',
  },
};

export function resolveFuelTarget(
  fuelMode: SingleDeviceFuelMode,
  fuelUnit: string | undefined,
  utilities: UtilityItem[],
  customName?: string
): ResolvedFuelTarget {
  let matched: UtilityItem | undefined;
  const cleanCustomName =
    fuelMode === 'solid' ? sanitizeCustomFuelName(customName) : undefined;

  if (fuelMode === 'cng') {
    matched = utilities.find(
      (u) =>
        u.id.toLowerCase().includes('cng') || u.name.toLowerCase().includes('cng')
    );
  } else if (fuelMode === 'lng') {
    matched = utilities.find(
      (u) =>
        u.id.toLowerCase().includes('lng') || u.name.toLowerCase().includes('lng')
    );
  } else if (fuelMode === 'lpg') {
    matched = utilities.find(
      (u) =>
        u.id.toLowerCase().includes('lpg') || u.name.toLowerCase().includes('lpg')
    );
  } else if (fuelMode === 'sng') {
    matched = utilities.find(
      (u) =>
        u.id.toLowerCase().includes('sng') || u.name.toLowerCase().includes('sng')
    );
  } else if (fuelMode === 'gas') {
    matched = utilities.find((u) => {
      const id = u.id.toLowerCase();
      const name = u.name.toLowerCase();
      if (
        id.includes('cng') ||
        name.includes('cng') ||
        id.includes('lng') ||
        name.includes('lng') ||
        id.includes('lpg') ||
        name.includes('lpg') ||
        id.includes('sng') ||
        name.includes('sng')
      ) {
        return false;
      }
      return id === 'gas' || name.includes('natural gas') || name.includes('gas');
    });
  } else if (fuelMode === 'diesel') {
    matched = utilities.find((u) => {
      const id = u.id.toLowerCase();
      const name = u.name.toLowerCase();
      return id === 'diesel' || name.includes('diesel') || name.includes('hfo');
    });
  } else if (fuelMode === 'solid') {
    if (cleanCustomName && cleanCustomName.toLowerCase() !== 'solid fuel') {
      const q = cleanCustomName.toLowerCase();
      matched = utilities.find((u) => {
        const id = u.id.toLowerCase();
        const name = u.name.toLowerCase();
        return id === q || name === q || name.includes(q) || id.includes(q);
      });
    } else {
      matched = utilities.find((u) => {
        const id = u.id.toLowerCase();
        const name = u.name.toLowerCase();
        return (
          id.includes('solid') ||
          name.includes('solid') ||
          name.includes('coal') ||
          name.includes('husk') ||
          name.includes('wood') ||
          name.includes('biomass')
        );
      });
    }
  } else if (fuelMode === 'electric') {
    matched = utilities.find((u) => {
      const id = u.id.toLowerCase();
      const name = u.name.toLowerCase();
      return id === 'electricity' || name.includes('electric') || u.unit.toLowerCase() === 'kwh';
    });
  }

  if (matched) {
    return {
      id: matched.id,
      name: matched.name,
      unit: matched.unit || fuelUnit || SYNTHETIC_FUEL_META[fuelMode].defaultUnit,
      color: matched.color,
      isUtilityMatch: true,
    };
  }

  const meta = SYNTHETIC_FUEL_META[fuelMode] || SYNTHETIC_FUEL_META.gas;
  if (fuelMode === 'solid' && cleanCustomName && cleanCustomName.toLowerCase() !== 'solid fuel') {
    const slug = cleanCustomName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return {
      id: slug ? `__fuel_solid__${slug}` : meta.id,
      name: cleanCustomName,
      unit: (fuelUnit || '').trim() || meta.defaultUnit,
      color: meta.color,
      isUtilityMatch: false,
    };
  }

  return {
    id: meta.id,
    name: meta.name,
    unit: (fuelUnit || '').trim() || meta.defaultUnit,
    color: meta.color,
    isUtilityMatch: false,
  };
}

export function extractPlantFuelAllocations(
  gen: GenerationEntry,
  utilities: UtilityItem[],
  company?: Partial<CompanyItem> | null
): PlantFuelAllocation[] {
  const byTarget = new Map<string, PlantFuelAllocation>();

  const addLeg = (
    mode: SingleDeviceFuelMode,
    unit: string | undefined,
    qty: number,
    cost: number,
    customName?: string
  ) => {
    const cleanQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
    const cleanCost = Number.isFinite(cost) && cost > 0 ? cost : 0;
    if (cleanQty <= 0 && cleanCost <= 0) return;

    const target = resolveFuelTarget(mode, unit, utilities, customName);
    const prev = byTarget.get(target.id);
    if (prev) {
      prev.consumption += cleanQty;
      prev.cost += cleanCost;
    } else {
      byTarget.set(target.id, {
        ...target,
        consumption: cleanQty,
        cost: cleanCost,
      });
    }
  };

  let parsedUnits: GenerationUnitReadings | null = null;
  if (gen.unitReadings) {
    try {
      const parsed = JSON.parse(gen.unitReadings);
      if (parsed && typeof parsed === 'object') {
        parsedUnits = parsed as GenerationUnitReadings;
      }
    } catch {
      parsedUnits = null;
    }
  }

  const companyDevices = parseCompanyDeviceConfigs(company?.deviceConfigs);

  // 1. Boilers
  if (parsedUnits?.boilerUnits && parsedUnits.boilerUnits.length > 0) {
    for (let i = 0; i < parsedUnits.boilerUnits.length; i++) {
      const bu = parsedUnits.boilerUnits[i];
      const cfg =
        companyDevices?.boilers.find((d) => bu.deviceId && d.id === bu.deviceId) ||
        companyDevices?.boilers[i];
      const legs = getReadingFuelLegs(bu, cfg);
      for (const leg of legs) {
        addLeg(leg.fuelMode, leg.fuelUnit, leg.qty, leg.cost, leg.fuelName);
      }
    }
  } else if ((gen.boilerFuelQty || 0) > 0 || (gen.boilerFuelCost || 0) > 0) {
    const singleBoiler =
      companyDevices?.boilers.length === 1 ? companyDevices.boilers[0] : undefined;
    const bMode: SingleDeviceFuelMode =
      singleBoiler && !isMultiFuelMode(singleBoiler.fuelMode)
        ? (singleBoiler.fuelMode as SingleDeviceFuelMode)
        : unitToFuelMode(gen.boilerFuelUnit);
    addLeg(
      bMode,
      gen.boilerFuelUnit,
      Number(gen.boilerFuelQty) || 0,
      Number(gen.boilerFuelCost) || 0,
      singleBoiler?.fuelName
    );
  }

  // 2. Generators
  if (parsedUnits?.generatorUnits && parsedUnits.generatorUnits.length > 0) {
    for (let i = 0; i < parsedUnits.generatorUnits.length; i++) {
      const gu = parsedUnits.generatorUnits[i];
      const cfg =
        companyDevices?.generators.find((d) => gu.deviceId && d.id === gu.deviceId) ||
        companyDevices?.generators[i];
      const legs = getReadingFuelLegs(gu, cfg);
      for (const leg of legs) {
        addLeg(leg.fuelMode, leg.fuelUnit, leg.qty, leg.cost, leg.fuelName);
      }
    }
  } else if (
    (parsedUnits?.dieselGenUnits && parsedUnits.dieselGenUnits.length > 0) ||
    (parsedUnits?.gasGenUnits && parsedUnits.gasGenUnits.length > 0)
  ) {
    for (const du of parsedUnits.dieselGenUnits || []) {
      const legs = getReadingFuelLegs(du);
      for (const leg of legs) {
        addLeg(leg.fuelMode, leg.fuelUnit || 'L', leg.qty, leg.cost, leg.fuelName);
      }
    }
    for (const gu of parsedUnits.gasGenUnits || []) {
      const legs = getReadingFuelLegs(gu);
      for (const leg of legs) {
        addLeg(leg.fuelMode, leg.fuelUnit || 'm³', leg.qty, leg.cost, leg.fuelName);
      }
    }
  } else {
    const dQty = Number(gen.dieselFuelQty) || 0;
    const dCost = Number(gen.dieselFuelCost) || 0;
    const gQty = Number(gen.gasFuelQty) || 0;
    const gCost = Number(gen.gasFuelCost) || 0;
    if (dQty > 0 || dCost > 0 || gQty > 0 || gCost > 0) {
      addLeg('diesel', 'L', dQty, dCost);
      addLeg('gas', 'm³', gQty, gCost);
    } else if ((gen.generatorFuelQty || 0) > 0 || (gen.generatorFuelCost || 0) > 0) {
      const gMode = unitToFuelMode(gen.generatorFuelUnit || 'L');
      addLeg(
        gMode,
        gen.generatorFuelUnit || defaultUnitForFuelMode(gMode),
        Number(gen.generatorFuelQty) || 0,
        Number(gen.generatorFuelCost) || 0
      );
    }
  }

  return Array.from(byTarget.values());
}

export function formatEquipmentSummary(c: CompanyItem): string {
  const resolved = resolveCompanyDeviceConfigs(c);
  const waterPumps = resolved.waterPumps || [];
  const hasExplicit =
    Boolean(c.equipmentConfigured) ||
    Boolean(c.deviceConfigs) ||
    c.boilerCount !== undefined ||
    c.dieselGeneratorCount !== undefined ||
    c.gasGeneratorCount !== undefined ||
    c.solarCount !== undefined ||
    c.waterPumpCount !== undefined ||
    Boolean(c.gridHasPeakOffPeak) ||
    (c.gridProviders && c.gridProviders.length > 0);
  if (!hasExplicit) return 'Equipment not configured yet';

  const parts: string[] = [];
  if (c.gridProviders && c.gridProviders.length > 0) {
    parts.push(
      `Grid: ${c.gridProviders.join(', ')}${
        c.gridHasPeakOffPeak ? ' (Peak/Off-Peak)' : ''
      }`
    );
  } else if (c.gridHasPeakOffPeak) {
    parts.push('Grid: Peak/Off-Peak');
  }
  if (resolved.boilers.length > 0) {
    const names = resolved.boilers
      .slice(0, 2)
      .map((b) => {
        const specs = getConfigFuelSpecs(b);
        return `${b.name} (${
          isMultiFuelMode(b.fuelMode) || specs.length > 1
            ? `Multi ${specs.length}`
            : getFuelLabel(b.fuelMode, b.fuelUnit, b.fuelName)
        })`;
      })
      .join(', ');
    parts.push(
      `Boilers (${resolved.boilers.length}): ${names}${
        resolved.boilers.length > 2 ? ', …' : ''
      }`
    );
  }
  if (resolved.generators.length > 0) {
    const names = resolved.generators
      .slice(0, 2)
      .map((g) => {
        const specs = getConfigFuelSpecs(g);
        return `${g.name} (${
          isMultiFuelMode(g.fuelMode) || specs.length > 1
            ? `Multi ${specs.length}`
            : getFuelLabel(g.fuelMode, g.fuelUnit, g.fuelName)
        })`;
      })
      .join(', ');
    parts.push(
      `Generators (${resolved.generators.length}): ${names}${
        resolved.generators.length > 2 ? ', …' : ''
      }`
    );
  }
  if (waterPumps.length > 0) {
    const names = waterPumps
      .slice(0, 2)
      .map((w) => `${w.name} (${w.unit})`)
      .join(', ');
    parts.push(
      `Water Pumps (${waterPumps.length}): ${names}${waterPumps.length > 2 ? ', …' : ''}`
    );
  }
  if (resolved.solars.length > 0) {
    parts.push(`${resolved.solars.length} Solar`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Utilities only (0 generators/boilers)';
}
