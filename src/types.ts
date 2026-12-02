import type { Timestamp } from 'firebase/firestore';

export type UserStatus = 'pending' | 'approved' | 'rejected';
export type UserRole = 'admin' | 'entry' | 'viewer';

export const GRID_PROVIDER_OPTIONS = [
  'PDB',
  'DESCO',
  'REB',
  'DPDC',
  'WZPDCL',
  'NESCO',
] as const;

export type GridProviderName = (typeof GRID_PROVIDER_OPTIONS)[number];

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  status: UserStatus;
  role: UserRole;
  companies: string[];
  viewCompanies: string[];
  allowedUtilities?: string[];
  organization?: string;
  department?: string;
  designation?: string;
  phone?: string;
  employeeId?: string;
  photoUrl?: string;
  tourCompleted?: boolean;
  dailyMailEnabled?: boolean;
  dailyMailEmail?: string;
  dailyMailTime?: string;
  lastDailyMailSentDate?: string;
  emailVerificationBypassed?: boolean;
  createdByAdmin?: string;
  createdAt: Timestamp | null;
}

export interface UserDirectoryEntry {
  uid: string;
  name: string;
  organization: string;
  department: string;
  designation: string;
  employeeId: string;
  photoUrl?: string;
  status: UserStatus;
  role: UserRole;
  companies: string[];
  viewCompanies: string[];
  allowedUtilities: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface OwnProfileUpdates {
  name: string;
  organization: string;
  department: string;
  designation: string;
  phone: string;
  employeeId: string;
  photoUrl?: string;
}

export type AdminUserUpdates = Partial<
  Pick<
    UserProfile,
    | 'status'
    | 'role'
    | 'companies'
    | 'viewCompanies'
    | 'allowedUtilities'
    | 'name'
    | 'organization'
    | 'department'
    | 'designation'
    | 'phone'
    | 'employeeId'
    | 'photoUrl'
    | 'dailyMailEnabled'
    | 'dailyMailEmail'
    | 'dailyMailTime'
    | 'lastDailyMailSentDate'
    | 'emailVerificationBypassed'
  >
>;

export interface AdminCreateUserInput {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  organization?: string;
  department?: string;
  designation?: string;
  phone?: string;
  employeeId?: string;
  companies: string[];
  viewCompanies: string[];
  allowedUtilities?: string[];
}

export type SingleDeviceFuelMode =
  | 'gas'
  | 'cng'
  | 'lng'
  | 'lpg'
  | 'sng'
  | 'diesel'
  | 'solid'
  | 'electric';
export type DeviceFuelMode = SingleDeviceFuelMode | 'dual' | 'multi';

export interface PlantDeviceFuelSpec {
  fuelMode: SingleDeviceFuelMode;
  fuelUnit: string;
  fuelName?: string;
}

export interface PlantDeviceConfig {
  id: string;
  name: string;
  fuelMode: DeviceFuelMode;
  fuelUnit: string;
  fuelName?: string;
  primaryFuelMode?: SingleDeviceFuelMode;
  secondaryFuelMode?: SingleDeviceFuelMode;
  secondaryFuelUnit?: string;
  extraFuels?: PlantDeviceFuelSpec[];
}

export interface SolarDeviceConfig {
  id: string;
  name: string;
}

export interface WaterPumpDeviceConfig {
  id: string;
  name: string;
  unit: string;
}

export type GridTariffOrder = 'offPeakFirst' | 'peakFirst';

export interface CompanyDeviceConfigs {
  boilers: PlantDeviceConfig[];
  generators: PlantDeviceConfig[];
  solars: SolarDeviceConfig[];
  waterPumps?: WaterPumpDeviceConfig[];
  gridTariffOrder?: GridTariffOrder;
}

export interface PlantEquipmentConfig {
  equipmentConfigured?: boolean;
  boilerCount?: number;
  boilerFuelUnit?: string;
  dieselGeneratorCount?: number;
  gasGeneratorCount?: number;
  solarCount?: number;
  waterPumpCount?: number;
  gridProviders?: string[];
  gridHasPeakOffPeak?: boolean;
  deviceConfigs?: string;
}

export interface CompanyItem extends PlantEquipmentConfig {
  id: string;
  name: string;
  order?: number;
  createdBy: string;
  createdAt: Timestamp | null;
}

export interface UtilityItem {
  id: string;
  name: string;
  unit: string;
  color: string;
  order: number;
  createdBy: string;
  createdAt: Timestamp | null;
}

export interface UtilityEntry {
  id: string;
  date: string; // YYYY-MM-DD
  company: string;
  utilityId: string;
  utilityName: string;
  unit: string;
  consumption: number;
  cost: number;
  unitCost?: number;
  operatingHours?: number;
  note: string;
  enteredBy: string;
  enteredByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type GoogleSheetsSyncMode = 'appsScript';
export type GoogleSheetsSyncDirection = 'push' | 'pull' | 'none';

export interface GoogleSheetsConfig {
  spreadsheetId: string;
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  sheetName: string;
  syncMode?: GoogleSheetsSyncMode;
  webhookUrl?: string;
  autoSyncEnabled?: boolean;
  lastSyncedHash?: string;
  lastSyncDirection?: GoogleSheetsSyncDirection;
  lastSyncSummary?: string;
  lastSyncedCount: number;
  lastSyncedAt: Timestamp | null;
  updatedBy: string;
  updatedAt: Timestamp | null;
}

export interface MailRelayConfig {
  webhookUrl: string;
  senderLabel?: string;
  updatedBy: string;
  updatedAt: Timestamp | null;
}

export type AutoSyncStatusKind =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'error'
  | 'disabled';

export interface AutoSyncState {
  status: AutoSyncStatusKind;
  lastResultText: string;
  lastSyncedAt: Date | null;
  lastDirection: GoogleSheetsSyncDirection;
  lastPushedRows: number;
  lastRestoredRows: number;
}

export interface SheetRestoreResult {
  created: number;
  updated: number;
  generationUpdated: number;
  createdCompanies: number;
  skipped: number;
  summary: string;
}

export interface UserUnitRate {
  id: string;
  company: string;
  utilityId: string;
  unitCost: number;
  effectiveDate?: string; // YYYY-MM-DD or '0000-00-00' for baseline
  updatedBy?: string;
  updatedAt: Timestamp | null;
}

export type GridTariffPeriod = 'flat' | 'peak' | 'offPeak';

export interface GridProviderReading {
  provider: string;
  tariff?: GridTariffPeriod;
  kwh: number;
  operatingHours?: number;
  unitCost: number;
  cost: number;
}

export interface DeviceFuelReading {
  fuelMode: SingleDeviceFuelMode;
  fuelUnit: string;
  fuelName?: string;
  qty: number;
  unitCost: number;
  cost: number;
}

export interface BoilerUnitReading {
  unitIndex: number;
  deviceId?: string;
  deviceName?: string;
  fuelMode?: DeviceFuelMode;
  fuelName?: string;
  primaryFuelMode?: SingleDeviceFuelMode;
  secondaryFuelMode?: SingleDeviceFuelMode;
  operatingHours?: number;
  steamKg: number;
  fuelQty: number;
  fuelUnit: string;
  fuelUnitCost: number;
  fuelCost: number;
  secondaryFuelQty?: number;
  secondaryFuelUnit?: string;
  secondaryFuelUnitCost?: number;
  secondaryFuelCost?: number;
  extraFuels?: DeviceFuelReading[];
  totalFuelCost?: number;
}

export interface GeneratorUnitReading {
  unitIndex: number;
  deviceId?: string;
  deviceName?: string;
  fuelMode?: DeviceFuelMode;
  fuelName?: string;
  primaryFuelMode?: SingleDeviceFuelMode;
  secondaryFuelMode?: SingleDeviceFuelMode;
  operatingHours?: number;
  kwh: number;
  fuelQty: number;
  fuelUnit: string;
  fuelUnitCost: number;
  fuelCost: number;
  secondaryFuelQty?: number;
  secondaryFuelUnit?: string;
  secondaryFuelUnitCost?: number;
  secondaryFuelCost?: number;
  extraFuels?: DeviceFuelReading[];
  totalFuelCost?: number;
}

export interface SolarUnitReading {
  unitIndex: number;
  deviceId?: string;
  deviceName?: string;
  operatingHours?: number;
  kwh: number;
  unitCost?: number;
  savings: number;
}

export interface WaterPumpUnitReading {
  unitIndex: number;
  deviceId?: string;
  deviceName?: string;
  operatingHours?: number;
  consumption: number;
  unit: string;
  unitCost: number;
  cost: number;
}

export interface GenerationUnitReadings {
  boilers?: number[];
  boilerUnits?: BoilerUnitReading[];
  generatorUnits?: GeneratorUnitReading[];
  dieselGens?: number[];
  dieselGenUnits?: GeneratorUnitReading[];
  gasGens?: number[];
  gasGenUnits?: GeneratorUnitReading[];
  solarUnits?: number[];
  solarUnitDetails?: SolarUnitReading[];
  waterPumpUnits?: WaterPumpUnitReading[];
}

export interface GenerationEntry {
  id: string;
  date: string; // YYYY-MM-DD
  company: string;
  boilerCount: number;
  steamKg: number;
  boilerFuelQty: number;
  boilerFuelUnit: string;
  boilerFuelCost: number;
  boilerOperatingHours?: number;
  generatorCount: number;
  generatorKwh: number;
  generatorFuelQty: number;
  generatorFuelUnit: string;
  generatorFuelCost: number;
  generatorOperatingHours?: number;
  dieselGeneratorCount?: number;
  dieselGenKwh?: number;
  dieselFuelQty?: number;
  dieselFuelCost?: number;
  gasGeneratorCount?: number;
  gasGenKwh?: number;
  gasFuelQty?: number;
  gasFuelCost?: number;
  solarSystemCount: number;
  solarKwh: number;
  solarSavings: number;
  solarOperatingHours?: number;
  gridProviderBreakdown?: string;
  unitReadings?: string;
  note: string;
  enteredBy: string;
  enteredByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type EquipmentSpecCategory =
  | 'generator'
  | 'boiler'
  | 'deep_pump'
  | 'water_line'
  | 'solar'
  | 'transformer'
  | 'other';

export type EquipmentStatus = 'active' | 'standby' | 'maintenance' | 'inactive';

export interface CompanyInfrastructure {
  companyName: string;
  totalDeepPumps: number;
  deepPumpDia: string;
  waterLineCount: number;
  waterLineDia: string;
  waterTankCapacity?: string;
  wtpEtpCapacity?: string;
  gasLineSpec?: string;
  substationCapacity?: string;
  notes?: string;
  updatedBy: string;
  updatedByName: string;
  updatedAt: Timestamp | null;
}

export interface EquipmentSpecItem {
  id: string;
  companyName: string;
  category: EquipmentSpecCategory;
  name: string;
  tagCode?: string;
  brandModel?: string;
  capacity?: string;
  pipeDiaOrSize?: string;
  fuelOrPowerSource?: string;
  operatingSpec?: string;
  serialOrYear?: string;
  status: EquipmentStatus;
  notes?: string;
  createdBy: string;
  updatedBy: string;
  updatedByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface FactoryBudget {
  id: string;
  companyId: string;
  companyName: string;
  month: string; // YYYY-MM
  monthlySpendLimit: number;
  monthlyCarbonCapKg?: number;
  targetSolarSharePct?: number;
  alertThresholdPct: number;
  notes?: string;
  updatedBy: string;
  updatedByName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface FactoryBudgetInput {
  companyId: string;
  companyName: string;
  month: string;
  monthlySpendLimit: number;
  monthlyCarbonCapKg?: number;
  targetSolarSharePct?: number;
  alertThresholdPct: number;
  notes?: string;
}

export type ActivePage =
  | 'dashboard'
  | 'entry'
  | 'reports'
  | 'forecast'
  | 'profile'
  | 'admin';
