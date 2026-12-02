import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  type User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  onIdTokenChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ADMIN_EMAIL, DEFAULT_COMPANIES, DEFAULT_UTILITIES } from '../config';
import { resolvedFirebaseConfig } from '../firebaseConfig';
import {
  OperationType,
  auth,
  changeCurrentUserPassword,
  createAuthUserWithoutSessionChange,
  db,
  handleFirestoreError,
} from '../firebase';
import {
  type ReconciliationPlan,
  buildRestorePlanFromWorkbook,
  computeRecordHashSnapshot,
  fetchWorkbookTabsFromAppsScript,
  makeGenerationCompositeKey,
  makeUtilityCompositeKey,
  scopeRecordsByCompanies,
  syncViaAppsScriptWebhook,
} from '../services/googleSheets';
import type {
  AdminCreateUserInput,
  AdminUserUpdates,
  AutoSyncState,
  CompanyItem,
  FactoryBudget,
  FactoryBudgetInput,
  GenerationEntry,
  GoogleSheetsConfig,
  GoogleSheetsSyncDirection,
  GoogleSheetsSyncMode,
  GridTariffOrder,
  MailRelayConfig,
  OwnProfileUpdates,
  SheetRestoreResult,
  UserDirectoryEntry,
  UserProfile,
  UserUnitRate,
  UtilityEntry,
  UtilityItem,
} from '../types';
import {
  parseCompanyDeviceConfigs,
  resolveCompanyDeviceConfigs,
} from '../utils/equipment';
import { toSafeFirestoreId } from '../utils/formatters';
import { mergeRateSchedules } from '../utils/rates';

const PENDING_SIGNUP_ORG_PREFIX = 'utility_hub_pending_org_';

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function clampUtf8Bytes(raw: string, maxBytes: number): string {
  const sliced = raw.slice(0, maxBytes);
  if (!utf8Encoder || utf8Encoder.encode(sliced).length <= maxBytes) {
    return sliced;
  }
  let out = '';
  for (const ch of sliced) {
    if (utf8Encoder.encode(out + ch).length > maxBytes) break;
    out += ch;
  }
  return out;
}

function savePendingSignupOrg(email: string, organization: string) {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const cleanOrg = organization.trim().slice(0, 100);
    if (!cleanEmail || !cleanOrg || typeof window === 'undefined') return;
    window.localStorage.setItem(`${PENDING_SIGNUP_ORG_PREFIX}${cleanEmail}`, cleanOrg);
  } catch {
    // Ignore storage errors
  }
}

function consumePendingSignupOrg(email: string): string {
  try {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || typeof window === 'undefined') return '';
    const key = `${PENDING_SIGNUP_ORG_PREFIX}${cleanEmail}`;
    const value = window.localStorage.getItem(key) || '';
    if (value) window.localStorage.removeItem(key);
    return value.trim().slice(0, 100);
  } catch {
    return '';
  }
}

function sortCompaniesList(list: CompanyItem[]): CompanyItem[] {
  return [...list].sort((a, b) => {
    const orderA =
      typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : 10000;
    const orderB =
      typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : 10000;
    if (orderA !== orderB) return orderA - orderB;
    return a.name.localeCompare(b.name);
  });
}

function sanitizePhotoUrl(raw?: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 45000) return '';
  if (
    /^https:\/\/.+/i.test(trimmed) ||
    /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return '';
}

function mapUserProfileDoc(
  uid: string,
  data: Record<string, unknown>,
  fallbackName = 'User',
  fallbackEmail = ''
): UserProfile {
  const rawCompanies = Array.isArray(data.companies) ? data.companies.map(String) : [];
  const trimmedCompanies = Array.from(
    new Set(rawCompanies.map((c) => c.trim()).filter(Boolean))
  );
  if (rawCompanies.some((c) => c !== c.trim())) {
    console.warn('Detected untrimmed whitespace in user companies array:', {
      uid,
      rawCompanies,
    });
  }
  const rawViewCompanies = Array.isArray(data.viewCompanies)
    ? data.viewCompanies.map(String)
    : [];
  const trimmedViewCompanies = Array.from(
    new Set(rawViewCompanies.map((c) => c.trim()).filter(Boolean))
  );

  return {
    uid,
    name: String(data.name || fallbackName || 'User'),
    email: String(data.email || fallbackEmail || ''),
    status: data.status as UserProfile['status'],
    role: data.role as UserProfile['role'],
    companies: trimmedCompanies,
    viewCompanies: trimmedViewCompanies,
    allowedUtilities: Array.isArray(data.allowedUtilities)
      ? Array.from(new Set(data.allowedUtilities.map((u) => String(u).trim()).filter(Boolean)))
      : [],
    organization: typeof data.organization === 'string' ? data.organization : '',
    department: typeof data.department === 'string' ? data.department : '',
    designation: typeof data.designation === 'string' ? data.designation : '',
    phone: typeof data.phone === 'string' ? data.phone : '',
    employeeId: typeof data.employeeId === 'string' ? data.employeeId : '',
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : '',
    tourCompleted: Boolean(data.tourCompleted),
    dailyMailEnabled: Boolean(data.dailyMailEnabled),
    dailyMailEmail:
      typeof data.dailyMailEmail === 'string' ? data.dailyMailEmail : '',
    dailyMailTime:
      typeof data.dailyMailTime === 'string' ? data.dailyMailTime : '',
    lastDailyMailSentDate:
      typeof data.lastDailyMailSentDate === 'string'
        ? data.lastDailyMailSentDate
        : '',
    emailVerificationBypassed: Boolean(data.emailVerificationBypassed),
    createdByAdmin:
      typeof data.createdByAdmin === 'string' ? data.createdByAdmin : '',
    createdAt: (data.createdAt as UserProfile['createdAt']) ?? null,
  };
}

