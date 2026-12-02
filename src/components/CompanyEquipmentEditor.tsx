import React, { useEffect, useState } from 'react';
import { Droplets, Flame, Plus, Save, Sun, Trash2, Zap } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import {
  type CompanyItem,
  type DeviceFuelMode,
  GRID_PROVIDER_OPTIONS,
  type GridTariffOrder,
  type PlantDeviceConfig,
  type PlantDeviceFuelSpec,
  type SingleDeviceFuelMode,
  type SolarDeviceConfig,
  type WaterPumpDeviceConfig,
} from '../types';
import {
  BOILER_FUEL_MODES,
  GENERATOR_FUEL_MODES,
  SINGLE_FUEL_OPTIONS,
  createDeviceId,
  defaultUnitForFuelMode,
  formatDeviceFuelBadge,
  getConfigFuelSpecs,
  getFuelLabel,
  getUnitOptionsForFuelMode,
  isGasLikeFuelMode,
  isMultiFuelMode,
  normalizeSingleFuelMode,
  resolveCompanyDeviceConfigs,
  resolveGridTariffOrder,
  sanitizeCustomFuelName,
} from '../utils/equipment';

interface CompanyEquipmentEditorProps {
  company: CompanyItem;
  canEdit?: boolean;
  onClose?: () => void;
  onSaved?: (message: string) => void;
  onError?: (message: string) => void;
}

interface EquipDraft {
  boilers: PlantDeviceConfig[];
  generators: PlantDeviceConfig[];
  solars: SolarDeviceConfig[];
  waterPumps: WaterPumpDeviceConfig[];
  gridProviders: string[];
  gridHasPeakOffPeak: boolean;
  gridTariffOrder: GridTariffOrder;
}

function normalizeDraftDevice(d: PlantDeviceConfig): PlantDeviceConfig {
  if (!isMultiFuelMode(d.fuelMode)) {
    return {
      ...d,
      ...(d.fuelMode === 'solid' && sanitizeCustomFuelName(d.fuelName)
        ? { fuelName: sanitizeCustomFuelName(d.fuelName) }
        : {}),
    };
  }
  const specs = getConfigFuelSpecs(d);
  const first = specs[0] || { fuelMode: 'gas' as SingleDeviceFuelMode, fuelUnit: 'm³' };
  const extras =
    specs.length > 1
      ? specs.slice(1)
      : [{ fuelMode: 'diesel' as SingleDeviceFuelMode, fuelUnit: 'L' }];
  return {
    ...d,
    fuelMode: 'multi',
    primaryFuelMode: first.fuelMode,
    fuelUnit: first.fuelUnit,
    ...(first.fuelMode === 'solid' && sanitizeCustomFuelName(first.fuelName ?? d.fuelName)
      ? { fuelName: sanitizeCustomFuelName(first.fuelName ?? d.fuelName) }
      : {}),
    secondaryFuelMode: extras[0].fuelMode,
    secondaryFuelUnit: extras[0].fuelUnit,
    extraFuels: extras,
  };
}

function buildInitialDraft(company: CompanyItem): EquipDraft {
  const resolved = resolveCompanyDeviceConfigs(company);
  return {
    boilers: resolved.boilers.map(normalizeDraftDevice),
    generators: resolved.generators.map(normalizeDraftDevice),
    solars: resolved.solars.map((s) => ({ ...s })),
    waterPumps: (resolved.waterPumps || []).map((w) => ({ ...w })),
    gridProviders: Array.isArray(company.gridProviders)
      ? [...company.gridProviders]
      : [],
    gridHasPeakOffPeak: Boolean(company.gridHasPeakOffPeak),
    gridTariffOrder: resolveGridTariffOrder(company),
  };
}