interface AppContextValue {
  user: User | null;
  emailVerified: boolean;
  authReady: boolean;
  profile: UserProfile | null;
  profileLoading: boolean;
  profileError: string | null;
  dataLoading: boolean;
  publicCompanies: string[];
  companies: CompanyItem[];
  utilities: UtilityItem[];
  entries: UtilityEntry[];
  generationEntries: GenerationEntry[];
  budgets: FactoryBudget[];
  userUnitRates: UserUnitRate[];
  companyRates: UserUnitRate[];
  effectiveUnitRates: UserUnitRate[];
  allUsers: UserProfile[];
  directoryUsers: UserDirectoryEntry[];
  sheetsConfig: GoogleSheetsConfig | null;
  mailConfig: MailRelayConfig | null;
  autoSyncState: AutoSyncState;
  signUpWithEmail: (
    name: string,
    email: string,
    password: string,
    organization?: string
  ) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  updateOwnProfile: (updates: OwnProfileUpdates) => Promise<void>;
  completeOnboardingTour: () => Promise<void>;
  adminUpdateUser: (target: UserProfile, updates: AdminUserUpdates) => Promise<void>;
  adminCreateUser: (input: AdminCreateUserInput) => Promise<UserProfile>;
  saveMailConfig: (webhookUrl: string, senderLabel?: string) => Promise<void>;
  removeMailConfig: () => Promise<void>;
  saveFactoryBudget: (input: FactoryBudgetInput) => Promise<void>;
  deleteFactoryBudget: (budgetId: string) => Promise<void>;
  syncPublicCompanies: (namesOverride?: string[]) => Promise<void>;
  moveCompanyOrder: (companyId: string, direction: 'up' | 'down') => Promise<void>;
  moveUtilityOrder: (utilityId: string, direction: 'up' | 'down') => Promise<void>;
  updateCompanyGridTariffOrder: (
    companyId: string,
    order: GridTariffOrder
  ) => Promise<void>;
  saveSheetsConfig: (config: {
    spreadsheetId: string;
    spreadsheetUrl: string;
    spreadsheetTitle: string;
    sheetName: string;
    syncMode?: GoogleSheetsSyncMode;
    webhookUrl?: string;
    autoSyncEnabled?: boolean;
    lastSyncedCount?: number;
  }) => Promise<void>;
  toggleAutoSync: (enabled: boolean) => Promise<void>;
  removeSheetsConfig: () => Promise<void>;
  syncEntriesToConnectedSheet: (
    entriesOverride?: UtilityEntry[],
    ensureTabKeys?: Array<{ company: string; monthKey: string }>,
    pruneStaleTabs?: boolean,
    utilitiesOverride?: UtilityItem[],
    generationEntriesOverride?: GenerationEntry[],
    options?: {
      companiesOverride?: CompanyItem[];
      silent?: boolean;
    }
  ) => Promise<number>;
  importEntriesFromConnectedSheet: () => Promise<SheetRestoreResult>;
  resetPassword: (email: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  checkEmailVerified: () => Promise<boolean>;
  resendVerification: () => Promise<void>;
  checkApprovalStatus: () => Promise<'pending' | 'approved' | 'rejected' | 'unknown'>;
  retryProfileLoad: () => Promise<void>;
  seedDefaultsIfNeeded: (force?: boolean) => Promise<void>;
}

const DEFAULT_AUTO_SYNC_STATE: AutoSyncState = {
  status: 'idle',
  lastResultText: '',
  lastSyncedAt: null,
  lastDirection: 'none',
  lastPushedRows: 0,
  lastRestoredRows: 0,
};

const AppContext = createContext<AppContextValue | null>(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [, setAuthTick] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [publicCompanies, setPublicCompanies] = useState<string[]>([...DEFAULT_COMPANIES]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [utilities, setUtilities] = useState<UtilityItem[]>([]);
  const [entries, setEntries] = useState<UtilityEntry[]>([]);
  const [generationEntries, setGenerationEntries] = useState<GenerationEntry[]>([]);
  const [budgets, setBudgets] = useState<FactoryBudget[]>([]);
  const [userUnitRates, setUserUnitRates] = useState<UserUnitRate[]>([]);
  const [companyRates, setCompanyRates] = useState<UserUnitRate[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [viewerDirectoryUsers, setViewerDirectoryUsers] = useState<UserDirectoryEntry[]>([]);
  const [sheetsConfig, setSheetsConfig] = useState<GoogleSheetsConfig | null>(null);
  const [mailConfig, setMailConfig] = useState<MailRelayConfig | null>(null);
  const [autoSyncState, setAutoSyncState] = useState<AutoSyncState>(DEFAULT_AUTO_SYNC_STATE);

  const seededRef = useRef(false);
  const directoryBackfilledRef = useRef(false);
  const normalizedUserCompaniesRef = useRef<Set<string>>(new Set());
  const verificationBypassedUidRef = useRef<string | null>(null);
  const ensuringProfileUidRef = useRef<string | null>(null);
  const pushInFlightRef = useRef<Promise<number> | null>(null);
  const lastCompletedSyncHashRef = useRef<string>('');
  const syncBackoffUntilRef = useRef<number>(0);
  const syncConsecutiveErrorsRef = useRef<number>(0);

  // Fetch non-PII company names for unauthenticated Sign Up selector
  useEffect(() => {
    let active = true;
    const loadPublicCompanies = async () => {
      try {
        const snap = await getDoc(doc(db, 'publicConfig', 'companies'));
        if (!active) return;
        if (snap.exists()) {
          const raw = snap.data()?.names;
          if (Array.isArray(raw) && raw.length > 0) {
            const clean = Array.from(
              new Set(raw.map((n) => String(n).trim()).filter(Boolean))
            );
            if (clean.length > 0) {
              setPublicCompanies(clean);
            }
          }
        }
      } catch {
        // Keep DEFAULT_COMPANIES fallback silently before auth/seed
      }
    };
    void loadPublicCompanies();
    return () => {
      active = false;
    };
  }, []);

  const syncPublicCompanies = useCallback(
    async (namesOverride?: string[]) => {
      const source = namesOverride ?? companies.map((c) => c.name);
      const cleanNames = Array.from(
        new Set(source.map((n) => n.trim().slice(0, 100)).filter(Boolean))
      ).slice(0, 100);
      setPublicCompanies(cleanNames.length > 0 ? cleanNames : [...DEFAULT_COMPANIES]);
      try {
        await setDoc(doc(db, 'publicConfig', 'companies'), {
          names: cleanNames,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Could not sync publicConfig/companies:', err);
      }
    },
    [companies]
  );

  const ensureUserProfile = useCallback(async (firebaseUser: User): Promise<UserProfile | null> => {
    const userPath = `users/${firebaseUser.uid}`;
    const userRef = doc(db, 'users', firebaseUser.uid);
    const dirRef = doc(db, 'userDirectory', firebaseUser.uid);

    let snap;
    try {
      try {
        snap = await getDocFromServer(userRef);
      } catch (serverErr) {
        const msg =
          serverErr instanceof Error ? serverErr.message : String(serverErr);
        if (
          msg.includes('permission-denied') ||
          msg.includes('Missing or insufficient permissions')
        ) {
          throw serverErr;
        }
        snap = await getDoc(userRef);
      }
    } catch (readError) {
      handleFirestoreError(readError, OperationType.GET, userPath);
    }

    if (snap.exists()) {
      const mapped = mapUserProfileDoc(
        firebaseUser.uid,
        snap.data() as Record<string, unknown>,
        firebaseUser.displayName || 'User',
        firebaseUser.email || ''
      );

      const isAdminProvisionedApproved = Boolean(
        mapped.emailVerificationBypassed && mapped.status === 'approved'
      );
      if (!firebaseUser.emailVerified && !isAdminProvisionedApproved) {
        return null;
      }

      if (isAdminProvisionedApproved) {
        verificationBypassedUidRef.current = firebaseUser.uid;
      }

      const isBootstrappedEmail =
        (firebaseUser.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
      if (
        isBootstrappedEmail &&
        (mapped.role !== 'admin' || mapped.status !== 'approved')
      ) {
        await updateDoc(userRef, {
          role: 'admin',
          status: 'approved',
        });
        mapped.role = 'admin';
        mapped.status = 'approved';
      }

      // Non-blocking best-effort sync of non-PII userDirectory/{uid} if missing or needs bootstrap sync
      if (mapped.createdAt) {
        void (async () => {
          try {
            const dirSnap = await getDoc(dirRef);
            if (!dirSnap.exists()) {
              await setDoc(dirRef, {
                name: mapped.name.slice(0, 100),
                organization: (mapped.organization || '').slice(0, 100),
                department: (mapped.department || '').slice(0, 80),
                designation: (mapped.designation || '').slice(0, 80),
                employeeId: (mapped.employeeId || '').slice(0, 40),
                ...(mapped.photoUrl ? { photoUrl: sanitizePhotoUrl(mapped.photoUrl) } : {}),
                status: mapped.status,
                role: mapped.role,
                companies: mapped.companies,
                viewCompanies: mapped.viewCompanies,
                allowedUtilities: mapped.allowedUtilities || [],
                createdAt: mapped.createdAt,
                updatedAt: serverTimestamp(),
              });
            } else if (isBootstrappedEmail) {
              const dirData = dirSnap.data() as Record<string, unknown>;
              if (dirData.role !== 'admin' || dirData.status !== 'approved') {
                await updateDoc(dirRef, {
                  role: 'admin',
                  status: 'approved',
                  updatedAt: serverTimestamp(),
                });
              }
            }
          } catch (dirErr) {
            console.warn('Non-fatal userDirectory ensure error:', dirErr);
          }
        })();
      }

      return mapped;
    }

    if (!firebaseUser.emailVerified) {
      return null;
    }

    const email = firebaseUser.email || '';
    const isFirstAdmin = email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    const displayName =
      firebaseUser.displayName?.trim() ||
      email.split('@')[0] ||
      'User';
    const pendingOrg = consumePendingSignupOrg(email);

    const payload = {
      name: displayName.slice(0, 100),
      email: email.slice(0, 150),
      status: isFirstAdmin ? 'approved' : 'pending',
      role: isFirstAdmin ? 'admin' : 'viewer',
      companies: [] as string[],
      viewCompanies: [] as string[],
      ...(pendingOrg ? { organization: pendingOrg } : {}),
      createdAt: serverTimestamp(),
    };

    try {
      await setDoc(userRef, payload);
      const mapped = mapUserProfileDoc(
        firebaseUser.uid,
        payload,
        payload.name,
        payload.email
      );

      void (async () => {
        try {
          await setDoc(dirRef, {
            name: mapped.name.slice(0, 100),
            organization: (mapped.organization || '').slice(0, 100),
            department: '',
            designation: '',
            employeeId: '',
            status: mapped.status,
            role: mapped.role,
            companies: mapped.companies,
            viewCompanies: mapped.viewCompanies,
            allowedUtilities: mapped.allowedUtilities || [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (dirErr) {
          console.warn('Non-fatal userDirectory create error:', dirErr);
        }
      })();

      return mapped;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
  }, []);

  const seedDefaultsIfNeeded = useCallback(
    async (force = false) => {
      const currentUser = auth.currentUser;
      if (
        !currentUser ||
        (!currentUser.emailVerified &&
          verificationBypassedUidRef.current !== currentUser.uid)
      ) {
        return;
      }

    try {
      const [compSnap, utilSnap] = await Promise.all([
        getDocs(collection(db, 'companies')),
        getDocs(collection(db, 'utilities')),
      ]);

      const batch = writeBatch(db);
      let hasWrites = false;

      // Only auto-seed default companies on a brand-new empty workspace (when utilities
      // are also empty) unless explicitly triggered via the Admin "Seed Default" button.
      if (compSnap.empty && (force || utilSnap.empty)) {
        DEFAULT_COMPANIES.forEach((companyName, idx) => {
          const id = toSafeFirestoreId('comp', companyName);
          batch.set(doc(db, 'companies', id), {
            name: companyName,
            order: idx + 1,
            createdBy: currentUser.uid,
            createdAt: serverTimestamp(),
          });
          hasWrites = true;
        });
      }

      if (utilSnap.empty) {
        for (const util of DEFAULT_UTILITIES) {
          batch.set(doc(db, 'utilities', util.id), {
            name: util.name,
            unit: util.unit,
            color: util.color,
            order: util.order,
            createdBy: currentUser.uid,
            createdAt: serverTimestamp(),
          });
          hasWrites = true;
        }
      }

      if (hasWrites) {
        await batch.commit();
      }

      // Ensure publicConfig/companies is populated for the sign-up organization selector
      const latestCompSnap = compSnap.empty
        ? await getDocs(collection(db, 'companies'))
        : compSnap;
      const compNames = Array.from(
        new Set(
          latestCompSnap.docs
            .map((d) => ({
              name: String(d.data().name || '').trim(),
              order: typeof d.data().order === 'number' ? d.data().order : 10000,
            }))
            .filter((item) => Boolean(item.name))
            .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
            .map((item) => item.name)
        )
      );
      await setDoc(doc(db, 'publicConfig', 'companies'), {
        names: compNames,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'companies/utilities');
    }
  }, []);

  const formatProfileErrorMessage = useCallback((err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (
      raw.includes('the client is offline') ||
      raw.includes('unavailable') ||
      raw.includes('NOT_FOUND') ||
      raw.includes('timed out')
    ) {
      return `Unable to connect to Cloud Firestore. Ensure Cloud Firestore (${resolvedFirebaseConfig.firestoreDatabaseId || '(default)'} database) is enabled and Firestore rules are published in Firebase Console for this project.`;
    }
    if (raw.includes('Missing or insufficient permissions')) {
      return 'Firestore permission denied while loading your profile. Verify that firestore.rules are published in Firebase Console.';
    }
    return 'Unable to load your user profile from Firestore. Please check your Firebase configuration and try again.';
  }, []);

  const withTimeout = useCallback(
    async <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
      let timerId: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timerId = setTimeout(() => {
              reject(new Error(`${label} timed out after ${ms}ms`));
            }, ms);
          }),
        ]);
      } finally {
        if (timerId !== undefined) clearTimeout(timerId);
      }
    },
    []
  );

  // Auth listener
  useEffect(() => {
    let active = true;
    const authSafetyTimer = setTimeout(() => {
      if (active) {
        setAuthReady(true);
      }
    }, 4000);

    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      clearTimeout(authSafetyTimer);
      if (!active) return;

      if (!firebaseUser || verificationBypassedUidRef.current !== firebaseUser.uid) {
        verificationBypassedUidRef.current = null;
        setProfile(null);
      }
      setUser(firebaseUser);
      setEmailVerified(
        Boolean(firebaseUser?.emailVerified) ||
          Boolean(firebaseUser && verificationBypassedUidRef.current === firebaseUser.uid)
      );
      setProfileError(null);
      seededRef.current = false;
      setAuthReady(true);

      if (!firebaseUser) {
        setProfileLoading(false);
        return;
      }

      ensuringProfileUidRef.current = firebaseUser.uid;
      setProfileLoading(true);
      try {
        await withTimeout(firebaseUser.getIdToken(false), 6000, 'Auth token check').catch(
          () => firebaseUser.getIdToken(true)
        );
        const ensured = await withTimeout(
          ensureUserProfile(firebaseUser),
          15000,
          'Firestore profile lookup'
        );
        if (active) {
          const isBypassed = Boolean(
            ensured?.emailVerificationBypassed && ensured?.status === 'approved'
          );
          verificationBypassedUidRef.current = isBypassed ? firebaseUser.uid : null;
          setEmailVerified(Boolean(firebaseUser.emailVerified) || isBypassed);
          setProfile(ensured);
          setProfileError(null);
        }
      } catch (err) {
        console.error('Error ensuring profile:', err);
        if (active) {
          setProfileError(formatProfileErrorMessage(err));
        }
      } finally {
        if (ensuringProfileUidRef.current === firebaseUser.uid) {
          ensuringProfileUidRef.current = null;
        }
        if (active) {
          setProfileLoading(false);
        }
      }
    });

    const unsubToken = onIdTokenChanged(auth, (firebaseUser) => {
      if (!active) return;
      if (firebaseUser && ensuringProfileUidRef.current === firebaseUser.uid) {
        return;
      }
      const isBypassed = Boolean(
        firebaseUser && verificationBypassedUidRef.current === firebaseUser.uid
      );
      const verified = Boolean(firebaseUser?.emailVerified) || isBypassed;
      setEmailVerified(verified);
      if (!firebaseUser || !verified) {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      clearTimeout(authSafetyTimer);
      unsub();
      unsubToken();
    };
  }, [ensureUserProfile, formatProfileErrorMessage, withTimeout]);

  // Real-time listener on own user profile once verified and loaded
  useEffect(() => {
    if (!authReady || !user || !emailVerified || !profile) return;

    const userPath = `users/${user.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          const updated = mapUserProfileDoc(
            user.uid,
            snap.data() as Record<string, unknown>,
            user.displayName || 'User',
            user.email || ''
          );
          const isBypassed = Boolean(
            updated.emailVerificationBypassed && updated.status === 'approved'
          );
          verificationBypassedUidRef.current = isBypassed ? user.uid : null;
          setEmailVerified(Boolean(user.emailVerified) || isBypassed);
          setProfile(updated);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
    );

    return () => unsub();
  }, [authReady, user, emailVerified, profile?.uid]);

  // Seed default companies & utilities once when an approved admin logs in
  useEffect(() => {
    if (
      authReady &&
      emailVerified &&
      profile?.status === 'approved' &&
      profile?.role === 'admin' &&
      !seededRef.current
    ) {
      seededRef.current = true;
      void seedDefaultsIfNeeded();
    }
  }, [authReady, emailVerified, profile, seedDefaultsIfNeeded]);

  const viewCompaniesKey = (profile?.viewCompanies || []).join('|||');
  const entryCompaniesKey = (profile?.companies || []).join('|||');

  // Real-time data listeners only when approved
  useEffect(() => {
    if (!authReady || !user || !emailVerified || profile?.status !== 'approved') {
      setCompanies([]);
      setUtilities([]);
      setEntries([]);
      setGenerationEntries([]);
      setBudgets([]);
      setUserUnitRates([]);
      setCompanyRates([]);
      setAllUsers([]);
      setViewerDirectoryUsers([]);
      setSheetsConfig(null);
      setDataLoading(false);
      directoryBackfilledRef.current = false;
      return;
    }

    setDataLoading(true);
    let companiesLoaded = false;
    let utilitiesLoaded = false;
    let entriesLoaded = false;
    let generationLoaded = false;
    const markReady = () => {
      if (companiesLoaded && utilitiesLoaded && entriesLoaded && generationLoaded) {
        setDataLoading(false);
      }
    };

    const unsubCompanies = onSnapshot(
      query(collection(db, 'companies'), orderBy('name', 'asc')),
      (snap) => {
        const mappedCompanies: CompanyItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: String(data.name || ''),
            order: typeof data.order === 'number' ? data.order : undefined,
            equipmentConfigured: Boolean(data.equipmentConfigured),
            boilerCount:
              typeof data.boilerCount === 'number' ? data.boilerCount : undefined,
            boilerFuelUnit:
              typeof data.boilerFuelUnit === 'string' ? data.boilerFuelUnit : 'm³',
            dieselGeneratorCount:
              typeof data.dieselGeneratorCount === 'number'
                ? data.dieselGeneratorCount
                : undefined,
            gasGeneratorCount:
              typeof data.gasGeneratorCount === 'number'
                ? data.gasGeneratorCount
                : undefined,
            solarCount:
              typeof data.solarCount === 'number' ? data.solarCount : undefined,
            waterPumpCount:
              typeof data.waterPumpCount === 'number'
                ? data.waterPumpCount
                : undefined,
            gridProviders: Array.isArray(data.gridProviders)
              ? data.gridProviders.map(String)
              : [],
            gridHasPeakOffPeak: Boolean(data.gridHasPeakOffPeak),
            deviceConfigs:
              typeof data.deviceConfigs === 'string' ? data.deviceConfigs : undefined,
            createdBy: String(data.createdBy || ''),
            createdAt: data.createdAt ?? null,
          };
        });
        const sortedCompanies = sortCompaniesList(mappedCompanies);
        setCompanies(sortedCompanies);
        const liveNames = sortedCompanies.map((c) => c.name).filter(Boolean);
        if (liveNames.length > 0) {
          setPublicCompanies(liveNames);
        }
        companiesLoaded = true;
        markReady();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'companies');
      }
    );

    const unsubUtilities = onSnapshot(
      query(collection(db, 'utilities'), orderBy('order', 'asc')),
      (snap) => {
        setUtilities(
          snap.docs.map((d) => ({
            id: d.id,
            name: String(d.data().name || ''),
            unit: String(d.data().unit || ''),
            color: String(d.data().color || '#0F766E'),
            order: Number(d.data().order ?? 0),
            createdBy: String(d.data().createdBy || ''),
            createdAt: d.data().createdAt ?? null,
          }))
        );
        utilitiesLoaded = true;
        markReady();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'utilities');
      }
    );

    const mapEntryDoc = (
      id: string,
      data: Record<string, unknown>
    ): UtilityEntry => ({
      id,
      date: String(data.date || ''),
      company: String(data.company || ''),
      utilityId: String(data.utilityId || ''),
      utilityName: String(data.utilityName || ''),
      unit: String(data.unit || ''),
      consumption: Number(data.consumption ?? 0),
      cost: Number(data.cost ?? 0),
      unitCost: typeof data.unitCost === 'number' ? data.unitCost : undefined,
      operatingHours:
        typeof data.operatingHours === 'number' ? data.operatingHours : 0,
      note: String(data.note || ''),
      enteredBy: String(data.enteredBy || ''),
      enteredByName: String(data.enteredByName || ''),
      createdAt: (data.createdAt as UtilityEntry['createdAt']) ?? null,
      updatedAt: (data.updatedAt as UtilityEntry['updatedAt']) ?? null,
    });

    let unsubEntries = () => {};
    if (profile.role === 'admin') {
      unsubEntries = onSnapshot(
        query(collection(db, 'utilityEntries'), orderBy('date', 'desc')),
        (snap) => {
          setEntries(
            snap.docs.map((d) => mapEntryDoc(d.id, d.data() as Record<string, unknown>))
          );
          entriesLoaded = true;
          markReady();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'utilityEntries');
        }
      );
    } else {
      const allowedView = Array.from(
        new Set(
          [
            ...(profile.viewCompanies || []),
            ...(profile.role === 'entry' ? profile.companies || [] : []),
          ]
            .map((c) => c.trim())
            .filter(Boolean)
        )
      );

      if (allowedView.length === 0) {
        setEntries([]);
        entriesLoaded = true;
        markReady();
      } else {
        const chunks: string[][] = [];
        for (let i = 0; i < allowedView.length; i += 30) {
          chunks.push(allowedView.slice(i, i + 30));
        }

        const chunkMap = new Map<number, UtilityEntry[]>();
        const loadedChunks = new Set<number>();

        const chunkUnsubs = chunks.map((chunk, chunkIdx) =>
          onSnapshot(
            query(
              collection(db, 'utilityEntries'),
              where('company', 'in', chunk)
            ),
            (snap) => {
              chunkMap.set(
                chunkIdx,
                snap.docs.map((d) =>
                  mapEntryDoc(d.id, d.data() as Record<string, unknown>)
                )
              );
              loadedChunks.add(chunkIdx);

              const deduped = new Map<string, UtilityEntry>();
              for (const list of chunkMap.values()) {
                for (const item of list) {
                  deduped.set(item.id, item);
                }
              }
              const sorted = Array.from(deduped.values()).sort((a, b) =>
                b.date.localeCompare(a.date)
              );
              setEntries(sorted);

              if (loadedChunks.size === chunks.length) {
                entriesLoaded = true;
                markReady();
              }
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, 'utilityEntries');
            }
          )
        );

        unsubEntries = () => {
          for (const fn of chunkUnsubs) fn();
        };
      }
    }

    const mapGenerationDoc = (
      id: string,
      data: Record<string, unknown>
    ): GenerationEntry => ({
      id,
      date: String(data.date || ''),
      company: String(data.company || ''),
      boilerCount: Number(data.boilerCount ?? 0),
      steamKg: Number(data.steamKg ?? 0),
      boilerFuelQty: Number(data.boilerFuelQty ?? 0),
      boilerFuelUnit: String(data.boilerFuelUnit || 'm³'),
      boilerFuelCost: Number(data.boilerFuelCost ?? 0),
      boilerOperatingHours:
        typeof data.boilerOperatingHours === 'number'
          ? data.boilerOperatingHours
          : undefined,
      generatorCount: Number(data.generatorCount ?? 0),
      generatorKwh: Number(data.generatorKwh ?? 0),
      generatorFuelQty: Number(data.generatorFuelQty ?? 0),
      generatorFuelUnit: String(data.generatorFuelUnit || 'm³'),
      generatorFuelCost: Number(data.generatorFuelCost ?? 0),
      generatorOperatingHours:
        typeof data.generatorOperatingHours === 'number'
          ? data.generatorOperatingHours
          : undefined,
      dieselGeneratorCount:
        typeof data.dieselGeneratorCount === 'number'
          ? data.dieselGeneratorCount
          : undefined,
      dieselGenKwh:
        typeof data.dieselGenKwh === 'number' ? data.dieselGenKwh : undefined,
      dieselFuelQty:
        typeof data.dieselFuelQty === 'number' ? data.dieselFuelQty : undefined,
      dieselFuelCost:
        typeof data.dieselFuelCost === 'number' ? data.dieselFuelCost : undefined,
      gasGeneratorCount:
        typeof data.gasGeneratorCount === 'number'
          ? data.gasGeneratorCount
          : undefined,
      gasGenKwh: typeof data.gasGenKwh === 'number' ? data.gasGenKwh : undefined,
      gasFuelQty: typeof data.gasFuelQty === 'number' ? data.gasFuelQty : undefined,
      gasFuelCost:
        typeof data.gasFuelCost === 'number' ? data.gasFuelCost : undefined,
      solarSystemCount: Number(data.solarSystemCount ?? 0),
      solarKwh: Number(data.solarKwh ?? 0),
      solarSavings: Number(data.solarSavings ?? 0),
      solarOperatingHours:
        typeof data.solarOperatingHours === 'number'
          ? data.solarOperatingHours
          : undefined,
      gridProviderBreakdown:
        typeof data.gridProviderBreakdown === 'string'
          ? data.gridProviderBreakdown
          : undefined,
      unitReadings:
        typeof data.unitReadings === 'string' ? data.unitReadings : undefined,
      note: String(data.note || ''),
      enteredBy: String(data.enteredBy || ''),
      enteredByName: String(data.enteredByName || ''),
      createdAt: (data.createdAt as GenerationEntry['createdAt']) ?? null,
      updatedAt: (data.updatedAt as GenerationEntry['updatedAt']) ?? null,
    });

    let unsubGeneration = () => {};
    if (profile.role === 'admin') {
      unsubGeneration = onSnapshot(
        query(collection(db, 'generationEntries'), orderBy('date', 'desc')),
        (snap) => {
          setGenerationEntries(
            snap.docs.map((d) => mapGenerationDoc(d.id, d.data() as Record<string, unknown>))
          );
          generationLoaded = true;
          markReady();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'generationEntries');
        }
      );
    } else {
      const allowedView = Array.from(
        new Set(
          [
            ...(profile.viewCompanies || []),
            ...(profile.role === 'entry' ? profile.companies || [] : []),
          ]
            .map((c) => c.trim())
            .filter(Boolean)
        )
      );

      if (allowedView.length === 0) {
        setGenerationEntries([]);
        generationLoaded = true;
        markReady();
      } else {
        const chunks: string[][] = [];
        for (let i = 0; i < allowedView.length; i += 30) {
          chunks.push(allowedView.slice(i, i + 30));
        }

        const genChunkMap = new Map<number, GenerationEntry[]>();
        const genLoadedChunks = new Set<number>();

        const genChunkUnsubs = chunks.map((chunk, chunkIdx) =>
          onSnapshot(
            query(
              collection(db, 'generationEntries'),
              where('company', 'in', chunk)
            ),
            (snap) => {
              genChunkMap.set(
                chunkIdx,
                snap.docs.map((d) =>
                  mapGenerationDoc(d.id, d.data() as Record<string, unknown>)
                )
              );
              genLoadedChunks.add(chunkIdx);

              const deduped = new Map<string, GenerationEntry>();
              for (const list of genChunkMap.values()) {
                for (const item of list) {
                  deduped.set(item.id, item);
                }
              }
              const sorted = Array.from(deduped.values()).sort((a, b) =>
                b.date.localeCompare(a.date)
              );
              setGenerationEntries(sorted);

              if (genLoadedChunks.size === chunks.length) {
                generationLoaded = true;
                markReady();
              }
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, 'generationEntries');
            }
          )
        );

        unsubGeneration = () => {
          for (const fn of genChunkUnsubs) fn();
        };
      }
    }

    const mapBudgetDoc = (
      id: string,
      data: Record<string, unknown>
    ): FactoryBudget => ({
      id,
      companyId: String(data.companyId || ''),
      companyName: String(data.companyName || ''),
      month: String(data.month || ''),
      monthlySpendLimit: Number(data.monthlySpendLimit ?? 0),
      monthlyCarbonCapKg:
        typeof data.monthlyCarbonCapKg === 'number'
          ? data.monthlyCarbonCapKg
          : undefined,
      targetSolarSharePct:
        typeof data.targetSolarSharePct === 'number'
          ? data.targetSolarSharePct
          : undefined,
      alertThresholdPct: Number(data.alertThresholdPct ?? 85),
      notes: typeof data.notes === 'string' ? data.notes : undefined,
      updatedBy: String(data.updatedBy || ''),
      updatedByName: String(data.updatedByName || ''),
      createdAt: (data.createdAt as FactoryBudget['createdAt']) ?? null,
      updatedAt: (data.updatedAt as FactoryBudget['updatedAt']) ?? null,
    });

    let unsubBudgets = () => {};
    if (profile.role === 'admin') {
      unsubBudgets = onSnapshot(
        query(collection(db, 'budgets'), orderBy('month', 'desc')),
        (snap) => {
          setBudgets(
            snap.docs.map((d) => mapBudgetDoc(d.id, d.data() as Record<string, unknown>))
          );
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'budgets');
        }
      );
    } else {
      const allowedView = Array.from(
        new Set(
          (profile.viewCompanies || []).map((c) => c.trim()).filter(Boolean)
        )
      );
      if (allowedView.length === 0) {
        setBudgets([]);
      } else {
        const chunks: string[][] = [];
        for (let i = 0; i < allowedView.length; i += 30) {
          chunks.push(allowedView.slice(i, i + 30));
        }
        const budgetChunkMap = new Map<number, FactoryBudget[]>();
        const budgetUnsubs = chunks.map((chunk, chunkIdx) =>
          onSnapshot(
            query(collection(db, 'budgets'), where('companyName', 'in', chunk)),
            (snap) => {
              budgetChunkMap.set(
                chunkIdx,
                snap.docs.map((d) =>
                  mapBudgetDoc(d.id, d.data() as Record<string, unknown>)
                )
              );
              const deduped = new Map<string, FactoryBudget>();
              for (const list of budgetChunkMap.values()) {
                for (const item of list) deduped.set(item.id, item);
              }
              setBudgets(
                Array.from(deduped.values()).sort((a, b) =>
                  b.month.localeCompare(a.month)
                )
              );
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, 'budgets');
            }
          )
        );
        unsubBudgets = () => {
          for (const fn of budgetUnsubs) fn();
        };
      }
    }

    let unsubSheetsConfig = () => {};
    if (profile.role === 'admin' || profile.role === 'entry') {
      const isAdminRole = profile.role === 'admin';
      unsubSheetsConfig = onSnapshot(
        doc(db, 'integrations', 'googleSheets'),
        (snap) => {
          if (!snap.exists()) {
            setSheetsConfig(null);
            return;
          }
          const data = snap.data();
          const autoEnabled =
            data.autoSyncEnabled !== undefined ? Boolean(data.autoSyncEnabled) : true;
          const rawDir = String(data.lastSyncDirection || 'none');
          const lastSyncDirection: GoogleSheetsSyncDirection =
            rawDir === 'push' || rawDir === 'pull' ? rawDir : 'none';
          const cfg: GoogleSheetsConfig = {
            spreadsheetId: String(data.spreadsheetId || ''),
            spreadsheetUrl: String(data.spreadsheetUrl || ''),
            spreadsheetTitle: String(data.spreadsheetTitle || ''),
            sheetName: String(data.sheetName || ''),
            syncMode: 'appsScript',
            webhookUrl: String(data.webhookUrl || ''),
            autoSyncEnabled: autoEnabled,
            lastSyncedHash: String(data.lastSyncedHash || ''),
            lastSyncDirection,
            lastSyncSummary: String(data.lastSyncSummary || ''),
            lastSyncedCount: Number(data.lastSyncedCount ?? 0),
            lastSyncedAt: data.lastSyncedAt ?? null,
            updatedBy: String(data.updatedBy || ''),
            updatedAt: data.updatedAt ?? null,
          };
          if (isAdminRole && cfg.lastSyncedHash && !lastCompletedSyncHashRef.current) {
            lastCompletedSyncHashRef.current = cfg.lastSyncedHash;
          }
          setSheetsConfig(cfg);
        },
        (error) => {
          if (isAdminRole) {
            handleFirestoreError(error, OperationType.GET, 'integrations/googleSheets');
            return;
          }
          console.warn('Non-fatal integrations/googleSheets listener error for operator:', error);
          setSheetsConfig(null);
          setAutoSyncState(DEFAULT_AUTO_SYNC_STATE);
        }
      );
    } else {
      setSheetsConfig(null);
    }

    let unsubMailConfig = () => {};
    if (profile.role === 'admin') {
      unsubMailConfig = onSnapshot(
        doc(db, 'integrations', 'dailyMail'),
        (snap) => {
          if (!snap.exists()) {
            setMailConfig(null);
            return;
          }
          const data = snap.data();
          setMailConfig({
            webhookUrl: String(data.webhookUrl || ''),
            senderLabel: typeof data.senderLabel === 'string' ? data.senderLabel : '',
            updatedBy: String(data.updatedBy || ''),
            updatedAt: data.updatedAt ?? null,
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, 'integrations/dailyMail');
        }
      );
    } else {
      setMailConfig(null);
    }

    let unsubUsers = () => {};
    if (profile.role === 'admin') {
      unsubUsers = onSnapshot(
        query(collection(db, 'users'), orderBy('createdAt', 'desc')),
        (snap) => {
          const mappedUsers = snap.docs.map((d) =>
            mapUserProfileDoc(d.id, d.data() as Record<string, unknown>, '', '')
          );
          setAllUsers(mappedUsers);

          // Auto-heal any user doc whose raw companies/viewCompanies had leading/trailing whitespace
          // or duplicate names so Firestore rules exact string matching never rejects entry users.
          for (const d of snap.docs) {
            if (normalizedUserCompaniesRef.current.has(d.id)) continue;
            const raw = d.data() as Record<string, unknown>;
            const rawComp = Array.isArray(raw.companies) ? raw.companies.map(String) : [];
            const rawView = Array.isArray(raw.viewCompanies) ? raw.viewCompanies.map(String) : [];
            const mapped = mappedUsers.find((u) => u.uid === d.id);
            if (!mapped) continue;
            const compNeedsFix =
              rawComp.length !== mapped.companies.length ||
              rawComp.some((val, idx) => val !== mapped.companies[idx]);
            const viewNeedsFix =
              rawView.length !== mapped.viewCompanies.length ||
              rawView.some((val, idx) => val !== mapped.viewCompanies[idx]);
            if (compNeedsFix || viewNeedsFix) {
              normalizedUserCompaniesRef.current.add(d.id);
              void (async () => {
                try {
                  await updateDoc(doc(db, 'users', d.id), {
                    ...(compNeedsFix ? { companies: mapped.companies } : {}),
                    ...(viewNeedsFix ? { viewCompanies: mapped.viewCompanies } : {}),
                  });
                  await updateDoc(doc(db, 'userDirectory', d.id), {
                    ...(compNeedsFix ? { companies: mapped.companies } : {}),
                    ...(viewNeedsFix ? { viewCompanies: mapped.viewCompanies } : {}),
                    updatedAt: serverTimestamp(),
                  }).catch(() => {});
                } catch (normErr) {
                  console.warn('Could not auto-normalize user company scope:', normErr);
                }
              })();
            }
          }

          if (!directoryBackfilledRef.current && mappedUsers.length > 0) {
            directoryBackfilledRef.current = true;
            void (async () => {
              try {
                const dirSnap = await getDocs(collection(db, 'userDirectory'));
                const existingDirIds = new Set(dirSnap.docs.map((docItem) => docItem.id));
                const missingUsers = mappedUsers.filter(
                  (u) => !existingDirIds.has(u.uid) && u.createdAt
                );
                if (missingUsers.length > 0) {
                  for (let i = 0; i < missingUsers.length; i += 400) {
                    const chunk = missingUsers.slice(i, i + 400);
                    const batch = writeBatch(db);
                    for (const u of chunk) {
                      batch.set(doc(db, 'userDirectory', u.uid), {
                        name: (u.name || 'User').slice(0, 100),
                        organization: (u.organization || '').slice(0, 100),
                        department: (u.department || '').slice(0, 80),
                        designation: (u.designation || '').slice(0, 80),
                        employeeId: (u.employeeId || '').slice(0, 40),
                        ...(u.photoUrl ? { photoUrl: sanitizePhotoUrl(u.photoUrl) } : {}),
                        status: u.status,
                        role: u.role,
                        companies: u.companies,
                        viewCompanies: u.viewCompanies,
                        allowedUtilities: u.allowedUtilities || [],
                        createdAt: u.createdAt,
                        updatedAt: serverTimestamp(),
                      });
                    }
                    await batch.commit();
                  }
                }
              } catch (err) {
                console.warn('Non-fatal userDirectory backfill warning:', err);
              }
            })();
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'users');
        }
      );
    } else {
      setAllUsers([]);
    }

    let unsubDirectory = () => {};
    if (profile.role === 'viewer') {
      unsubDirectory = onSnapshot(
        query(
          collection(db, 'userDirectory'),
          where('status', 'in', ['approved', 'pending', 'rejected'])
        ),
        (snap) => {
          const list: UserDirectoryEntry[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              uid: d.id,
              name: String(data.name || 'User'),
              organization: String(data.organization || ''),
              department: String(data.department || ''),
              designation: String(data.designation || ''),
              employeeId: String(data.employeeId || ''),
              photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : '',
              status: data.status as UserDirectoryEntry['status'],
              role: data.role as UserDirectoryEntry['role'],
              companies: Array.isArray(data.companies) ? data.companies.map(String) : [],
              viewCompanies: Array.isArray(data.viewCompanies)
                ? data.viewCompanies.map(String)
                : [],
              allowedUtilities: Array.isArray(data.allowedUtilities)
                ? data.allowedUtilities.map(String)
                : [],
              createdAt: data.createdAt ?? null,
              updatedAt: data.updatedAt ?? null,
            };
          });
          list.sort((a, b) => a.name.localeCompare(b.name));
          setViewerDirectoryUsers(list);
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'userDirectory');
        }
      );
    } else {
      setViewerDirectoryUsers([]);
    }

    const unsubUserUnitRates = onSnapshot(
      collection(db, 'users', user.uid, 'unitRates'),
      (snap) => {
        setUserUnitRates(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              company: String(data.company || ''),
              utilityId: String(data.utilityId || ''),
              unitCost: Number(data.unitCost ?? 0),
              effectiveDate:
                typeof data.effectiveDate === 'string' ? data.effectiveDate : undefined,
              updatedAt: data.updatedAt ?? null,
            };
          })
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `users/${user.uid}/unitRates`);
      }
    );

    const mapCompanyRateDoc = (
      id: string,
      data: Record<string, unknown>
    ): UserUnitRate => ({
      id,
      company: String(data.company || ''),
      utilityId: String(data.utilityId || ''),
      unitCost: Number(data.unitCost ?? 0),
      effectiveDate:
        typeof data.effectiveDate === 'string' ? data.effectiveDate : undefined,
      updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
      updatedAt: (data.updatedAt as UserUnitRate['updatedAt']) ?? null,
    });

    let unsubCompanyRates = () => {};
    if (profile.role === 'admin') {
      unsubCompanyRates = onSnapshot(
        collection(db, 'companyRates'),
        (snap) => {
          setCompanyRates(
            snap.docs.map((d) =>
              mapCompanyRateDoc(d.id, d.data() as Record<string, unknown>)
            )
          );
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'companyRates');
        }
      );
    } else {
      const rateCompanies = Array.from(
        new Set(
          [
            ...(profile.role === 'entry' ? profile.companies || [] : []),
            ...(profile.viewCompanies || []),
          ]
            .map((c) => c.trim())
            .filter(Boolean)
        )
      );
      if (rateCompanies.length === 0) {
        setCompanyRates([]);
      } else {
        const chunks: string[][] = [];
        for (let i = 0; i < rateCompanies.length; i += 30) {
          chunks.push(rateCompanies.slice(i, i + 30));
        }
        const rateChunkMap = new Map<number, UserUnitRate[]>();
        const rateUnsubs = chunks.map((chunk, chunkIdx) =>
          onSnapshot(
            query(collection(db, 'companyRates'), where('company', 'in', chunk)),
            (snap) => {
              rateChunkMap.set(
                chunkIdx,
                snap.docs.map((d) =>
                  mapCompanyRateDoc(d.id, d.data() as Record<string, unknown>)
                )
              );
              const deduped = new Map<string, UserUnitRate>();
              for (const list of rateChunkMap.values()) {
                for (const item of list) deduped.set(item.id, item);
              }
              setCompanyRates(Array.from(deduped.values()));
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, 'companyRates');
            }
          )
        );
        unsubCompanyRates = () => {
          for (const fn of rateUnsubs) fn();
        };
      }
    }

    return () => {
      unsubCompanies();
      unsubUtilities();
      unsubEntries();
      unsubGeneration();
      unsubBudgets();
      unsubSheetsConfig();
      unsubMailConfig();
      unsubUsers();
      unsubDirectory();
      unsubUserUnitRates();
      unsubCompanyRates();
    };
  }, [
    authReady,
    user,
    emailVerified,
    profile?.status,
    profile?.role,
    viewCompaniesKey,
    entryCompaniesKey,
  ]);

  const signUpWithEmail = useCallback(
    async (name: string, email: string, password: string, organization?: string) => {
      if (organization) {
        savePendingSignupOrg(email, organization);
      }
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim() });
      await sendEmailVerification(cred.user);
      setUser(cred.user);
      setAuthTick((t) => t + 1);
    },
    []
  );

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const updateOwnProfile = useCallback(
    async (updates: OwnProfileUpdates) => {
      if (!profile) throw new Error('User profile is not loaded yet.');

      const cleanName = updates.name.trim().slice(0, 100);
      if (!cleanName) throw new Error('Full name is required.');

      const cleanOrg = updates.organization.trim().slice(0, 100);
      const cleanDept = updates.department.trim().slice(0, 80);
      const cleanDesig = updates.designation.trim().slice(0, 80);
      const cleanPhone = updates.phone.trim().slice(0, 30);
      const cleanEmpId = updates.employeeId.trim().slice(0, 40);
      const hasPhotoUpdate = updates.photoUrl !== undefined;
      const cleanPhoto = hasPhotoUpdate ? sanitizePhotoUrl(updates.photoUrl) : undefined;

      const current = auth.currentUser;
      if (!current) throw new Error('Not signed in.');

      const userPath = `users/${current.uid}`;
      const dirPath = `userDirectory/${current.uid}`;
      try {
        await updateDoc(doc(db, 'users', current.uid), {
          name: cleanName,
          organization: cleanOrg,
          department: cleanDept,
          designation: cleanDesig,
          phone: cleanPhone,
          employeeId: cleanEmpId,
          ...(hasPhotoUpdate ? { photoUrl: cleanPhoto } : {}),
        });

        if (cleanName !== (current.displayName || '').trim()) {
          try {
            await updateProfile(current, { displayName: cleanName });
          } catch {
            // Non-fatal auth displayName sync
          }
        }

        const dirRef = doc(db, 'userDirectory', current.uid);
        const dirSnap = await getDoc(dirRef);
        if (dirSnap.exists()) {
          await updateDoc(dirRef, {
            name: cleanName,
            organization: cleanOrg,
            department: cleanDept,
            designation: cleanDesig,
            employeeId: cleanEmpId,
            ...(hasPhotoUpdate ? { photoUrl: cleanPhoto } : {}),
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(dirRef, {
            name: cleanName,
            organization: cleanOrg,
            department: cleanDept,
            designation: cleanDesig,
            employeeId: cleanEmpId,
            ...(hasPhotoUpdate
              ? { photoUrl: cleanPhoto }
              : profile.photoUrl
              ? { photoUrl: sanitizePhotoUrl(profile.photoUrl) }
              : {}),
            status: profile.status,
            role: profile.role,
            companies: profile.companies || [],
            viewCompanies: profile.viewCompanies || [],
            allowedUtilities: profile.allowedUtilities || [],
            createdAt: profile.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `${userPath} / ${dirPath}`);
      }
    },
    [profile]
  );

  const completeOnboardingTour = useCallback(async () => {
    const uid = auth.currentUser?.uid || profile?.uid;
    if (uid && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(`utility_hub_tour_done_${uid}`, '1');
      } catch {
        // Ignore storage quota errors
      }
    }
    setProfile((prev) => (prev ? { ...prev, tourCompleted: true } : prev));
    const current = auth.currentUser;
    if (!current) return;
    try {
      await updateDoc(doc(db, 'users', current.uid), {
        tourCompleted: true,
      });
    } catch (err) {
      console.warn('Could not persist tourCompleted flag to Firestore:', err);
    }
  }, [profile?.uid]);

  const adminUpdateUser = useCallback(
    async (target: UserProfile, updates: AdminUserUpdates) => {
      const current = auth.currentUser;
      if (!current) throw new Error('Not signed in.');

      const isSelf = target.uid === current.uid;
      if (isSelf && (updates.status !== undefined || updates.role !== undefined)) {
        throw new Error('You cannot demote or reject your own administrator account.');
      }

      const sanitizedUserUpdates: Record<string, unknown> = {};
      const sanitizedDirUpdates: Record<string, unknown> = {};

      if (updates.status !== undefined) {
        sanitizedUserUpdates.status = updates.status;
        sanitizedDirUpdates.status = updates.status;
      }
      if (updates.role !== undefined) {
        sanitizedUserUpdates.role = updates.role;
        sanitizedDirUpdates.role = updates.role;
      }
      if (updates.companies !== undefined) {
        const cleanCompanies = Array.from(
          new Set(updates.companies.map((c) => String(c).trim()).filter(Boolean))
        ).slice(0, 50);
        sanitizedUserUpdates.companies = cleanCompanies;
        sanitizedDirUpdates.companies = cleanCompanies;
      }
      if (updates.viewCompanies !== undefined) {
        const cleanViewCompanies = Array.from(
          new Set(updates.viewCompanies.map((c) => String(c).trim()).filter(Boolean))
        ).slice(0, 50);
        sanitizedUserUpdates.viewCompanies = cleanViewCompanies;
        sanitizedDirUpdates.viewCompanies = cleanViewCompanies;
      }
      if (updates.allowedUtilities !== undefined) {
        const cleanAllowedUtilities = Array.from(
          new Set(updates.allowedUtilities.map((u) => String(u).trim()).filter(Boolean))
        ).slice(0, 50);
        sanitizedUserUpdates.allowedUtilities = cleanAllowedUtilities;
        sanitizedDirUpdates.allowedUtilities = cleanAllowedUtilities;
      }
      if (updates.name !== undefined) {
        const cleanName = updates.name.trim().slice(0, 100) || target.name;
        sanitizedUserUpdates.name = cleanName;
        sanitizedDirUpdates.name = cleanName;
      }
      if (updates.organization !== undefined) {
        const cleanOrg = updates.organization.trim().slice(0, 100);
        sanitizedUserUpdates.organization = cleanOrg;
        sanitizedDirUpdates.organization = cleanOrg;
      }
      if (updates.department !== undefined) {
        const cleanDept = updates.department.trim().slice(0, 80);
        sanitizedUserUpdates.department = cleanDept;
        sanitizedDirUpdates.department = cleanDept;
      }
      if (updates.designation !== undefined) {
        const cleanDesig = updates.designation.trim().slice(0, 80);
        sanitizedUserUpdates.designation = cleanDesig;
        sanitizedDirUpdates.designation = cleanDesig;
      }
      if (updates.phone !== undefined) {
        sanitizedUserUpdates.phone = updates.phone.trim().slice(0, 30);
      }
      if (updates.employeeId !== undefined) {
        const cleanEmpId = updates.employeeId.trim().slice(0, 40);
        sanitizedUserUpdates.employeeId = cleanEmpId;
        sanitizedDirUpdates.employeeId = cleanEmpId;
      }
      if (updates.photoUrl !== undefined) {
        const cleanPhoto = sanitizePhotoUrl(updates.photoUrl);
        sanitizedUserUpdates.photoUrl = cleanPhoto;
        sanitizedDirUpdates.photoUrl = cleanPhoto;
      }
      if (updates.dailyMailEnabled !== undefined) {
        sanitizedUserUpdates.dailyMailEnabled = Boolean(updates.dailyMailEnabled);
      }
      if (updates.dailyMailEmail !== undefined) {
        sanitizedUserUpdates.dailyMailEmail = updates.dailyMailEmail
          .trim()
          .slice(0, 150);
      }
      if (updates.dailyMailTime !== undefined) {
        const rawTime = updates.dailyMailTime.trim();
        sanitizedUserUpdates.dailyMailTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(
          rawTime
        )
          ? rawTime
          : '';
      }
      if (updates.lastDailyMailSentDate !== undefined) {
        const rawSentDate = updates.lastDailyMailSentDate.trim();
        sanitizedUserUpdates.lastDailyMailSentDate = /^\d{4}-\d{2}-\d{2}$/.test(
          rawSentDate
        )
          ? rawSentDate
          : '';
      }
      if (updates.emailVerificationBypassed !== undefined) {
        sanitizedUserUpdates.emailVerificationBypassed = Boolean(
          updates.emailVerificationBypassed
        );
      }

      if (Object.keys(sanitizedUserUpdates).length === 0) return;

      const userPath = `users/${target.uid}`;
      try {
        await updateDoc(doc(db, 'users', target.uid), sanitizedUserUpdates);

        const dirRef = doc(db, 'userDirectory', target.uid);
        const dirSnap = await getDoc(dirRef);
        if (dirSnap.exists()) {
          if (Object.keys(sanitizedDirUpdates).length > 0) {
            await updateDoc(dirRef, {
              ...sanitizedDirUpdates,
              updatedAt: serverTimestamp(),
            });
          }
        } else {
          await setDoc(dirRef, {
            name: String(sanitizedDirUpdates.name ?? target.name).slice(0, 100),
            organization: String(
              sanitizedDirUpdates.organization ?? target.organization ?? ''
            ).slice(0, 100),
            department: String(
              sanitizedDirUpdates.department ?? target.department ?? ''
            ).slice(0, 80),
            designation: String(
              sanitizedDirUpdates.designation ?? target.designation ?? ''
            ).slice(0, 80),
            employeeId: String(
              sanitizedDirUpdates.employeeId ?? target.employeeId ?? ''
            ).slice(0, 40),
            ...(sanitizedDirUpdates.photoUrl !== undefined
              ? { photoUrl: String(sanitizedDirUpdates.photoUrl) }
              : target.photoUrl
              ? { photoUrl: sanitizePhotoUrl(target.photoUrl) }
              : {}),
            status: (sanitizedDirUpdates.status ?? target.status) as UserProfile['status'],
            role: (sanitizedDirUpdates.role ?? target.role) as UserProfile['role'],
            companies: (sanitizedDirUpdates.companies ?? target.companies) as string[],
            viewCompanies: (sanitizedDirUpdates.viewCompanies ?? target.viewCompanies) as string[],
            allowedUtilities: (sanitizedDirUpdates.allowedUtilities ??
              target.allowedUtilities ??
              []) as string[],
            createdAt: target.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    []
  );

  const adminCreateUser = useCallback(
    async (input: AdminCreateUserInput): Promise<UserProfile> => {
      const current = auth.currentUser;
      if (!current || profile?.role !== 'admin') {
        throw new Error('Only administrators can create user accounts.');
      }

      const cleanName = input.name.trim().slice(0, 100);
      const cleanEmail = input.email.trim().toLowerCase().slice(0, 150);
      if (cleanName.length < 2) {
        throw new Error('Please enter the user’s full name.');
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      if (input.password.length < 6) {
        throw new Error('Password must be at least 6 characters long.');
      }

      const cleanCompanies =
        input.role === 'entry'
          ? Array.from(new Set(input.companies.map((c) => c.trim()).filter(Boolean))).slice(0, 50)
          : [];
      const cleanViewCompanies =
        input.role === 'admin'
          ? []
          : Array.from(
              new Set([...input.viewCompanies, ...cleanCompanies].map((c) => c.trim()).filter(Boolean))
            ).slice(0, 50);
      const cleanAllowedUtilities = Array.isArray(input.allowedUtilities)
        ? Array.from(new Set(input.allowedUtilities.map((u) => u.trim()).filter(Boolean))).slice(
            0,
            50
          )
        : [];

      const { uid, email } = await createAuthUserWithoutSessionChange(
        cleanEmail,
        input.password,
        cleanName
      );

      const cleanOrg = (input.organization || '').trim().slice(0, 100);
      const cleanDept = (input.department || '').trim().slice(0, 80);
      const cleanDesig = (input.designation || '').trim().slice(0, 80);
      const cleanPhone = (input.phone || '').trim().slice(0, 30);
      const cleanEmpId = (input.employeeId || '').trim().slice(0, 40);

      const userPayload: Record<string, unknown> = {
        name: cleanName,
        email,
        status: 'approved',
        role: input.role,
        companies: cleanCompanies,
        viewCompanies: cleanViewCompanies,
        allowedUtilities: cleanAllowedUtilities,
        organization: cleanOrg,
        department: cleanDept,
        designation: cleanDesig,
        phone: cleanPhone,
        employeeId: cleanEmpId,
        emailVerificationBypassed: true,
        createdByAdmin: current.uid,
        createdAt: serverTimestamp(),
      };

      const userPath = `users/${uid}`;
      try {
        await setDoc(doc(db, 'users', uid), userPayload);
        await setDoc(doc(db, 'userDirectory', uid), {
          name: cleanName,
          organization: cleanOrg,
          department: cleanDept,
          designation: cleanDesig,
          employeeId: cleanEmpId,
          status: 'approved',
          role: input.role,
          companies: cleanCompanies,
          viewCompanies: cleanViewCompanies,
          allowedUtilities: cleanAllowedUtilities,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((dirErr) => {
          console.warn('Non-fatal userDirectory create error:', dirErr);
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, userPath);
      }

      return mapUserProfileDoc(uid, userPayload, cleanName, email);
    },
    [profile?.role]
  );

  const saveMailConfig = useCallback(
    async (webhookUrl: string, senderLabel?: string) => {
      const cleanUrl = webhookUrl.trim().slice(0, 300);
      const cleanLabel = (senderLabel || '').trim().slice(0, 100);
      if (
        !/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(
          cleanUrl
        )
      ) {
        throw new Error(
          'Invalid Google Apps Script Web App URL. It must end with /exec.'
        );
      }

      const current = auth.currentUser;
      if (!current || profile?.role !== 'admin') {
        throw new Error('Only administrators can configure the email relay.');
      }

      const path = 'integrations/dailyMail';
      try {
        await setDoc(doc(db, 'integrations', 'dailyMail'), {
          webhookUrl: cleanUrl,
          senderLabel: cleanLabel,
          updatedBy: current.uid,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [profile?.role]
  );

  const removeMailConfig = useCallback(async () => {
    const current = auth.currentUser;
    if (!current || profile?.role !== 'admin') {
      throw new Error('Only administrators can remove the email relay.');
    }

    const path = 'integrations/dailyMail';
    try {
      await deleteDoc(doc(db, 'integrations', 'dailyMail'));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }, [profile?.role]);

  const saveSheetsConfig = useCallback(
    async (config: {
      spreadsheetId: string;
      spreadsheetUrl: string;
      spreadsheetTitle: string;
      sheetName: string;
      syncMode?: GoogleSheetsSyncMode;
      webhookUrl?: string;
      autoSyncEnabled?: boolean;
      lastSyncedCount?: number;
    }) => {
      const current = auth.currentUser;
      if (!current) throw new Error('Not signed in.');
      const path = 'integrations/googleSheets';
      const snap = computeRecordHashSnapshot(entries, generationEntries, utilities, companies);
      const autoSyncEnabled =
        config.autoSyncEnabled !== undefined ? Boolean(config.autoSyncEnabled) : true;
      const count = config.lastSyncedCount ?? 0;

      try {
        await setDoc(doc(db, 'integrations', 'googleSheets'), {
          spreadsheetId: config.spreadsheetId.slice(0, 128),
          spreadsheetUrl: config.spreadsheetUrl.slice(0, 300),
          spreadsheetTitle: config.spreadsheetTitle.slice(0, 150),
          sheetName: config.sheetName.slice(0, 100),
          syncMode: 'appsScript',
          webhookUrl: (config.webhookUrl || '').slice(0, 300),
          autoSyncEnabled,
          lastSyncedHash: snap.overallHash,
          lastSyncDirection: count > 0 ? 'push' : 'none',
          lastSyncSummary: count > 0 ? `Connected & pushed ${count} rows` : 'Connected',
          lastSyncedCount: count,
          lastSyncedAt: serverTimestamp(),
          updatedBy: current.uid,
          updatedAt: serverTimestamp(),
        });
        lastCompletedSyncHashRef.current = snap.overallHash;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [entries, generationEntries, utilities, companies]
  );

  const toggleAutoSync = useCallback(
    async (enabled: boolean) => {
      const current = auth.currentUser;
      if (!current || !profile || profile.role !== 'admin') {
        throw new Error('Only administrators can configure Google Sheets auto-push.');
      }
      if (!sheetsConfig) throw new Error('No Google Sheet connected.');

      try {
        await updateDoc(doc(db, 'integrations', 'googleSheets'), {
          autoSyncEnabled: enabled,
          updatedBy: current.uid,
          updatedAt: serverTimestamp(),
        });
        setAutoSyncState((prev) => ({
          ...prev,
          status: enabled ? 'idle' : 'disabled',
          lastResultText: enabled
            ? 'Auto-push to Google Sheets on form save enabled'
            : 'Auto-push on form save paused',
        }));
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, 'integrations/googleSheets');
      }
    },
    [profile, sheetsConfig]
  );

  const removeSheetsConfig = useCallback(async () => {
    const path = 'integrations/googleSheets';
    try {
      await deleteDoc(doc(db, 'integrations', 'googleSheets'));
      lastCompletedSyncHashRef.current = '';
      setAutoSyncState(DEFAULT_AUTO_SYNC_STATE);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }, []);

  const applyPulledChangesToFirestore = useCallback(
    async (params: {
      plan: ReconciliationPlan;
      currentUserUid: string;
      actorName: string;
      baseEntries: UtilityEntry[];
      baseGeneration: GenerationEntry[];
      baseCompanies: CompanyItem[];
    }): Promise<{
      created: number;
      updated: number;
      generationUpdated: number;
      createdCompanies: number;
      nextEntries: UtilityEntry[];
      nextGeneration: GenerationEntry[];
      nextCompanies: CompanyItem[];
    }> => {
      const {
        plan,
        currentUserUid,
        actorName,
        baseEntries,
        baseGeneration,
        baseCompanies,
      } = params;

      const nextCompanies = [...baseCompanies];
      let createdCompanies = 0;

      if (plan.newCompanies.length > 0) {
        const compBatch = writeBatch(db);
        const existingLower = new Set(baseCompanies.map((c) => c.name.trim().toLowerCase()));
        let maxCompanyOrder = baseCompanies.reduce(
          (max, c) => Math.max(max, typeof c.order === 'number' ? c.order : 0),
          baseCompanies.length
        );
        let addedAny = false;
        plan.newCompanies.forEach((companyName, idx) => {
          const cleanName = clampUtf8Bytes(companyName.trim(), 100);
          if (!cleanName || existingLower.has(cleanName.toLowerCase())) return;
          existingLower.add(cleanName.toLowerCase());
          maxCompanyOrder = Math.min(10000, maxCompanyOrder + 1);
          const compId = toSafeFirestoreId('comp', `${cleanName}_${Date.now()}_${idx}`);
          compBatch.set(doc(db, 'companies', compId), {
            name: cleanName,
            order: maxCompanyOrder,
            createdBy: currentUserUid,
            createdAt: serverTimestamp(),
          });
          nextCompanies.push({
            id: compId,
            name: cleanName,
            order: maxCompanyOrder,
            createdBy: currentUserUid,
            createdAt: null,
          });
          createdCompanies += 1;
          addedAny = true;
        });
        if (addedAny) {
          await compBatch.commit();
          await syncPublicCompanies(nextCompanies.map((c) => c.name));
        }
      }

      const nextEntryMap = new Map<string, UtilityEntry>();
      const entryByCompMap = new Map<string, string>();
      for (const e of baseEntries) {
        nextEntryMap.set(e.id, e);
        entryByCompMap.set(makeUtilityCompositeKey(e.date, e.company, e.utilityId), e.id);
      }

      const validIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
      const dedupedUtilOps = new Map<
        string,
        {
          mode: 'create' | 'update';
          targetId: string;
          existingEnteredBy?: string;
          item: (typeof plan.utilityOps)[number]['item'];
        }
      >();

      for (const op of plan.utilityOps) {
        const compKey = makeUtilityCompositeKey(
          op.item.date,
          op.item.company,
          op.item.utilityId
        );
        const existingId =
          (op.targetId && nextEntryMap.has(op.targetId) ? op.targetId : undefined) ||
          entryByCompMap.get(compKey);
        if (existingId) {
          const existingRec = nextEntryMap.get(existingId);
          dedupedUtilOps.set(existingId, {
            mode: 'update',
            targetId: existingId,
            existingEnteredBy: op.existingEnteredBy || existingRec?.enteredBy,
            item: op.item,
          });
        } else {
          // Check server for both raw-case (DailyEntryPage) and lowercase-key IDs to avoid creating duplicates
          const lowercaseId = toSafeFirestoreId('entry', compKey);
          const rawCaseId = toSafeFirestoreId(
            'entry',
            `${op.item.date}__${op.item.company.trim()}__${op.item.utilityId}`
          );
          const candidateIds = Array.from(
            new Set(
              [
                op.targetId && validIdRe.test(op.targetId) ? op.targetId : '',
                rawCaseId,
                lowercaseId,
              ].filter(Boolean)
            )
          );
          let resolvedExistingId: string | null = null;
          let resolvedExistingEnteredBy: string | undefined;
          let resolvedExistingRec: UtilityEntry | undefined;
          for (const candId of candidateIds) {
            try {
              const candSnap = await getDocFromServer(doc(db, 'utilityEntries', candId));
              if (candSnap.exists()) {
                resolvedExistingId = candSnap.id;
                const d = candSnap.data() as Record<string, unknown>;
                resolvedExistingEnteredBy =
                  typeof d.enteredBy === 'string' ? d.enteredBy : undefined;
                resolvedExistingRec = {
                  id: candSnap.id,
                  date: String(d.date || op.item.date),
                  company: String(d.company || op.item.company),
                  utilityId: String(d.utilityId || op.item.utilityId),
                  utilityName: String(d.utilityName || op.item.utilityName),
                  unit: String(d.unit || op.item.unit),
                  consumption: Number(d.consumption ?? 0),
                  cost: Number(d.cost ?? 0),
                  unitCost: typeof d.unitCost === 'number' ? d.unitCost : undefined,
                  operatingHours:
                    typeof d.operatingHours === 'number' ? d.operatingHours : 0,
                  note: String(d.note || ''),
                  enteredBy: resolvedExistingEnteredBy || '',
                  enteredByName: String(d.enteredByName || ''),
                  createdAt: (d.createdAt as UtilityEntry['createdAt']) ?? null,
                  updatedAt: (d.updatedAt as UtilityEntry['updatedAt']) ?? null,
                };
                nextEntryMap.set(candSnap.id, resolvedExistingRec);
                break;
              }
            } catch {
              // ignore transient server check
            }
          }

          if (resolvedExistingId) {
            dedupedUtilOps.set(resolvedExistingId, {
              mode: 'update',
              targetId: resolvedExistingId,
              existingEnteredBy: op.existingEnteredBy || resolvedExistingEnteredBy,
              item: op.item,
            });
          } else {
            const newId =
              op.targetId && validIdRe.test(op.targetId) && !nextEntryMap.has(op.targetId)
                ? op.targetId
                : rawCaseId;
            dedupedUtilOps.set(newId, {
              mode: 'create',
              targetId: newId,
              item: op.item,
            });
          }
        }
      }

      let created = 0;
      let updated = 0;
      const utilOpsList = Array.from(dedupedUtilOps.values());

      // Verify server createdAt for update ops whose local record has falsy createdAt
      const utilMissingCreatedAtIds = new Set<string>();
      const utilOpsMissingLocalCreatedAt = utilOpsList.filter(
        (op) => op.mode === 'update' && !nextEntryMap.get(op.targetId)?.createdAt
      );
      if (utilOpsMissingLocalCreatedAt.length > 0) {
        await Promise.all(
          utilOpsMissingLocalCreatedAt.map(async (op) => {
            const ref = doc(db, 'utilityEntries', op.targetId);
            try {
              const sSnap = await getDocFromServer(ref);
              if (!sSnap.exists() || !sSnap.data()?.createdAt) {
                utilMissingCreatedAtIds.add(op.targetId);
              }
            } catch {
              try {
                const cSnap = await getDoc(ref);
                if (!cSnap.exists() || !cSnap.data()?.createdAt) {
                  utilMissingCreatedAtIds.add(op.targetId);
                }
              } catch {
                // Skip backfilling createdAt when unreadable to avoid violating createdAt immutability rule
              }
            }
          })
        );
      }

      for (let i = 0; i < utilOpsList.length; i += 400) {
        const chunk = utilOpsList.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, 'utilityEntries', op.targetId);
          const safeEnteredByName =
            clampUtf8Bytes(
              (op.item.enteredByName || actorName || 'Sheet Restore').trim(),
              100
            ) || 'Sheet Restore';
          const safeCompany = clampUtf8Bytes(op.item.company.trim(), 100);
          const safeUtilName = clampUtf8Bytes(op.item.utilityName.trim(), 80) || 'Utility';
          const safeUtilUnit = clampUtf8Bytes(op.item.unit.trim(), 30) || 'unit';
          const safeConsumption = Math.min(1000000000, Math.max(0, op.item.consumption));
          const safeOperatingHours = Math.min(24, Math.max(0, op.item.operatingHours || 0));
          const safeCost = Math.min(100000000000, Math.max(0, op.item.cost));
          const safeUnitCost =
            typeof op.item.unitCost === 'number' && Number.isFinite(op.item.unitCost)
              ? Math.min(10000000, Math.max(0, op.item.unitCost))
              : safeConsumption > 0
              ? Math.min(10000000, Math.max(0, Number((safeCost / safeConsumption).toFixed(4))))
              : undefined;
          const safeNote = clampUtf8Bytes(op.item.note || '', 300);

          if (op.mode === 'update') {
            const existingRec = nextEntryMap.get(op.targetId);
            const enteredByUid = op.existingEnteredBy || currentUserUid;
            const resolvedUnitCost =
              safeUnitCost !== undefined ? safeUnitCost : existingRec?.unitCost;
            batch.update(ref, {
              company: safeCompany,
              utilityName: safeUtilName,
              unit: safeUtilUnit,
              consumption: safeConsumption,
              cost: safeCost,
              ...(resolvedUnitCost !== undefined ? { unitCost: resolvedUnitCost } : {}),
              operatingHours: safeOperatingHours,
              note: safeNote,
              enteredBy: enteredByUid,
              enteredByName: safeEnteredByName,
              ...(utilMissingCreatedAtIds.has(op.targetId)
                ? { createdAt: serverTimestamp() }
                : {}),
              updatedAt: serverTimestamp(),
            });
            nextEntryMap.set(op.targetId, {
              id: op.targetId,
              date: op.item.date,
              company: safeCompany,
              utilityId: op.item.utilityId,
              utilityName: safeUtilName,
              unit: safeUtilUnit,
              consumption: safeConsumption,
              cost: safeCost,
              ...(resolvedUnitCost !== undefined ? { unitCost: resolvedUnitCost } : {}),
              operatingHours: safeOperatingHours,
              note: safeNote,
              enteredBy: enteredByUid,
              enteredByName: safeEnteredByName,
              createdAt: existingRec?.createdAt ?? null,
              updatedAt: existingRec?.updatedAt ?? null,
            });
            updated += 1;
          } else {
            batch.set(ref, {
              date: op.item.date,
              company: safeCompany,
              utilityId: op.item.utilityId,
              utilityName: safeUtilName,
              unit: safeUtilUnit,
              consumption: safeConsumption,
              cost: safeCost,
              ...(safeUnitCost !== undefined ? { unitCost: safeUnitCost } : {}),
              operatingHours: safeOperatingHours,
              note: safeNote,
              enteredBy: currentUserUid,
              enteredByName: safeEnteredByName,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            nextEntryMap.set(op.targetId, {
              id: op.targetId,
              date: op.item.date,
              company: safeCompany,
              utilityId: op.item.utilityId,
              utilityName: safeUtilName,
              unit: safeUtilUnit,
              consumption: safeConsumption,
              cost: safeCost,
              ...(safeUnitCost !== undefined ? { unitCost: safeUnitCost } : {}),
              operatingHours: safeOperatingHours,
              note: safeNote,
              enteredBy: currentUserUid,
              enteredByName: safeEnteredByName,
              createdAt: null,
              updatedAt: null,
            });
            created += 1;
          }
        }
        await batch.commit();
      }

      // Apply generationEntries creates/updates from Factory - YYYY tabs
      const nextGenMap = new Map<string, GenerationEntry>();
      const genByCompMap = new Map<string, string>();
      for (const g of baseGeneration) {
        nextGenMap.set(g.id, g);
        genByCompMap.set(makeGenerationCompositeKey(g.date, g.company), g.id);
      }

      // Verify server createdAt for generation update ops whose local record has falsy createdAt
      const genMissingCreatedAtIds = new Set<string>();
      const genOpsMissingLocalCreatedAt = plan.generationOps.filter((op) => {
        if (!op.existingEntry || op.existingEntry.createdAt) return false;
        const gKey = makeGenerationCompositeKey(op.item.date, op.item.company);
        const existingId =
          (op.targetId && nextGenMap.has(op.targetId) ? op.targetId : undefined) ||
          genByCompMap.get(gKey);
        return Boolean(existingId);
      });
      if (genOpsMissingLocalCreatedAt.length > 0) {
        await Promise.all(
          genOpsMissingLocalCreatedAt.map(async (op) => {
            const gKey = makeGenerationCompositeKey(op.item.date, op.item.company);
            const targetId =
              (op.targetId && nextGenMap.has(op.targetId) ? op.targetId : undefined) ||
              genByCompMap.get(gKey);
            if (!targetId) return;
            const ref = doc(db, 'generationEntries', targetId);
            try {
              const sSnap = await getDocFromServer(ref);
              if (!sSnap.exists() || !sSnap.data()?.createdAt) {
                genMissingCreatedAtIds.add(targetId);
              }
            } catch {
              try {
                const cSnap = await getDoc(ref);
                if (!cSnap.exists() || !cSnap.data()?.createdAt) {
                  genMissingCreatedAtIds.add(targetId);
                }
              } catch {
                // Skip backfilling createdAt when unreadable
              }
            }
          })
        );
      }

      let generationUpdated = 0;
      for (let i = 0; i < plan.generationOps.length; i += 400) {
        const chunk = plan.generationOps.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const gKey = makeGenerationCompositeKey(op.item.date, op.item.company);
          let existingId =
            (op.targetId && nextGenMap.has(op.targetId) ? op.targetId : undefined) ||
            genByCompMap.get(gKey);
          let resolvedExistingGen = op.existingEntry;

          const rawCaseGenId = toSafeFirestoreId(
            'gen',
            `${op.item.date}__${op.item.company.trim()}`
          );
          const lowercaseGenId = toSafeFirestoreId('gen', gKey);

          if (!existingId) {
            for (const candGenId of Array.from(new Set([rawCaseGenId, lowercaseGenId]))) {
              try {
                const candSnap = await getDocFromServer(
                  doc(db, 'generationEntries', candGenId)
                );
                if (candSnap.exists()) {
                  existingId = candSnap.id;
                  const gd = candSnap.data() as Record<string, unknown>;
                  resolvedExistingGen = {
                    id: candSnap.id,
                    date: String(gd.date || op.item.date),
                    company: String(gd.company || op.item.company),
                    boilerCount: Number(gd.boilerCount ?? 0),
                    steamKg: Number(gd.steamKg ?? 0),
                    boilerFuelQty: Number(gd.boilerFuelQty ?? 0),
                    boilerFuelUnit: String(gd.boilerFuelUnit || 'm³'),
                    boilerFuelCost: Number(gd.boilerFuelCost ?? 0),
                    boilerOperatingHours:
                      typeof gd.boilerOperatingHours === 'number'
                        ? gd.boilerOperatingHours
                        : undefined,
                    generatorCount: Number(gd.generatorCount ?? 0),
                    generatorKwh: Number(gd.generatorKwh ?? 0),
                    generatorFuelQty: Number(gd.generatorFuelQty ?? 0),
                    generatorFuelUnit: String(gd.generatorFuelUnit || 'm³'),
                    generatorFuelCost: Number(gd.generatorFuelCost ?? 0),
                    generatorOperatingHours:
                      typeof gd.generatorOperatingHours === 'number'
                        ? gd.generatorOperatingHours
                        : undefined,
                    solarSystemCount: Number(gd.solarSystemCount ?? 0),
                    solarKwh: Number(gd.solarKwh ?? 0),
                    solarSavings: Number(gd.solarSavings ?? 0),
                    solarOperatingHours:
                      typeof gd.solarOperatingHours === 'number'
                        ? gd.solarOperatingHours
                        : undefined,
                    gridProviderBreakdown:
                      typeof gd.gridProviderBreakdown === 'string'
                        ? gd.gridProviderBreakdown
                        : undefined,
                    unitReadings:
                      typeof gd.unitReadings === 'string' ? gd.unitReadings : undefined,
                    note: String(gd.note || ''),
                    enteredBy: String(gd.enteredBy || ''),
                    enteredByName: String(gd.enteredByName || ''),
                    createdAt: (gd.createdAt as GenerationEntry['createdAt']) ?? null,
                    updatedAt: (gd.updatedAt as GenerationEntry['updatedAt']) ?? null,
                  };
                  break;
                }
              } catch {
                // ignore transient server check
              }
            }
          }

          const targetId = existingId || rawCaseGenId;
          const ref = doc(db, 'generationEntries', targetId);
          const safeEnteredByName =
            clampUtf8Bytes(
              (op.item.enteredByName || actorName || 'Sheet Restore').trim(),
              100
            ) || 'Sheet Restore';
          const safeGenCompany = clampUtf8Bytes(op.item.company.trim(), 100);

          const clampNum = (v: number, max: number) =>
            Math.min(max, Math.max(0, Number(v) || 0));

          if (existingId && resolvedExistingGen) {
            const prev = resolvedExistingGen;
            const nextBoilerHours = op.item.hasBoilerData
              ? clampNum(op.item.boilerOperatingHours, 1000)
              : prev.boilerOperatingHours ?? 0;
            const nextSteamKg = op.item.hasBoilerData
              ? clampNum(op.item.steamKg, 1000000000)
              : prev.steamKg;
            const nextBoilerFuelQty = op.item.hasBoilerData
              ? clampNum(op.item.boilerFuelQty, 1000000000)
              : prev.boilerFuelQty;
            const nextBoilerFuelCost = op.item.hasBoilerData
              ? clampNum(op.item.boilerFuelCost, 100000000000)
              : prev.boilerFuelCost;
            const nextBoilerCount =
              op.item.hasBoilerData && prev.boilerCount === 0 && nextSteamKg + nextBoilerFuelQty + nextBoilerFuelCost > 0
                ? 1
                : prev.boilerCount;

            const nextGenHours = op.item.hasGeneratorData
              ? clampNum(op.item.generatorOperatingHours, 1000)
              : prev.generatorOperatingHours ?? 0;
            const nextGenKwh = op.item.hasGeneratorData
              ? clampNum(op.item.generatorKwh, 1000000000)
              : prev.generatorKwh;
            const nextGenFuelQty = op.item.hasGeneratorData
              ? clampNum(op.item.generatorFuelQty, 1000000000)
              : prev.generatorFuelQty;
            const nextGenFuelCost = op.item.hasGeneratorData
              ? clampNum(op.item.generatorFuelCost, 100000000000)
              : prev.generatorFuelCost;
            const nextGenCount =
              op.item.hasGeneratorData && prev.generatorCount === 0 && nextGenKwh + nextGenFuelQty + nextGenFuelCost > 0
                ? 1
                : prev.generatorCount;

            const nextSolarHours = op.item.hasSolarData
              ? clampNum(op.item.solarOperatingHours, 1000)
              : prev.solarOperatingHours ?? 0;
            const nextSolarKwh = op.item.hasSolarData
              ? clampNum(op.item.solarKwh, 1000000000)
              : prev.solarKwh;
            const nextSolarSavings = op.item.hasSolarData
              ? clampNum(op.item.solarSavings, 100000000000)
              : prev.solarSavings;
            const nextSolarCount =
              op.item.hasSolarData && prev.solarSystemCount === 0 && nextSolarKwh + nextSolarSavings > 0
                ? 1
                : prev.solarSystemCount;

            const enteredByUid = op.existingEnteredBy || prev.enteredBy || currentUserUid;
            const nextEnteredByName =
              clampUtf8Bytes((prev.enteredByName || safeEnteredByName).trim(), 100) ||
              safeEnteredByName;
            const nextGridBreakdown =
              op.item.hasGridData && op.item.gridProviderBreakdown
                ? clampUtf8Bytes(op.item.gridProviderBreakdown, 2500)
                : prev.gridProviderBreakdown !== undefined
                ? clampUtf8Bytes(prev.gridProviderBreakdown, 2500)
                : undefined;

            batch.update(ref, {
              company: safeGenCompany,
              boilerCount: nextBoilerCount,
              steamKg: nextSteamKg,
              boilerFuelQty: nextBoilerFuelQty,
              boilerFuelUnit: clampUtf8Bytes(prev.boilerFuelUnit || 'm³', 30) || 'm³',
              boilerFuelCost: nextBoilerFuelCost,
              boilerOperatingHours: nextBoilerHours,
              generatorCount: nextGenCount,
              generatorKwh: nextGenKwh,
              generatorFuelQty: nextGenFuelQty,
              generatorFuelUnit: clampUtf8Bytes(prev.generatorFuelUnit || 'm³', 30) || 'm³',
              generatorFuelCost: nextGenFuelCost,
              generatorOperatingHours: nextGenHours,
              solarSystemCount: nextSolarCount,
              solarKwh: nextSolarKwh,
              solarSavings: nextSolarSavings,
              solarOperatingHours: nextSolarHours,
              ...(nextGridBreakdown !== undefined
                ? { gridProviderBreakdown: nextGridBreakdown }
                : {}),
              enteredBy: enteredByUid,
              enteredByName: nextEnteredByName,
              ...(genMissingCreatedAtIds.has(targetId)
                ? { createdAt: serverTimestamp() }
                : {}),
              updatedAt: serverTimestamp(),
            });

            nextGenMap.set(targetId, {
              ...prev,
              company: safeGenCompany,
              boilerCount: nextBoilerCount,
              steamKg: nextSteamKg,
              boilerFuelQty: nextBoilerFuelQty,
              boilerFuelCost: nextBoilerFuelCost,
              boilerOperatingHours: nextBoilerHours,
              generatorCount: nextGenCount,
              generatorKwh: nextGenKwh,
              generatorFuelQty: nextGenFuelQty,
              generatorFuelCost: nextGenFuelCost,
              generatorOperatingHours: nextGenHours,
              solarSystemCount: nextSolarCount,
              solarKwh: nextSolarKwh,
              solarSavings: nextSolarSavings,
              solarOperatingHours: nextSolarHours,
              ...(nextGridBreakdown !== undefined
                ? { gridProviderBreakdown: nextGridBreakdown }
                : {}),
              enteredBy: enteredByUid,
              enteredByName: nextEnteredByName,
            });
            generationUpdated += 1;
          } else {
            const boilerCount =
              op.item.steamKg + op.item.boilerFuelQty + op.item.boilerFuelCost + op.item.boilerOperatingHours > 0
                ? 1
                : 0;
            const generatorCount =
              op.item.generatorKwh + op.item.generatorFuelQty + op.item.generatorFuelCost + op.item.generatorOperatingHours > 0
                ? 1
                : 0;
            const solarSystemCount =
              op.item.solarKwh + op.item.solarSavings + op.item.solarOperatingHours > 0
                ? 1
                : 0;
            const nextGridBreakdown =
              op.item.hasGridData && op.item.gridProviderBreakdown
                ? clampUtf8Bytes(op.item.gridProviderBreakdown, 2500)
                : undefined;

            const newGen: Omit<GenerationEntry, 'id' | 'createdAt' | 'updatedAt'> = {
              date: op.item.date,
              company: safeGenCompany,
              boilerCount,
              steamKg: clampNum(op.item.steamKg, 1000000000),
              boilerFuelQty: clampNum(op.item.boilerFuelQty, 1000000000),
              boilerFuelUnit: 'm³',
              boilerFuelCost: clampNum(op.item.boilerFuelCost, 100000000000),
              boilerOperatingHours: clampNum(op.item.boilerOperatingHours, 1000),
              generatorCount,
              generatorKwh: clampNum(op.item.generatorKwh, 1000000000),
              generatorFuelQty: clampNum(op.item.generatorFuelQty, 1000000000),
              generatorFuelUnit: 'm³',
              generatorFuelCost: clampNum(op.item.generatorFuelCost, 100000000000),
              generatorOperatingHours: clampNum(op.item.generatorOperatingHours, 1000),
              solarSystemCount,
              solarKwh: clampNum(op.item.solarKwh, 1000000000),
              solarSavings: clampNum(op.item.solarSavings, 100000000000),
              solarOperatingHours: clampNum(op.item.solarOperatingHours, 1000),
              ...(nextGridBreakdown !== undefined
                ? { gridProviderBreakdown: nextGridBreakdown }
                : {}),
              note: clampUtf8Bytes(op.item.note || '', 300),
              enteredBy: currentUserUid,
              enteredByName: safeEnteredByName,
            };

            batch.set(ref, {
              ...newGen,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            nextGenMap.set(targetId, {
              id: targetId,
              ...newGen,
              createdAt: null,
              updatedAt: null,
            });
            generationUpdated += 1;
          }
        }
        await batch.commit();
      }

      const nextEntries = Array.from(nextEntryMap.values()).sort((a, b) =>
        b.date.localeCompare(a.date)
      );
      const nextGeneration = Array.from(nextGenMap.values()).sort((a, b) =>
        b.date.localeCompare(a.date)
      );

      return {
        created,
        updated,
        generationUpdated,
        createdCompanies,
        nextEntries,
        nextGeneration,
        nextCompanies,
      };
    },
    [syncPublicCompanies]
  );

  // One-way Push to Google Sheets (used when forms are filled/saved/deleted or manually pushed)
  const syncEntriesToConnectedSheet = useCallback(
    async (
      entriesOverride?: UtilityEntry[],
      ensureTabKeys?: Array<{ company: string; monthKey: string }>,
      pruneStaleTabs?: boolean,
      utilitiesOverride?: UtilityItem[],
      generationEntriesOverride?: GenerationEntry[],
      options?: {
        companiesOverride?: CompanyItem[];
        silent?: boolean;
      }
    ): Promise<number> => {
      const current = auth.currentUser;
      if (!current) throw new Error('Not signed in.');
      if (
        !profile ||
        profile.status !== 'approved' ||
        (profile.role !== 'admin' && profile.role !== 'entry')
      ) {
        throw new Error(
          'Only administrators or approved operation users can push records to Google Sheets.'
        );
      }
      if (!sheetsConfig) throw new Error('No Google Sheet connected.');

      const isAdminActor = profile.role === 'admin';
      const webhookUrl = (sheetsConfig.webhookUrl || '').trim();
      const assignedCompanies = Array.from(
        new Set((profile.companies || []).map((c) => c.trim()).filter(Boolean))
      );

      if (!webhookUrl) {
        if (options?.silent) return 0;
        throw new Error(
          'Apps Script Web App URL is not configured yet. Set it up in Admin → Google Sheets.'
        );
      }

      if (!isAdminActor && assignedCompanies.length === 0) {
        if (options?.silent) return 0;
        throw new Error('No factories are assigned to your account for Google Sheets push.');
      }

      if (options?.silent && Date.now() < syncBackoffUntilRef.current) {
        return 0;
      }

      if (!options?.silent) {
        syncBackoffUntilRef.current = 0;
        syncConsecutiveErrorsRef.current = 0;
      }

      const hasOverrides = Boolean(
        entriesOverride ||
          generationEntriesOverride ||
          utilitiesOverride ||
          options?.companiesOverride
      );

      if (pushInFlightRef.current) {
        if (!hasOverrides) {
          return pushInFlightRef.current;
        }
        await pushInFlightRef.current.catch(() => 0);
      }

      const executePush = async (): Promise<number> => {
        // When an operator with restricted allowedUtilities triggers a push via DailyEntryPage,
        // entriesOverride only contains their allowed utilities. Merge with unscoped entries
        // for other utilities so non-assigned utilities in that factory tab & Master_Backup are NEVER wiped.
        let rawEntries = entriesOverride ?? entries;
        if (entriesOverride && !isAdminActor && (profile.allowedUtilities || []).length > 0) {
          const allowedUtilSet = new Set(profile.allowedUtilities);
          const mergedById = new Map<string, UtilityEntry>();
          for (const existingItem of entries) {
            if (!allowedUtilSet.has(existingItem.utilityId)) {
              mergedById.set(existingItem.id, existingItem);
            }
          }
          for (const overrideItem of entriesOverride) {
            mergedById.set(overrideItem.id, overrideItem);
          }
          rawEntries = Array.from(mergedById.values());
        }
        const rawGen = generationEntriesOverride ?? generationEntries;
        const workingUtilities = utilitiesOverride ?? utilities;
        const rawCompanies = options?.companiesOverride ?? companies;

        const scoped = !isAdminActor
          ? scopeRecordsByCompanies(rawEntries, rawGen, rawCompanies, assignedCompanies)
          : null;
        const workingEntries = scoped ? scoped.entries : rawEntries;
        const workingGen = scoped ? scoped.generationEntries : rawGen;
        const workingCompanies = scoped ? scoped.companies : rawCompanies;
        const scopedCompaniesList = scoped
          ? scoped.scopedCompanies.length > 0
            ? scoped.scopedCompanies
            : assignedCompanies
          : undefined;
        const scopedLowerSet = scopedCompaniesList
          ? new Set(scopedCompaniesList.map((c) => c.trim().toLowerCase()))
          : null;
        const effectiveEnsureTabKeys =
          scopedLowerSet && ensureTabKeys
            ? ensureTabKeys.filter((k) =>
                scopedLowerSet.has(k.company.trim().toLowerCase())
              )
            : ensureTabKeys;

        setAutoSyncState((prev) => ({
          ...prev,
          status: 'syncing',
        }));

        try {
          const pushedRows = await syncViaAppsScriptWebhook(
            webhookUrl,
            sheetsConfig.sheetName,
            workingEntries,
            workingUtilities,
            {
              generationEntries: workingGen,
              companies: workingCompanies,
              ensureTabKeys: effectiveEnsureTabKeys,
              pruneStaleTabs: isAdminActor ? pruneStaleTabs ?? true : false,
              spreadsheetId: sheetsConfig.spreadsheetId,
              ...(scopedCompaniesList ? { scopedCompanies: scopedCompaniesList } : {}),
            }
          );

          const finalSnap = computeRecordHashSnapshot(
            workingEntries,
            workingGen,
            workingUtilities,
            workingCompanies
          );
          const summary = `${pushedRows} rows pushed to Google Sheets`;
          lastCompletedSyncHashRef.current = finalSnap.overallHash;

          if (isAdminActor) {
            await updateDoc(doc(db, 'integrations', 'googleSheets'), {
              lastSyncedHash: finalSnap.overallHash,
              lastSyncDirection: 'push',
              lastSyncSummary: summary,
              lastSyncedCount: workingEntries.length + workingGen.length,
              lastSyncedAt: serverTimestamp(),
              updatedBy: current.uid,
              updatedAt: serverTimestamp(),
            });
          }

          syncBackoffUntilRef.current = 0;
          syncConsecutiveErrorsRef.current = 0;

          setAutoSyncState((prev) => ({
            ...prev,
            status: sheetsConfig.autoSyncEnabled === false ? 'disabled' : 'synced',
            lastResultText: summary,
            lastSyncedAt: new Date(),
            lastDirection: 'push',
            lastPushedRows: pushedRows,
          }));

          return pushedRows;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Google Sheets push error';
          const lowerMsg = msg.toLowerCase();
          const isRateLimit =
            lowerMsg.includes('rate') ||
            lowerMsg.includes('quota') ||
            lowerMsg.includes('429') ||
            lowerMsg.includes('too many times');
          const errCount = (syncConsecutiveErrorsRef.current += 1);
          const baseWaitMs = isRateLimit ? 120_000 : 60_000;
          const backoffMs = Math.min(300_000, baseWaitMs * Math.pow(2, Math.min(2, errCount - 1)));
          syncBackoffUntilRef.current = Date.now() + backoffMs;

          setAutoSyncState((prev) => ({
            ...prev,
            status: 'error',
            lastResultText: msg.slice(0, 240),
          }));
          throw err;
        }
      };

      const promise = executePush().finally(() => {
        if (pushInFlightRef.current === promise) {
          pushInFlightRef.current = null;
        }
      });
      pushInFlightRef.current = promise;
      return promise;
    },
    [profile, sheetsConfig, entries, generationEntries, utilities, companies]
  );

  // Explicit Admin-Only Recall / Restore from Google Sheets into Firestore
  const importEntriesFromConnectedSheet = useCallback(async (): Promise<SheetRestoreResult> => {
    const current = auth.currentUser;
    if (!current) throw new Error('Not signed in.');
    if (!profile || profile.status !== 'approved' || profile.role !== 'admin') {
      throw new Error('Only administrators can restore data from Google Sheets.');
    }
    if (!sheetsConfig) throw new Error('No Google Sheet connected.');

    const webhookUrl = (sheetsConfig.webhookUrl || '').trim();
    if (!webhookUrl) {
      throw new Error(
        'Apps Script Web App URL is not configured yet. Set it up in Admin → Google Sheets.'
      );
    }

    if (pushInFlightRef.current) {
      await pushInFlightRef.current.catch(() => 0);
    }

    setAutoSyncState((prev) => ({
      ...prev,
      status: 'syncing',
    }));

    try {
      const actorName =
        clampUtf8Bytes(
          (profile.name || current.displayName || current.email || 'Admin').trim(),
          100
        ) || 'Admin';

      const workbook = await fetchWorkbookTabsFromAppsScript(
        webhookUrl,
        sheetsConfig.sheetName,
        sheetsConfig.spreadsheetId
      );

      const plan = buildRestorePlanFromWorkbook({
        workbook,
        entries,
        generationEntries,
        companies,
        utilities,
      });

      let created = 0;
      let updated = 0;
      let generationUpdated = 0;
      let createdCompanies = 0;
      let nextEntries = entries;
      let nextGen = generationEntries;
      let nextCompanies = companies;

      if (
        plan.utilityOps.length > 0 ||
        plan.generationOps.length > 0 ||
        plan.newCompanies.length > 0
      ) {
        const applied = await applyPulledChangesToFirestore({
          plan,
          currentUserUid: current.uid,
          actorName,
          baseEntries: entries,
          baseGeneration: generationEntries,
          baseCompanies: companies,
        });
        created = applied.created;
        updated = applied.updated;
        generationUpdated = applied.generationUpdated;
        createdCompanies = applied.createdCompanies;
        nextEntries = applied.nextEntries;
        nextGen = applied.nextGeneration;
        nextCompanies = applied.nextCompanies;
      }

      const finalSnap = computeRecordHashSnapshot(
        nextEntries,
        nextGen,
        utilities,
        nextCompanies
      );
      lastCompletedSyncHashRef.current = finalSnap.overallHash;

      const parts: string[] = [];
      if (created > 0) parts.push(`${created} added from Sheet`);
      if (updated > 0) parts.push(`${updated} updated from Sheet`);
      if (generationUpdated > 0) parts.push(`${generationUpdated} plant logs restored`);
      if (createdCompanies > 0) parts.push(`${createdCompanies} factories restored`);
      const summary =
        parts.length > 0
          ? `Restored: ${parts.join(' · ')}`.slice(0, 240)
          : 'Sheet checked — app already matches Google Sheets';

      await updateDoc(doc(db, 'integrations', 'googleSheets'), {
        lastSyncedHash: finalSnap.overallHash,
        lastSyncDirection: 'pull',
        lastSyncSummary: summary,
        lastSyncedCount: nextEntries.length + nextGen.length,
        lastSyncedAt: serverTimestamp(),
        updatedBy: current.uid,
        updatedAt: serverTimestamp(),
      });

      const restoredTotal = created + updated + generationUpdated + createdCompanies;
      setAutoSyncState((prev) => ({
        ...prev,
        status: sheetsConfig.autoSyncEnabled === false ? 'disabled' : 'synced',
        lastResultText: summary,
        lastSyncedAt: new Date(),
        lastDirection: 'pull',
        lastRestoredRows: restoredTotal,
      }));

      return {
        created,
        updated,
        generationUpdated,
        createdCompanies,
        skipped: plan.skipped,
        summary,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sheets restore error';
      setAutoSyncState((prev) => ({
        ...prev,
        status: 'error',
        lastResultText: msg.slice(0, 240),
      }));
      throw err;
    }
  }, [
    profile,
    sheetsConfig,
    entries,
    generationEntries,
    companies,
    utilities,
    applyPulledChangesToFirestore,
  ]);

  const autoPushRef = useRef(syncEntriesToConnectedSheet);
  useEffect(() => {
    autoPushRef.current = syncEntriesToConnectedSheet;
  }, [syncEntriesToConnectedSheet]);

  const scopedEntryCompaniesKey =
    profile?.role === 'entry'
      ? (profile.companies || []).map((c) => c.trim()).filter(Boolean).slice().sort().join('|')
      : '';

  // Debounced One-Way Push Watcher: automatically pushes to Google Sheets after app records change
  useEffect(() => {
    if (!authReady || !user || !emailVerified || dataLoading) return;
    const isAdminUser = profile?.role === 'admin';
    const isEligibleEntry =
      profile?.role === 'entry' &&
      Boolean(sheetsConfig?.webhookUrl?.trim()) &&
      scopedEntryCompaniesKey.length > 0;
    if (!profile || profile.status !== 'approved' || (!isAdminUser && !isEligibleEntry)) {
      return;
    }
    if (!sheetsConfig || !sheetsConfig.webhookUrl?.trim()) {
      setAutoSyncState(DEFAULT_AUTO_SYNC_STATE);
      return;
    }
    if (sheetsConfig.autoSyncEnabled === false) {
      setAutoSyncState((prev) => ({
        ...prev,
        status: 'disabled',
        lastResultText: 'Auto-push on form save paused',
      }));
      return;
    }

    const assignedList = isAdminUser ? null : scopedEntryCompaniesKey.split('|').filter(Boolean);
    const scopedForHash = assignedList
      ? scopeRecordsByCompanies(entries, generationEntries, companies, assignedList)
      : null;
    const snap = computeRecordHashSnapshot(
      scopedForHash ? scopedForHash.entries : entries,
      scopedForHash ? scopedForHash.generationEntries : generationEntries,
      utilities,
      scopedForHash ? scopedForHash.companies : companies
    );
    const knownSyncedHash = isAdminUser
      ? lastCompletedSyncHashRef.current || sheetsConfig.lastSyncedHash || ''
      : lastCompletedSyncHashRef.current || '';

    // Never push automatically on initial load before a local mutation or when already matching last known hash
    if (!knownSyncedHash && !isAdminUser) {
      lastCompletedSyncHashRef.current = snap.overallHash;
      return;
    }
    if (knownSyncedHash && snap.overallHash === knownSyncedHash) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (lastCompletedSyncHashRef.current === snap.overallHash || pushInFlightRef.current) {
        return;
      }
      void autoPushRef
        .current(undefined, undefined, isAdminUser, undefined, undefined, { silent: true })
        .catch(() => {
          // Error state already stored in autoSyncState
        });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [
    authReady,
    user,
    emailVerified,
    dataLoading,
    profile?.status,
    profile?.role,
    scopedEntryCompaniesKey,
    sheetsConfig,
    entries,
    generationEntries,
    utilities,
    companies,
  ]);

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      await changeCurrentUserPassword(currentPassword, newPassword);
    },
    []
  );

  const logout = useCallback(async () => {
    const uidToClean = auth.currentUser?.uid || profile?.uid;
    if (uidToClean && typeof window !== 'undefined') {
      try {
        const draftPrefix = `uh_daily_draft_v1::${uidToClean}::`;
        for (let i = window.localStorage.length - 1; i >= 0; i--) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(draftPrefix)) {
            window.localStorage.removeItem(k);
          }
        }
      } catch {
        // ignore storage errors
      }
    }
    verificationBypassedUidRef.current = null;
    ensuringProfileUidRef.current = null;
    lastCompletedSyncHashRef.current = '';
    await signOut(auth);
    setEmailVerified(false);
    setProfile(null);
    setProfileError(null);
    setCompanies([]);
    setUtilities([]);
    setEntries([]);
    setGenerationEntries([]);
    setUserUnitRates([]);
    setCompanyRates([]);
    setAllUsers([]);
    setViewerDirectoryUsers([]);
    setSheetsConfig(null);
    setMailConfig(null);
  }, [profile?.uid]);

  const checkEmailVerified = useCallback(async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    await withTimeout(reload(current), 5000, 'Reload user');
    setEmailVerified(Boolean(current.emailVerified));
    if (current.emailVerified) {
      await withTimeout(current.getIdToken(true), 6000, 'Auth token refresh').catch(() =>
        current.getIdToken(false)
      );
      setProfileLoading(true);
      setProfileError(null);
      try {
        const ensured = await withTimeout(
          ensureUserProfile(current),
          15000,
          'Firestore profile lookup'
        );
        setProfile(ensured);
      } catch (err) {
        console.error('Error ensuring profile:', err);
        setProfileError(formatProfileErrorMessage(err));
      } finally {
        setProfileLoading(false);
      }
      setUser(current);
      setAuthTick((t) => t + 1);
      return true;
    }
    return false;
  }, [ensureUserProfile, formatProfileErrorMessage, withTimeout]);



  const resendVerification = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    await sendEmailVerification(current);
  }, []);

  const checkApprovalStatus = useCallback(async (): Promise<
    'pending' | 'approved' | 'rejected' | 'unknown'
  > => {
    const current = auth.currentUser;
    if (!current) return 'unknown';
    const userPath = `users/${current.uid}`;
    try {
      const snap = await withTimeout(
        getDocFromServer(doc(db, 'users', current.uid)).catch(() =>
          getDoc(doc(db, 'users', current.uid))
        ),
        15000,
        'Firestore status check'
      );
      if (!snap.exists()) {
        const ensured = await withTimeout(
          ensureUserProfile(current),
          15000,
          'Firestore profile lookup'
        );
        if (ensured) {
          setProfile(ensured);
          setProfileError(null);
          return ensured.status;
        }
        return 'unknown';
      }
      const updated = mapUserProfileDoc(
        current.uid,
        snap.data() as Record<string, unknown>,
        current.displayName || 'User',
        current.email || ''
      );
      const isBypassed = Boolean(
        updated.emailVerificationBypassed && updated.status === 'approved'
      );
      verificationBypassedUidRef.current = isBypassed ? current.uid : null;
      setEmailVerified(Boolean(current.emailVerified) || isBypassed);
      setProfile(updated);
      setProfileError(null);
      return updated.status;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, userPath);
    }
  }, [ensureUserProfile, withTimeout]);

  const retryProfileLoad = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    setProfileLoading(true);
    setProfileError(null);
    try {
      await withTimeout(current.getIdToken(true), 6000, 'Auth token refresh').catch(() =>
        current.getIdToken(false)
      );
      const ensured = await withTimeout(
        ensureUserProfile(current),
        15000,
        'Firestore profile lookup'
      );
      const isBypassed = Boolean(
        ensured?.emailVerificationBypassed && ensured?.status === 'approved'
      );
      verificationBypassedUidRef.current = isBypassed ? current.uid : null;
      setEmailVerified(Boolean(current.emailVerified) || isBypassed);
      setProfile(ensured);
    } catch (err) {
      console.error('Error retrying profile load:', err);
      setProfileError(formatProfileErrorMessage(err));
    } finally {
      setProfileLoading(false);
    }
  }, [ensureUserProfile, formatProfileErrorMessage, withTimeout]);

  const saveFactoryBudget = useCallback(
    async (input: FactoryBudgetInput) => {
      if (!profile || profile.role !== 'admin') {
        throw new Error('Only administrators can configure factory monthly budgets.');
      }
      const cleanMonth = input.month.trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanMonth)) {
        throw new Error('Invalid billing month format (expected YYYY-MM).');
      }
      const cleanCompanyId = input.companyId.trim();
      const cleanCompanyName = input.companyName.trim().slice(0, 100);
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanCompanyId) || !cleanCompanyName) {
        throw new Error('Invalid factory reference.');
      }
      const budgetId = toSafeFirestoreId('budget', `${cleanCompanyId}_${cleanMonth}`);
      const monthlySpendLimit = Math.max(
        0,
        Math.min(100_000_000_000, Number(input.monthlySpendLimit) || 0)
      );
      const alertThresholdPct = Math.max(
        50,
        Math.min(100, Number(input.alertThresholdPct) || 85)
      );
      const cleanNotes = (input.notes || '').trim().slice(0, 300);

      const current = auth.currentUser;
      if (!current) {
        throw new Error('Only administrators can configure factory monthly budgets.');
      }

      const budgetRef = doc(db, 'budgets', budgetId);
      const existingSnap = await getDoc(budgetRef);
      const actorName = (profile.name || current.displayName || 'Admin')
        .trim()
        .slice(0, 100);

      const optionalFields: Record<string, unknown> = {};
      if (
        input.monthlyCarbonCapKg !== undefined &&
        Number.isFinite(input.monthlyCarbonCapKg) &&
        input.monthlyCarbonCapKg >= 0
      ) {
        optionalFields.monthlyCarbonCapKg = Math.min(
          1_000_000_000,
          Number(input.monthlyCarbonCapKg)
        );
      }
      if (
        input.targetSolarSharePct !== undefined &&
        Number.isFinite(input.targetSolarSharePct) &&
        input.targetSolarSharePct >= 0
      ) {
        optionalFields.targetSolarSharePct = Math.max(
          0,
          Math.min(100, Number(input.targetSolarSharePct))
        );
      }
      if (cleanNotes) {
        optionalFields.notes = cleanNotes;
      }

      try {
        if (existingSnap.exists()) {
          const updatePayload: Record<string, unknown> = {
            monthlySpendLimit,
            alertThresholdPct,
            updatedBy: current.uid,
            updatedByName: actorName,
            updatedAt: serverTimestamp(),
            ...optionalFields,
          };
          if (optionalFields.notes === undefined && existingSnap.data()?.notes !== undefined) {
            updatePayload.notes = '';
          }
          await updateDoc(budgetRef, updatePayload);
        } else {
          await setDoc(budgetRef, {
            companyId: cleanCompanyId,
            companyName: cleanCompanyName,
            month: cleanMonth,
            monthlySpendLimit,
            alertThresholdPct,
            ...optionalFields,
            updatedBy: current.uid,
            updatedByName: actorName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `budgets/${budgetId}`);
      }
    },
    [profile]
  );

  const deleteFactoryBudget = useCallback(
    async (budgetId: string) => {
      if (!profile || profile.role !== 'admin') {
        throw new Error('Only administrators can remove budgets.');
      }
      const cleanId = budgetId.trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
      try {
        await deleteDoc(doc(db, 'budgets', cleanId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `budgets/${cleanId}`);
      }
    },
    [profile]
  );

  const moveCompanyOrder = useCallback(
    async (companyId: string, direction: 'up' | 'down') => {
      if (!profile || profile.role !== 'admin') {
        throw new Error('Only administrators can reorder factories.');
      }

      const sourceList = sortCompaniesList(companies);
      const idx = sourceList.findIndex((c) => c.id === companyId);
      if (idx < 0) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sourceList.length) return;

      const reordered = [...sourceList];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(swapIdx, 0, moved);

      const withOrder = reordered.map((c, index) => ({
        ...c,
        order: Math.min(10000, index + 1),
      }));

      try {
        const changed = withOrder.filter((item, index) => {
          const orig = sourceList[index];
          return item.id !== orig?.id || item.order !== sourceList.find((s) => s.id === item.id)?.order;
        });
        for (let i = 0; i < changed.length; i += 400) {
          const chunk = changed.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const item of chunk) {
            batch.update(doc(db, 'companies', item.id), {
              order: item.order,
            });
          }
          await batch.commit();
        }
        await syncPublicCompanies(withOrder.map((c) => c.name));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}`);
      }
    },
    [profile, companies, syncPublicCompanies]
  );

  const moveUtilityOrder = useCallback(
    async (utilityId: string, direction: 'up' | 'down') => {
      if (!profile || profile.role !== 'admin') {
        throw new Error('Only administrators can reorder utilities.');
      }

      const sourceList = [...utilities].sort(
        (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name)
      );
      const idx = sourceList.findIndex((u) => u.id === utilityId);
      if (idx < 0) return;
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sourceList.length) return;

      const reordered = [...sourceList];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(swapIdx, 0, moved);

      const withOrder = reordered.map((u, index) => ({
        ...u,
        order: Math.min(1000, index + 1),
      }));

      try {
        const changed = withOrder.filter((item) => {
          const orig = sourceList.find((s) => s.id === item.id);
          return !orig || orig.order !== item.order;
        });
        for (let i = 0; i < changed.length; i += 400) {
          const chunk = changed.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const item of chunk) {
            batch.update(doc(db, 'utilities', item.id), {
              order: item.order,
            });
          }
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `utilities/${utilityId}`);
      }
    },
    [profile, utilities]
  );

  const updateCompanyGridTariffOrder = useCallback(
    async (companyId: string, order: GridTariffOrder) => {
      if (!profile || profile.role !== 'admin') {
        return;
      }
      const target = companies.find((c) => c.id === companyId);
      if (!target) return;

      const parsed =
        parseCompanyDeviceConfigs(target.deviceConfigs) ||
        resolveCompanyDeviceConfigs(target);
      const nextJson = JSON.stringify({
        boilers: parsed.boilers,
        generators: parsed.generators,
        solars: parsed.solars,
        ...(parsed.waterPumps && parsed.waterPumps.length > 0
          ? { waterPumps: parsed.waterPumps }
          : {}),
        gridTariffOrder: order,
      });
      if (nextJson.length > 10000) return;

      try {
        await updateDoc(doc(db, 'companies', companyId), {
          deviceConfigs: nextJson,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `companies/${companyId}`);
      }
    },
    [profile, companies]
  );

  const scopedEntries = React.useMemo(() => {
    if (!profile || profile.role === 'admin') return entries;
    const allowed = profile.allowedUtilities || [];
    if (allowed.length === 0) return entries;
    const allowSet = new Set(allowed);
    return entries.filter((item) => allowSet.has(item.utilityId));
  }, [entries, profile]);

  const directoryUsers = React.useMemo<UserDirectoryEntry[]>(() => {
    if (profile?.role === 'admin') {
      return allUsers
        .map((u) => ({
          uid: u.uid,
          name: u.name,
          organization: u.organization || '',
          department: u.department || '',
          designation: u.designation || '',
          employeeId: u.employeeId || '',
          photoUrl: u.photoUrl || '',
          status: u.status,
          role: u.role,
          companies: u.companies,
          viewCompanies: u.viewCompanies,
          allowedUtilities: u.allowedUtilities || [],
          createdAt: u.createdAt,
          updatedAt: u.createdAt,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    return viewerDirectoryUsers;
  }, [profile?.role, allUsers, viewerDirectoryUsers]);

  const effectiveUnitRates = React.useMemo(
    () => mergeRateSchedules(companyRates, userUnitRates),
    [companyRates, userUnitRates]
  );

  return (
    <AppContext.Provider
      value={{
        user,
        emailVerified,
        authReady,
        profile,
        profileLoading,
        profileError,
        dataLoading,
        publicCompanies,
        companies,
        utilities,
        entries: scopedEntries,
        generationEntries,
        budgets,
        userUnitRates,
        companyRates,
        effectiveUnitRates,
        allUsers,
        directoryUsers,
        sheetsConfig,
        mailConfig,
        autoSyncState,
        signUpWithEmail,
        signInWithEmail,
        updateOwnProfile,
        completeOnboardingTour,
        adminUpdateUser,
        adminCreateUser,
        saveMailConfig,
        removeMailConfig,
        saveFactoryBudget,
        deleteFactoryBudget,
        syncPublicCompanies,
        moveCompanyOrder,
        moveUtilityOrder,
        updateCompanyGridTariffOrder,
        saveSheetsConfig,
        toggleAutoSync,
        removeSheetsConfig,
        syncEntriesToConnectedSheet,
        importEntriesFromConnectedSheet,
        resetPassword,
        changePassword,
        logout,
        checkEmailVerified,
        resendVerification,
        checkApprovalStatus,
        retryProfileLoad,
        seedDefaultsIfNeeded,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