export function CompanyEquipmentEditor({
  company,
  canEdit = true,
  onClose,
  onSaved,
  onError,
}: CompanyEquipmentEditorProps) {
  const [equipDraft, setEquipDraft] = useState<EquipDraft>(() =>
    buildInitialDraft(company)
  );
  const [equipBusy, setEquipBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setEquipDraft(buildInitialDraft(company));
    setLocalError(null);
  }, [
    company.id,
    company.deviceConfigs,
    company.boilerCount,
    company.boilerFuelUnit,
    company.dieselGeneratorCount,
    company.gasGeneratorCount,
    company.solarCount,
    company.waterPumpCount,
    company.gridHasPeakOffPeak,
    company.equipmentConfigured,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    (company.gridProviders || []).join('|||'),
  ]);

  const handleToggleGridProvider = (provider: string) => {
    if (!canEdit || equipBusy) return;
    setEquipDraft((prev) => {
      const exists = prev.gridProviders.includes(provider);
      const next = exists
        ? prev.gridProviders.filter((p) => p !== provider)
        : [...prev.gridProviders, provider].slice(0, 10);
      return { ...prev, gridProviders: next };
    });
  };

  const handleAddEquipDevice = (
    kind: 'boiler' | 'generator' | 'solar' | 'waterPump'
  ) => {
    if (!canEdit || equipBusy) return;
    setEquipDraft((prev) => {
      if (kind === 'boiler') {
        if (prev.boilers.length >= 50) return prev;
        const idx = prev.boilers.length + 1;
        return {
          ...prev,
          boilers: [
            ...prev.boilers,
            {
              id: createDeviceId('boiler'),
              name: `Boiler #${idx}`,
              fuelMode: 'gas',
              fuelUnit: 'm³',
            },
          ],
        };
      }
      if (kind === 'generator') {
        if (prev.generators.length >= 50) return prev;
        const idx = prev.generators.length + 1;
        return {
          ...prev,
          generators: [
            ...prev.generators,
            {
              id: createDeviceId('gen'),
              name: `Generator #${idx}`,
              fuelMode: 'diesel',
              fuelUnit: 'L',
            },
          ],
        };
      }
      if (kind === 'waterPump') {
        if (prev.waterPumps.length >= 50) return prev;
        const idx = prev.waterPumps.length + 1;
        return {
          ...prev,
          waterPumps: [
            ...prev.waterPumps,
            {
              id: createDeviceId('water_pump'),
              name: `Deep Pump #${idx}`,
              unit: 'm³',
            },
          ],
        };
      }
      if (prev.solars.length >= 50) return prev;
      const idx = prev.solars.length + 1;
      return {
        ...prev,
        solars: [
          ...prev.solars,
          {
            id: createDeviceId('solar'),
            name: idx === 1 ? 'Solar Power' : `Solar #${idx}`,
          },
        ],
      };
    });
  };

  const cleanDeviceForSave = (
    raw: PlantDeviceConfig,
    idx: number,
    defaultPrefix: string,
    defaultTitle: string,
    fallbackMode: SingleDeviceFuelMode
  ): PlantDeviceConfig => {
    const rawMode: DeviceFuelMode =
      raw.fuelMode && !(defaultPrefix === 'gen' && raw.fuelMode === 'electric')
        ? raw.fuelMode
        : fallbackMode;
    const isMulti = isMultiFuelMode(rawMode);
    const fuelMode: DeviceFuelMode = isMulti ? 'multi' : rawMode;
    const fuelUnit = (raw.fuelUnit.trim() || defaultUnitForFuelMode(fuelMode)).slice(
      0,
      20
    );

    if (!isMulti) {
      const customName =
        fuelMode === 'solid' ? sanitizeCustomFuelName(raw.fuelName) : undefined;
      return {
        id: raw.id.trim().slice(0, 64) || `${defaultPrefix}_${idx + 1}`,
        name: raw.name.trim().slice(0, 80) || `${defaultTitle} #${idx + 1}`,
        fuelMode,
        fuelUnit,
        ...(customName ? { fuelName: customName } : {}),
      };
    }

    const primaryFuelMode = normalizeSingleFuelMode(raw.primaryFuelMode, fuelUnit);
    const customPrimaryName =
      primaryFuelMode === 'solid' ? sanitizeCustomFuelName(raw.fuelName) : undefined;
    const rawExtras: PlantDeviceFuelSpec[] =
      Array.isArray(raw.extraFuels) && raw.extraFuels.length > 0
        ? raw.extraFuels
        : [
            {
              fuelMode: normalizeSingleFuelMode(
                raw.secondaryFuelMode,
                raw.secondaryFuelUnit || 'L'
              ),
              fuelUnit: (raw.secondaryFuelUnit?.trim() || 'L').slice(0, 20),
            },
          ];

    const extraFuels = rawExtras.slice(0, 5).map((ex) => {
      const eMode = normalizeSingleFuelMode(ex.fuelMode, ex.fuelUnit || 'L');
      const eUnit = (ex.fuelUnit?.trim() || defaultUnitForFuelMode(eMode)).slice(0, 20);
      const eName = eMode === 'solid' ? sanitizeCustomFuelName(ex.fuelName) : undefined;
      return {
        fuelMode: eMode,
        fuelUnit: eUnit,
        ...(eName ? { fuelName: eName } : {}),
      };
    });

    return {
      id: raw.id.trim().slice(0, 64) || `${defaultPrefix}_${idx + 1}`,
      name: raw.name.trim().slice(0, 80) || `${defaultTitle} #${idx + 1}`,
      fuelMode: 'multi',
      fuelUnit,
      ...(customPrimaryName ? { fuelName: customPrimaryName } : {}),
      primaryFuelMode,
      secondaryFuelMode: extraFuels[0]?.fuelMode,
      secondaryFuelUnit: extraFuels[0]?.fuelUnit,
      extraFuels,
    };
  };

  const handleSaveEquipmentConfig = async () => {
    if (!canEdit) return;
    setLocalError(null);

    const cleanBoilers: PlantDeviceConfig[] = equipDraft.boilers
      .slice(0, 50)
      .map((b, idx) => cleanDeviceForSave(b, idx, 'boiler', 'Boiler', 'gas'));

    const cleanGenerators: PlantDeviceConfig[] = equipDraft.generators
      .slice(0, 50)
      .map((g, idx) => cleanDeviceForSave(g, idx, 'gen', 'Generator', 'diesel'));

    const cleanSolars: SolarDeviceConfig[] = equipDraft.solars
      .slice(0, 50)
      .map((s, idx) => ({
        id: s.id.trim().slice(0, 64) || `solar_${idx + 1}`,
        name: s.name.trim().slice(0, 80) || `Solar #${idx + 1}`,
      }));

    const cleanWaterPumps: WaterPumpDeviceConfig[] = equipDraft.waterPumps
      .slice(0, 50)
      .map((w, idx) => ({
        id: w.id.trim().slice(0, 64) || `water_pump_${idx + 1}`,
        name: w.name.trim().slice(0, 80) || `Deep Pump #${idx + 1}`,
        unit: (w.unit.trim() || 'm³').slice(0, 16),
      }));

    const deviceConfigsJson = JSON.stringify({
      boilers: cleanBoilers,
      generators: cleanGenerators,
      solars: cleanSolars,
      ...(cleanWaterPumps.length > 0 ? { waterPumps: cleanWaterPumps } : {}),
      gridTariffOrder: equipDraft.gridTariffOrder,
    });

    if (deviceConfigsJson.length > 10000) {
      const msg =
        'Too many device configurations to save at once. Shorten device names or remove unused units.';
      setLocalError(msg);
      onError?.(msg);
      return;
    }

    const boilerCount = cleanBoilers.length;
    const uniqueBoilerUnits = Array.from(
      new Set(cleanBoilers.flatMap((b) => getConfigFuelSpecs(b).map((s) => s.fuelUnit)))
    );
    const boilerFuelUnit =
      uniqueBoilerUnits.length === 1
        ? uniqueBoilerUnits[0].slice(0, 30)
        : uniqueBoilerUnits.length > 1
        ? 'Mixed'
        : 'm³';

    const dieselGeneratorCount = cleanGenerators.filter((g) =>
      getConfigFuelSpecs(g).some((s) => s.fuelMode === 'diesel')
    ).length;
    const gasGeneratorCount = cleanGenerators.filter((g) =>
      getConfigFuelSpecs(g).some((s) => isGasLikeFuelMode(s.fuelMode))
    ).length;
    const solarCount = cleanSolars.length;
    const waterPumpCount = cleanWaterPumps.length;

    const gridProviders = Array.from(
      new Set(
        equipDraft.gridProviders.map((p) => p.trim().slice(0, 30)).filter(Boolean)
      )
    ).slice(0, 10);
    const gridHasPeakOffPeak = Boolean(equipDraft.gridHasPeakOffPeak);

    setEquipBusy(true);
    try {
      const equipPatch = {
        equipmentConfigured: true,
        boilerCount,
        boilerFuelUnit,
        dieselGeneratorCount,
        gasGeneratorCount,
        solarCount,
        waterPumpCount,
        gridProviders,
        gridHasPeakOffPeak,
        deviceConfigs: deviceConfigsJson,
      };
      await updateDoc(doc(db, 'companies', company.id), equipPatch);
      onSaved?.(`Saved plant equipment & power sources for "${company.name}".`);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `companies/${company.id}`);
      } catch (wrapped) {
        const msg =
          wrapped instanceof Error &&
          wrapped.message.includes('Missing or insufficient permissions')
            ? `You do not have permission to edit equipment for "${company.name}".`
            : `Failed to save equipment configuration for "${company.name}".`;
        setLocalError(msg);
        onError?.(msg);
      }
    } finally {
      setEquipBusy(false);
    }
  };

  const disabled = !canEdit || equipBusy;

  const renderMultiFuelControls = (
    listKey: 'boilers' | 'generators',
    idx: number,
    device: PlantDeviceConfig,
    excludeElectric: boolean
  ) => {
    const fuelOpts = excludeElectric
      ? SINGLE_FUEL_OPTIONS.filter((o) => o.mode !== 'electric')
      : SINGLE_FUEL_OPTIONS;
    const pMode =
      device.primaryFuelMode ||
      normalizeSingleFuelMode(undefined, device.fuelUnit || 'm³');
    const pUnits = getUnitOptionsForFuelMode(pMode);
    const extraFuels: PlantDeviceFuelSpec[] =
      device.extraFuels && device.extraFuels.length > 0
        ? device.extraFuels
        : [
            {
              fuelMode:
                device.secondaryFuelMode ||
                normalizeSingleFuelMode(undefined, device.secondaryFuelUnit || 'L'),
              fuelUnit:
                device.secondaryFuelUnit ||
                defaultUnitForFuelMode(device.secondaryFuelMode || 'diesel'),
            },
          ];

    const updateDevice = (updater: (item: PlantDeviceConfig) => PlantDeviceConfig) => {
      setEquipDraft((prev) => ({
        ...prev,
        [listKey]: prev[listKey].map((item, i) => (i === idx ? updater(item) : item)),
      }));
    };

    return (
      <div className="pt-2.5 mt-2 border-t border-slate-100 dark:border-slate-800/70 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            Assigned Fuels ({1 + extraFuels.length})
          </span>
          {canEdit && extraFuels.length < 5 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                updateDevice((item) => {
                  const used = new Set([
                    pMode,
                    ...extraFuels.map((ex) => ex.fuelMode),
                  ]);
                  const nextOpt =
                    fuelOpts.find((o) => !used.has(o.mode)) || fuelOpts[0];
                  return {
                    ...item,
                    extraFuels: [
                      ...extraFuels,
                      {
                        fuelMode: nextOpt.mode,
                        fuelUnit: nextOpt.defaultUnit,
                      },
                    ],
                  };
                })
              }
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 rounded-md hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Fuel
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          {/* Fuel 1 */}
          <div className="flex flex-wrap items-end gap-1.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                Fuel 1
              </label>
              <select
                value={pMode}
                disabled={disabled}
                onChange={(e) => {
                  const nextMode = e.target.value as SingleDeviceFuelMode;
                  const opt = fuelOpts.find((o) => o.mode === nextMode);
                  updateDevice((item) => ({
                    ...item,
                    primaryFuelMode: nextMode,
                    fuelUnit: opt?.defaultUnit || defaultUnitForFuelMode(nextMode),
                    fuelName: nextMode === 'solid' ? item.fuelName : undefined,
                  }));
                }}
                className="h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
              >
                {fuelOpts.map((opt) => (
                  <option key={opt.mode} value={opt.mode}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {pMode === 'solid' && (
              <div className="w-36">
                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                  Solid Fuel Name
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={device.fuelName || ''}
                  disabled={disabled}
                  placeholder="e.g. Coal, Rice Husk"
                  onChange={(e) => {
                    const val = e.target.value;
                    updateDevice((item) => ({ ...item, fuelName: val }));
                  }}
                  className="w-full h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
                />
              </div>
            )}
            {pUnits.length > 0 && (
              <div className="w-16">
                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                  Unit
                </label>
                <select
                  value={device.fuelUnit || defaultUnitForFuelMode(pMode)}
                  disabled={disabled}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateDevice((item) => ({ ...item, fuelUnit: val }));
                  }}
                  className="w-full h-8 px-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
                >
                  {pUnits.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Fuel 2..N */}
          {extraFuels.map((ex, exIdx) => {
            const exUnits = getUnitOptionsForFuelMode(ex.fuelMode);
            return (
              <div
                key={`extra_${exIdx}`}
                className="flex flex-wrap items-end gap-1.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5"
              >
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Fuel {exIdx + 2}
                  </label>
                  <select
                    value={ex.fuelMode}
                    disabled={disabled}
                    onChange={(e) => {
                      const nextMode = e.target.value as SingleDeviceFuelMode;
                      const opt = fuelOpts.find((o) => o.mode === nextMode);
                      const nextUnit =
                        opt?.defaultUnit || defaultUnitForFuelMode(nextMode);
                      updateDevice((item) => {
                        const updated = extraFuels.map((row, rIdx) =>
                          rIdx === exIdx
                            ? {
                                fuelMode: nextMode,
                                fuelUnit: nextUnit,
                                ...(nextMode === 'solid' && row.fuelName
                                  ? { fuelName: row.fuelName }
                                  : {}),
                              }
                            : row
                        );
                        return {
                          ...item,
                          extraFuels: updated,
                          secondaryFuelMode: updated[0]?.fuelMode,
                          secondaryFuelUnit: updated[0]?.fuelUnit,
                        };
                      });
                    }}
                    className="h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
                  >
                    {fuelOpts.map((opt) => (
                      <option key={opt.mode} value={opt.mode}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                {ex.fuelMode === 'solid' && (
                  <div className="w-36">
                    <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                      Solid Fuel Name
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={ex.fuelName || ''}
                      disabled={disabled}
                      placeholder="e.g. Coal, Rice Husk"
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDevice((item) => {
                          const updated = extraFuels.map((row, rIdx) =>
                            rIdx === exIdx ? { ...row, fuelName: val } : row
                          );
                          return { ...item, extraFuels: updated };
                        });
                      }}
                      className="w-full h-8 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
                    />
                  </div>
                )}
                {exUnits.length > 0 && (
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                      Unit
                    </label>
                    <select
                      value={ex.fuelUnit || defaultUnitForFuelMode(ex.fuelMode)}
                      disabled={disabled}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDevice((item) => {
                          const updated = extraFuels.map((row, rIdx) =>
                            rIdx === exIdx ? { ...row, fuelUnit: val } : row
                          );
                          return {
                            ...item,
                            extraFuels: updated,
                            secondaryFuelUnit: updated[0]?.fuelUnit,
                          };
                        });
                      }}
                      className="w-full h-8 px-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
                    >
                      {exUnits.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {canEdit && extraFuels.length > 1 && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      updateDevice((item) => {
                        const updated = extraFuels.filter((_, rIdx) => rIdx !== exIdx);
                        return {
                          ...item,
                          extraFuels: updated,
                          secondaryFuelMode: updated[0]?.fuelMode,
                          secondaryFuelUnit: updated[0]?.fuelUnit,
                        };
                      })
                    }
                    className="h-8 px-1.5 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                    title={`Remove Fuel ${exIdx + 2}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="mt-3 p-4 sm:p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Plant Equipment &amp; Fuel Assignment — {company.name}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {canEdit
              ? 'Name each boiler, generator, water pump, or solar unit and assign its exact fuel type & grid providers for this factory.'
              : 'Read-only view of configured equipment and grid providers for this factory.'}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            Close
          </button>
        )}
      </div>

      {localError && (
        <div className="px-3.5 py-2.5 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-800 dark:text-rose-200">
          {localError}
        </div>
      )}

      {/* Grid Providers */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div>
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Grid Electricity Providers (PDB / DESCO / REB / DPDC...)
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {equipDraft.gridProviders.length > 0
              ? `Entry form will show: ${equipDraft.gridProviders.join(', ')} (combined automatically into Electricity).`
              : 'None checked — uses standard Electricity utility row if enabled.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {GRID_PROVIDER_OPTIONS.map((provider) => {
            const active = equipDraft.gridProviders.includes(provider);
            return (
              <label
                key={provider}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                  disabled ? 'cursor-default opacity-80' : 'cursor-pointer'
                } ${
                  active
                    ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-400 text-teal-900 dark:text-teal-200 font-semibold'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <input
                  type="checkbox"
                  checked={active}
                  disabled={disabled}
                  onChange={() => handleToggleGridProvider(provider)}
                  className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300 focus:ring-teal-600"
                />
                <span>{provider}</span>
              </label>
            );
          })}
        </div>

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/70">
          <label
            className={`inline-flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
              disabled ? 'cursor-default opacity-80' : 'cursor-pointer'
            } ${
              equipDraft.gridHasPeakOffPeak
                ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700/70 text-blue-950 dark:text-blue-200 font-semibold'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
            }`}
          >
            <input
              type="checkbox"
              checked={equipDraft.gridHasPeakOffPeak}
              disabled={disabled}
              onChange={(e) =>
                setEquipDraft((prev) => ({
                  ...prev,
                  gridHasPeakOffPeak: e.target.checked,
                }))
              }
              className="mt-0.5 rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300 focus:ring-teal-600"
            />
            <div>
              <div>Separate Peak &amp; Off-Peak Hour Tariff</div>
              <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 mt-0.5">
                Check this if this factory pays different rates for Peak vs Off-Peak hours. Leave unchecked for a single flat Grid rate.
              </div>
            </div>
          </label>

          {equipDraft.gridHasPeakOffPeak && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Tariff Display &amp; Sheets Order:
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-0.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    setEquipDraft((prev) => ({
                      ...prev,
                      gridTariffOrder: 'offPeakFirst',
                    }))
                  }
                  className={`px-2.5 py-1 text-[11px] rounded-md transition-colors cursor-pointer disabled:cursor-default ${
                    equipDraft.gridTariffOrder === 'offPeakFirst'
                      ? 'bg-white dark:bg-slate-900 text-sky-900 dark:text-sky-200 font-semibold shadow-sm border border-sky-200 dark:border-sky-800/70'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Off-Peak First, then Peak
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    setEquipDraft((prev) => ({
                      ...prev,
                      gridTariffOrder: 'peakFirst',
                    }))
                  }
                  className={`px-2.5 py-1 text-[11px] rounded-md transition-colors cursor-pointer disabled:cursor-default ${
                    equipDraft.gridTariffOrder === 'peakFirst'
                      ? 'bg-white dark:bg-slate-900 text-indigo-900 dark:text-indigo-200 font-semibold shadow-sm border border-indigo-200 dark:border-indigo-800/70'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Peak First, then Off-Peak
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Named Boilers with Per-Unit Fuel Assignment */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-orange-600 dark:text-orange-400" />
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Boilers ({equipDraft.boilers.length})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Add each boiler separately and assign single or multiple fuels (2+ fuels tracked individually).
              </div>
            </div>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={disabled || equipDraft.boilers.length >= 50}
              onClick={() => handleAddEquipDevice('boiler')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 rounded-lg hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Boiler
            </button>
          )}
        </div>

        {equipDraft.boilers.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-1">
            No boilers configured. Boiler section will be hidden from the entry form.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-lg">
            {equipDraft.boilers.map((boiler, idx) => (
              <div key={boiler.id} className="p-3">
                <div className="flex flex-col lg:flex-row lg:items-end gap-3">
                  <div className="flex-1 min-w-[180px]">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Boiler #{idx + 1} Name
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={boiler.name}
                      disabled={disabled}
                      placeholder={`e.g. Gas Boiler #${idx + 1}`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEquipDraft((prev) => ({
                          ...prev,
                          boilers: prev.boilers.map((item, i) =>
                            i === idx ? { ...item, name: val } : item
                          ),
                        }));
                      }}
                      className="w-full h-9 px-3 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                    />
                  </div>

                  <div className="w-full lg:w-56">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Assigned Fuel Type
                    </label>
                    <select
                      value={isMultiFuelMode(boiler.fuelMode) ? 'multi' : boiler.fuelMode}
                      disabled={disabled}
                      onChange={(e) => {
                        const mode = e.target.value as DeviceFuelMode;
                        const found = BOILER_FUEL_MODES.find((m) => m.mode === mode);
                        setEquipDraft((prev) => ({
                          ...prev,
                          boilers: prev.boilers.map((item, i) =>
                            i === idx
                              ? mode === 'multi'
                                ? {
                                    ...item,
                                    fuelMode: 'multi',
                                    fuelUnit: found?.defaultUnit || 'm³',
                                    primaryFuelMode: found?.primaryMode || 'gas',
                                    secondaryFuelMode: found?.secondaryMode || 'diesel',
                                    secondaryFuelUnit: found?.secondaryUnit || 'L',
                                    extraFuels:
                                      item.extraFuels && item.extraFuels.length > 0
                                        ? item.extraFuels
                                        : [
                                            {
                                              fuelMode: found?.secondaryMode || 'diesel',
                                              fuelUnit: found?.secondaryUnit || 'L',
                                            },
                                          ],
                                  }
                                : {
                                    ...item,
                                    fuelMode: mode,
                                    fuelUnit:
                                      found?.defaultUnit || defaultUnitForFuelMode(mode),
                                    fuelName: mode === 'solid' ? item.fuelName : undefined,
                                    primaryFuelMode: undefined,
                                    secondaryFuelMode: undefined,
                                    secondaryFuelUnit: undefined,
                                    extraFuels: undefined,
                                  }
                              : item
                          ),
                        }));
                      }}
                      className="w-full h-9 px-2.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                    >
                      {BOILER_FUEL_MODES.map((m) => (
                        <option key={m.mode} value={m.mode}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!isMultiFuelMode(boiler.fuelMode) && boiler.fuelMode === 'solid' && (
                    <div className="w-full lg:w-44">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Solid Fuel Name
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={boiler.fuelName || ''}
                        disabled={disabled}
                        placeholder="e.g. Coal, Rice Husk"
                        onChange={(e) => {
                          const val = e.target.value;
                          setEquipDraft((prev) => ({
                            ...prev,
                            boilers: prev.boilers.map((item, i) =>
                              i === idx ? { ...item, fuelName: val } : item
                            ),
                          }));
                        }}
                        className="w-full h-9 px-2.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                      />
                    </div>
                  )}

                  {!isMultiFuelMode(boiler.fuelMode) &&
                    getUnitOptionsForFuelMode(boiler.fuelMode).length > 0 && (
                      <div className="w-28">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {getFuelLabel(boiler.fuelMode)} Unit
                        </label>
                        <select
                          value={boiler.fuelUnit || defaultUnitForFuelMode(boiler.fuelMode)}
                          disabled={disabled}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEquipDraft((prev) => ({
                              ...prev,
                              boilers: prev.boilers.map((item, i) =>
                                i === idx ? { ...item, fuelUnit: val } : item
                              ),
                            }));
                          }}
                          className="w-full h-9 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                        >
                          {getUnitOptionsForFuelMode(boiler.fuelMode).map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                  <div className="flex items-center justify-between lg:justify-end gap-2 pt-1 lg:pt-0">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDeviceFuelBadge(boiler)}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setEquipDraft((prev) => ({
                            ...prev,
                            boilers: prev.boilers.filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer shrink-0"
                        title="Remove boiler"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {isMultiFuelMode(boiler.fuelMode) &&
                  renderMultiFuelControls('boilers', idx, boiler, false)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Named Generators with Per-Unit Fuel Assignment */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Captive Generators ({equipDraft.generators.length})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Assign custom names and single or multiple fuels (2+ fuels) for each generator.
              </div>
            </div>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={disabled || equipDraft.generators.length >= 50}
              onClick={() => handleAddEquipDevice('generator')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 rounded-lg hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Generator
            </button>
          )}
        </div>

        {equipDraft.generators.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-1">
            No generators configured. Generator section will be hidden from the entry form.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-lg">
            {equipDraft.generators.map((gen, idx) => (
              <div key={gen.id} className="p-3">
                <div className="flex flex-col lg:flex-row lg:items-end gap-3">
                  <div className="flex-1 min-w-[180px]">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Generator #{idx + 1} Name
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={gen.name}
                      disabled={disabled}
                      placeholder={`e.g. Caterpillar Gen #${idx + 1}`}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEquipDraft((prev) => ({
                          ...prev,
                          generators: prev.generators.map((item, i) =>
                            i === idx ? { ...item, name: val } : item
                          ),
                        }));
                      }}
                      className="w-full h-9 px-3 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                    />
                  </div>

                  <div className="w-full lg:w-56">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Assigned Fuel Type
                    </label>
                    <select
                      value={isMultiFuelMode(gen.fuelMode) ? 'multi' : gen.fuelMode}
                      disabled={disabled}
                      onChange={(e) => {
                        const mode = e.target.value as DeviceFuelMode;
                        const found = GENERATOR_FUEL_MODES.find((m) => m.mode === mode);
                        setEquipDraft((prev) => ({
                          ...prev,
                          generators: prev.generators.map((item, i) =>
                            i === idx
                              ? mode === 'multi'
                                ? {
                                    ...item,
                                    fuelMode: 'multi',
                                    fuelUnit: found?.defaultUnit || 'm³',
                                    primaryFuelMode: found?.primaryMode || 'gas',
                                    secondaryFuelMode: found?.secondaryMode || 'diesel',
                                    secondaryFuelUnit: found?.secondaryUnit || 'L',
                                    extraFuels:
                                      item.extraFuels && item.extraFuels.length > 0
                                        ? item.extraFuels
                                        : [
                                            {
                                              fuelMode: found?.secondaryMode || 'diesel',
                                              fuelUnit: found?.secondaryUnit || 'L',
                                            },
                                          ],
                                  }
                                : {
                                    ...item,
                                    fuelMode: mode,
                                    fuelUnit:
                                      found?.defaultUnit || defaultUnitForFuelMode(mode),
                                    fuelName: mode === 'solid' ? item.fuelName : undefined,
                                    primaryFuelMode: undefined,
                                    secondaryFuelMode: undefined,
                                    secondaryFuelUnit: undefined,
                                    extraFuels: undefined,
                                  }
                              : item
                          ),
                        }));
                      }}
                      className="w-full h-9 px-2.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                    >
                      {GENERATOR_FUEL_MODES.map((m) => (
                        <option key={m.mode} value={m.mode}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!isMultiFuelMode(gen.fuelMode) && gen.fuelMode === 'solid' && (
                    <div className="w-full lg:w-44">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Solid Fuel Name
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={gen.fuelName || ''}
                        disabled={disabled}
                        placeholder="e.g. Coal, Rice Husk"
                        onChange={(e) => {
                          const val = e.target.value;
                          setEquipDraft((prev) => ({
                            ...prev,
                            generators: prev.generators.map((item, i) =>
                              i === idx ? { ...item, fuelName: val } : item
                            ),
                          }));
                        }}
                        className="w-full h-9 px-2.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                      />
                    </div>
                  )}

                  {!isMultiFuelMode(gen.fuelMode) &&
                    getUnitOptionsForFuelMode(gen.fuelMode).length > 0 && (
                      <div className="w-28">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {getFuelLabel(gen.fuelMode)} Unit
                        </label>
                        <select
                          value={gen.fuelUnit || defaultUnitForFuelMode(gen.fuelMode)}
                          disabled={disabled}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEquipDraft((prev) => ({
                              ...prev,
                              generators: prev.generators.map((item, i) =>
                                i === idx ? { ...item, fuelUnit: val } : item
                              ),
                            }));
                          }}
                          className="w-full h-9 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                        >
                          {getUnitOptionsForFuelMode(gen.fuelMode).map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                  <div className="flex items-center justify-between lg:justify-end gap-2 pt-1 lg:pt-0">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDeviceFuelBadge(gen)}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setEquipDraft((prev) => ({
                            ...prev,
                            generators: prev.generators.filter((_, i) => i !== idx),
                          }))
                        }
                        className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer shrink-0"
                        title="Remove generator"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {isMultiFuelMode(gen.fuelMode) &&
                  renderMultiFuelControls('generators', idx, gen, true)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Named Water / Deep Pumps */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Droplets className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Water / Deep Pumps ({equipDraft.waterPumps.length})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Add multiple submersible or deep tube-well pumps. Combined totals roll up into Water utility automatically.
              </div>
            </div>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={disabled || equipDraft.waterPumps.length >= 50}
              onClick={() => handleAddEquipDevice('waterPump')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 rounded-lg hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Water Pump
            </button>
          )}
        </div>

        {equipDraft.waterPumps.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-1">
            No individual pumps added — uses the standard single Water row in Daily Operation.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-lg">
            {equipDraft.waterPumps.map((pump, idx) => (
              <div
                key={pump.id}
                className="p-3 flex flex-col sm:flex-row sm:items-end gap-3"
              >
                <div className="flex-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Pump #{idx + 1} Name
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={pump.name}
                    disabled={disabled}
                    placeholder={`e.g. Deep Pump #${idx + 1}`}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEquipDraft((prev) => ({
                        ...prev,
                        waterPumps: prev.waterPumps.map((item, i) =>
                          i === idx ? { ...item, name: val } : item
                        ),
                      }));
                    }}
                    className="w-full h-9 px-3 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                  />
                </div>
                <div className="w-28">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Meter Unit
                  </label>
                  <select
                    value={pump.unit || 'm³'}
                    disabled={disabled}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEquipDraft((prev) => ({
                        ...prev,
                        waterPumps: prev.waterPumps.map((item, i) =>
                          i === idx ? { ...item, unit: val } : item
                        ),
                      }));
                    }}
                    className="w-full h-9 px-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                  >
                    <option value="m³">m³</option>
                    <option value="L">L (Liters)</option>
                  </select>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setEquipDraft((prev) => ({
                        ...prev,
                        waterPumps: prev.waterPumps.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer self-end"
                    title="Remove water pump"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Named Solar Systems */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sun className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Solar Power Systems ({equipDraft.solars.length})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Add and name rooftop or ground-mounted solar arrays / inverters.
              </div>
            </div>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={disabled || equipDraft.solars.length >= 50}
              onClick={() => handleAddEquipDevice('solar')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/70 rounded-lg hover:bg-teal-100 dark:hover:bg-teal-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Solar System
            </button>
          )}
        </div>

        {equipDraft.solars.length === 0 ? (
          <p className="text-xs text-slate-400 italic py-1">
            No solar systems configured. Solar section will be hidden from the entry form.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-lg">
            {equipDraft.solars.map((solar, idx) => (
              <div key={solar.id} className="p-3 flex items-end gap-3">
                <div className="flex-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Solar System #{idx + 1} Name
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={solar.name}
                    disabled={disabled}
                    placeholder={`e.g. Rooftop Solar #${idx + 1}`}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEquipDraft((prev) => ({
                        ...prev,
                        solars: prev.solars.map((item, i) =>
                          i === idx ? { ...item, name: val } : item
                        ),
                      }));
                    }}
                    className="w-full h-9 px-3 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-50"
                  />
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setEquipDraft((prev) => ({
                        ...prev,
                        solars: prev.solars.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                    title="Remove solar system"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <span className="text-xs text-slate-500 dark:text-slate-400">
          Only added devices &amp; selected grid providers appear in the Daily Operation form, with configured fuel types &amp; units ready for daily operation.
        </span>
        <div className="flex items-center gap-2">
          {onClose && (
            <button
              type="button"
              disabled={equipBusy}
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              {canEdit ? 'Cancel' : 'Close'}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              disabled={equipBusy}
              onClick={() => void handleSaveEquipmentConfig()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-teal-700 text-white text-xs font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {equipBusy ? 'Saving...' : 'Save Equipment Setup'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
