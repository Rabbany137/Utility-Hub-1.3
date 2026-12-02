import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Flame,
  Gauge,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sun,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { resolvedFirebaseConfig } from '../firebaseConfig';
import {
  isValidEmailAddress,
  syncMailSchedulesViaAppsScript,
} from '../services/dailyMail';
import {
  APPS_SCRIPT_TEMPLATE,
  type AppsScriptPingResult,
  extractSpreadsheetId,
  isValidAppsScriptUrl,
  pingAppsScriptWebhook,
  syncViaAppsScriptWebhook,
} from '../services/googleSheets';
import {
  type ActivePage,
  type CompanyItem,
  type UserProfile,
  type UserRole,
  type UserStatus,
} from '../types';
import { formatEquipmentSummary } from '../utils/equipment';
import {
  formatDateTime,
  formatNumber,
  getTodayISO,
  toSafeFirestoreId,
} from '../utils/formatters';
import { normalizeEffectiveDate } from '../utils/rates';
import { CompanyEquipmentEditor } from './CompanyEquipmentEditor';
import { OrganizationEquipmentSpecsPanel } from './OrganizationEquipmentSpecsPanel';

type AdminTab = 'users' | 'companies' | 'utilities' | 'sheets';

const STATUS_LABELS: Record<UserStatus, { text: string; className: string }> = {
  pending: { text: 'Pending', className: 'text-amber-700 dark:text-amber-300 font-semibold' },
  approved: { text: 'Approved', className: 'text-emerald-700 dark:text-emerald-300 font-semibold' },
  rejected: { text: 'Rejected', className: 'text-rose-700 dark:text-rose-300 font-semibold' },
};

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  entry: 'Operation',
  viewer: 'Viewer',
};

export function AdminPage({
  onNavigate,
}: {
  onNavigate?: (page: ActivePage) => void;
}) {
  const {
    user,
    profile,
    allUsers,
    companies,
    utilities,
    entries,
    generationEntries,
    sheetsConfig,
    mailConfig,
    autoSyncState,
    adminCreateUser,
    adminUpdateUser,
    syncPublicCompanies,
    moveCompanyOrder,
    moveUtilityOrder,
    saveSheetsConfig,
    toggleAutoSync,
    removeSheetsConfig,
    syncEntriesToConnectedSheet,
    importEntriesFromConnectedSheet,
    seedDefaultsIfNeeded,
  } = useApp();

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [expandedUserUids, setExpandedUserUids] = useState<Record<string, boolean>>({});
  const [expandedMailUids, setExpandedMailUids] = useState<Record<string, boolean>>({});
  const [mailDrafts, setMailDrafts] = useState<
    Record<string, { enabled: boolean; email: string; time: string }>
  >({});
  const [syncingMailSchedules, setSyncingMailSchedules] = useState(false);
  const [showCreateUserForm, setShowCreateUserForm] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);
  const [createUserDraft, setCreateUserDraft] = useState<{
    name: string;
    email: string;
    password: string;
    role: UserRole;
    organizationSelect: string;
    customOrganization: string;
    department: string;
    designation: string;
    phone: string;
    employeeId: string;
    companies: string[];
    viewCompanies: string[];
    allowedUtilities: string[];
  }>({
    name: '',
    email: '',
    password: '',
    role: 'entry',
    organizationSelect: '',
    customOrganization: '',
    department: '',
    designation: '',
    phone: '',
    employeeId: '',
    companies: [],
    viewCompanies: [],
    allowedUtilities: [],
  });
  const [editingProfileUid, setEditingProfileUid] = useState<string | null>(null);
  const [userProfileDraft, setUserProfileDraft] = useState<{
    name: string;
    organizationSelect: string;
    customOrganization: string;
    department: string;
    designation: string;
    phone: string;
    employeeId: string;
  }>({
    name: '',
    organizationSelect: '',
    customOrganization: '',
    department: '',
    designation: '',
    phone: '',
    employeeId: '',
  });
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Company management state
  const [newCompanyName, setNewCompanyName] = useState('');
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [editingCompanyName, setEditingCompanyName] = useState('');
  const [confirmDeleteCompanyId, setConfirmDeleteCompanyId] = useState<string | null>(null);
  const [confirmPurgeOrphan, setConfirmPurgeOrphan] = useState<string | null>(null);
  const [migrateTargets, setMigrateTargets] = useState<Record<string, string>>({});
  const [companyBusy, setCompanyBusy] = useState(false);

  // Plant equipment & grid power editor state (keyed by `${scopeKey}::${companyId}`)
  const [openEquipKey, setOpenEquipKey] = useState<string | null>(null);
  const [openSpecsCompanyId, setOpenSpecsCompanyId] = useState<string | null>(null);

  // Utility management state
  const [newUtilName, setNewUtilName] = useState('');
  const [newUtilUnit, setNewUtilUnit] = useState('');
  const [newUtilColor, setNewUtilColor] = useState('#0F766E');
  const [editingUtilId, setEditingUtilId] = useState<string | null>(null);
  const [editUtilName, setEditUtilName] = useState('');
  const [editUtilUnit, setEditUtilUnit] = useState('');
  const [editUtilColor, setEditUtilColor] = useState('#0F766E');
  const [confirmDeleteUtilId, setConfirmDeleteUtilId] = useState<string | null>(null);
  const [utilBusy, setUtilBusy] = useState(false);

  // Google Sheets state
  const [sheetsBusy, setSheetsBusy] = useState(false);
  const [importingSheets, setImportingSheets] = useState(false);
  const [confirmRestoreModalOpen, setConfirmRestoreModalOpen] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [appsScriptUrl, setAppsScriptUrl] = useState('');
  const [appsScriptSheetUrl, setAppsScriptSheetUrl] = useState('');
  const [appsScriptTitle, setAppsScriptTitle] = useState('Utility Hub — Google Sheet');
  const [appsScriptTab, setAppsScriptTab] = useState('Master_Backup');
  const [copiedScript, setCopiedScript] = useState(false);
  const [showAppsScriptUpgrade, setShowAppsScriptUpgrade] = useState(false);
  const [togglingAutoSync, setTogglingAutoSync] = useState(false);
  const [testingScript, setTestingScript] = useState(false);
  const [scriptPingResult, setScriptPingResult] = useState<AppsScriptPingResult | null>(null);
  const [editingSheetConnection, setEditingSheetConnection] = useState(false);
  const [editWebhookUrl, setEditWebhookUrl] = useState('');
  const [editSheetUrl, setEditSheetUrl] = useState('');
  const [editSheetTitle, setEditSheetTitle] = useState('');
  const [editSheetTab, setEditSheetTab] = useState('');

  const sortedUsers = useMemo(() => {
    const rank: Record<UserStatus, number> = {
      pending: 0,
      approved: 1,
      rejected: 2,
    };
    return [...allUsers].sort((a, b) => {
      const rDiff = rank[a.status] - rank[b.status];
      if (rDiff !== 0) return rDiff;
      const tA = a.createdAt?.toMillis() ?? 0;
      const tB = b.createdAt?.toMillis() ?? 0;
      return tB - tA;
    });
  }, [allUsers]);

  const pendingCount = useMemo(
    () => allUsers.filter((u) => u.status === 'pending').length,
    [allUsers]
  );

  const todayISO = getTodayISO();

  const activeMailWebhookUrl =
    mailConfig?.webhookUrl && isValidAppsScriptUrl(mailConfig.webhookUrl)
      ? mailConfig.webhookUrl
      : sheetsConfig?.webhookUrl && isValidAppsScriptUrl(sheetsConfig.webhookUrl)
      ? sheetsConfig.webhookUrl
      : '';

  const hasAppsScriptWebhook = Boolean(activeMailWebhookUrl);

  const enabledDailyMailUsers = useMemo(
    () =>
      allUsers.filter(
        (u) =>
          u.status === 'approved' &&
          u.dailyMailEnabled &&
          isValidEmailAddress(u.dailyMailEmail || u.email)
      ),
    [allUsers]
  );

  const sentTodayMailCount = useMemo(
    () =>
      enabledDailyMailUsers.filter((u) => u.lastDailyMailSentDate === todayISO).length,
    [enabledDailyMailUsers, todayISO]
  );

  const utilityEntryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      map.set(e.utilityId, (map.get(e.utilityId) || 0) + 1);
    }
    return map;
  }, [entries]);

  const orphanedCompanyStats = useMemo(() => {
    const activeNames = new Set(companies.map((c) => c.name));
    const entryCountMap = new Map<string, number>();

    for (const e of entries) {
      if (e.company && !activeNames.has(e.company)) {
        entryCountMap.set(e.company, (entryCountMap.get(e.company) || 0) + 1);
      }
    }
    for (const u of allUsers) {
      for (const name of [...u.companies, ...u.viewCompanies]) {
        if (name && !activeNames.has(name) && !entryCountMap.has(name)) {
          entryCountMap.set(name, 0);
        }
      }
    }

    return Array.from(entryCountMap.entries())
      .map(([name, entryCount]) => ({ name, entryCount }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [companies, entries, allUsers]);

  const updateUserRecord = async (
    target: UserProfile,
    updates: Partial<
      Pick<
        UserProfile,
        | 'status'
        | 'role'
        | 'emailVerificationBypassed'
        | 'companies'
        | 'viewCompanies'
        | 'allowedUtilities'
        | 'name'
        | 'organization'
        | 'department'
        | 'designation'
        | 'phone'
        | 'employeeId'
        | 'dailyMailEnabled'
        | 'dailyMailEmail'
        | 'dailyMailTime'
        | 'lastDailyMailSentDate'
      >
    >,
    successText: string
  ) => {
    if (
      target.uid === user?.uid &&
      (updates.status !== undefined || updates.role !== undefined)
    ) {
      setToast({
        type: 'error',
        text: 'You cannot demote or reject your own account.',
      });
      return;
    }

    setBusyUid(target.uid);
    setToast(null);
    try {
      await adminUpdateUser(target, updates);
      setToast({ type: 'success', text: successText });
    } catch (error) {
      setToast({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to update user.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleOpenUserProfileEditor = (target: UserProfile) => {
    if (editingProfileUid === target.uid) {
      setEditingProfileUid(null);
      return;
    }
    const org = (target.organization || '').trim();
    const companyNames = companies.map((c) => c.name);
    setEditingProfileUid(target.uid);
    setUserProfileDraft({
      name: target.name || '',
      organizationSelect:
        !org || companyNames.includes(org) ? org : '__other__',
      customOrganization:
        !org || companyNames.includes(org) ? '' : org,
      department: target.department || '',
      designation: target.designation || '',
      phone: target.phone || '',
      employeeId: target.employeeId || '',
    });
  };

  const handleSaveUserProfileDetails = async (target: UserProfile) => {
    const cleanName = userProfileDraft.name.trim();
    if (!cleanName) {
      setToast({ type: 'error', text: 'User name cannot be empty.' });
      return;
    }
    const resolvedOrg =
      userProfileDraft.organizationSelect === '__other__'
        ? userProfileDraft.customOrganization.trim()
        : userProfileDraft.organizationSelect.trim();

    await updateUserRecord(
      target,
      {
        name: cleanName,
        organization: resolvedOrg,
        department: userProfileDraft.department.trim(),
        designation: userProfileDraft.designation.trim(),
        phone: userProfileDraft.phone.trim(),
        employeeId: userProfileDraft.employeeId.trim(),
      },
      `Updated profile information for ${cleanName}.`
    );
    setEditingProfileUid(null);
  };

  const buildMailScheduleList = (overrideUser?: UserProfile) => {
    const companyNames = companies.map((c) => c.name);
    const list = allUsers.map((item) =>
      overrideUser && item.uid === overrideUser.uid ? overrideUser : item
    );
    return list
      .filter(
        (item) =>
          item.status === 'approved' &&
          item.dailyMailEnabled &&
          isValidEmailAddress(item.dailyMailEmail || item.email)
      )
      .map((item) => ({
        uid: item.uid,
        name: item.name,
        email: (item.dailyMailEmail || item.email).trim(),
        time: item.dailyMailTime || '08:30',
        enabled: true,
        companies:
          item.role === 'admin' ? companyNames : item.viewCompanies || [],
        allowedUtilities:
          item.role === 'admin' ? [] : item.allowedUtilities || [],
      }));
  };

  const handleToggleMailPanel = (target: UserProfile) => {
    const isCurrentlyOpen = Boolean(expandedMailUids[target.uid]);
    setExpandedMailUids((prev) => ({
      ...prev,
      [target.uid]: !isCurrentlyOpen,
    }));
    if (!isCurrentlyOpen) {
      setMailDrafts((prev) => ({
        ...prev,
        [target.uid]: {
          enabled: Boolean(target.dailyMailEnabled),
          email: (target.dailyMailEmail || target.email || '').trim(),
          time: target.dailyMailTime || '08:30',
        },
      }));
    }
  };

  const handleSaveUserDailyMail = async (target: UserProfile) => {
    const draft = mailDrafts[target.uid] || {
      enabled: Boolean(target.dailyMailEnabled),
      email: (target.dailyMailEmail || target.email || '').trim(),
      time: target.dailyMailTime || '08:30',
    };

    const cleanEmail = draft.email.trim();
    const cleanTime = /^\d{2}:\d{2}$/.test(draft.time) ? draft.time : '08:30';

    if (draft.enabled && !isValidEmailAddress(cleanEmail)) {
      setToast({
        type: 'error',
        text: `Please enter a valid destination email address for ${target.name}.`,
      });
      return;
    }

    setBusyUid(target.uid);
    setToast(null);
    try {
      const updates: Partial<UserProfile> = {
        dailyMailEnabled: draft.enabled,
        dailyMailEmail: cleanEmail || target.email,
        dailyMailTime: cleanTime,
      };
      await adminUpdateUser(target, updates);

      let syncNote = '';
      if (hasAppsScriptWebhook && activeMailWebhookUrl) {
        try {
          const updatedTarget: UserProfile = {
            ...target,
            dailyMailEnabled: draft.enabled,
            dailyMailEmail: cleanEmail || target.email,
            dailyMailTime: cleanTime,
          };
          const schedules = buildMailScheduleList(updatedTarget);
          await syncMailSchedulesViaAppsScript({
            webhookUrl: activeMailWebhookUrl,
            schedules,
          });
          syncNote = ' & synced to Apps Script.';
        } catch (syncErr) {
          syncNote =
            syncErr instanceof Error
              ? ` (Saved to profile; Apps Script schedule sync warning: ${syncErr.message})`
              : ' (Saved to profile; Apps Script schedule sync failed.)';
        }
      }

      setToast({
        type: 'success',
        text: draft.enabled
          ? `Scheduled daily push mail for ${target.name} at ${cleanTime} → ${cleanEmail}${syncNote}`
          : `Disabled daily push mail for ${target.name}${syncNote}`,
      });
      setExpandedMailUids((prev) => ({ ...prev, [target.uid]: false }));
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save daily mail schedule.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleSyncAllMailSchedules = async () => {
    if (!hasAppsScriptWebhook || !activeMailWebhookUrl) return;
    setSyncingMailSchedules(true);
    setToast(null);
    try {
      const schedules = buildMailScheduleList();
      await syncMailSchedulesViaAppsScript({
        webhookUrl: activeMailWebhookUrl,
        schedules,
      });
      setToast({
        type: 'success',
        text: `Synced ${formatNumber(schedules.length, 0)} active daily mail schedule(s) to Google Apps Script.`,
      });
    } catch (err) {
      setToast({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to sync daily mail schedules to Apps Script.',
      });
    } finally {
      setSyncingMailSchedules(false);
    }
  };

  const handleResetCreateUserForm = () => {
    setCreateUserDraft({
      name: '',
      email: '',
      password: '',
      role: 'entry',
      organizationSelect: '',
      customOrganization: '',
      department: '',
      designation: '',
      phone: '',
      employeeId: '',
      companies: [],
      viewCompanies: [],
      allowedUtilities: [],
    });
    setCreateUserError(null);
    setShowCreatePassword(false);
  };

  const handleToggleCreateEntryCompany = (companyName: string) => {
    setCreateUserDraft((prev) => {
      const exists = prev.companies.includes(companyName);
      const nextCompanies = exists
        ? prev.companies.filter((c) => c !== companyName)
        : [...prev.companies, companyName];
      const nextView =
        !exists && !prev.viewCompanies.includes(companyName)
          ? [...prev.viewCompanies, companyName]
          : prev.viewCompanies;
      return { ...prev, companies: nextCompanies, viewCompanies: nextView };
    });
  };

  const handleToggleCreateViewCompany = (companyName: string) => {
    setCreateUserDraft((prev) => {
      const exists = prev.viewCompanies.includes(companyName);
      const nextView = exists
        ? prev.viewCompanies.filter((c) => c !== companyName)
        : [...prev.viewCompanies, companyName];
      return { ...prev, viewCompanies: nextView };
    });
  };

  const handleToggleCreateAllowedUtility = (utilityId: string) => {
    setCreateUserDraft((prev) => {
      const allIds = utilities.map((u) => u.id);
      const baseList =
        prev.allowedUtilities.length === 0
          ? allIds
          : prev.allowedUtilities.filter((id) => id !== '__none__');
      const exists = baseList.includes(utilityId);
      const nextList = exists
        ? baseList.filter((id) => id !== utilityId)
        : [...baseList, utilityId];
      const normalized =
        nextList.length === 0
          ? ['__none__']
          : nextList.length === allIds.length &&
            allIds.every((id) => nextList.includes(id))
          ? []
          : nextList;
      return { ...prev, allowedUtilities: normalized };
    });
  };

  const handleCreateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateUserError(null);
    setToast(null);

    const cleanName = createUserDraft.name.trim();
    const cleanEmail = createUserDraft.email.trim().toLowerCase();
    const cleanPassword = createUserDraft.password;

    if (!cleanName) {
      setCreateUserError('Full name is required.');
      return;
    }
    if (!isValidEmailAddress(cleanEmail)) {
      setCreateUserError('Please enter a valid email address.');
      return;
    }
    if (cleanPassword.length < 6) {
      setCreateUserError('Password must be at least 6 characters long.');
      return;
    }

    const resolvedOrg =
      createUserDraft.organizationSelect === '__other__'
        ? createUserDraft.customOrganization.trim()
        : createUserDraft.organizationSelect.trim();

    setCreatingUser(true);
    try {
      const created = await adminCreateUser({
        name: cleanName,
        email: cleanEmail,
        password: cleanPassword,
        role: createUserDraft.role,
        organization: resolvedOrg || undefined,
        department: createUserDraft.department.trim() || undefined,
        designation: createUserDraft.designation.trim() || undefined,
        phone: createUserDraft.phone.trim() || undefined,
        employeeId: createUserDraft.employeeId.trim() || undefined,
        companies:
          createUserDraft.role === 'entry' ? createUserDraft.companies : [],
        viewCompanies:
          createUserDraft.role === 'admin'
            ? companies.map((c) => c.name)
            : createUserDraft.viewCompanies,
        allowedUtilities:
          createUserDraft.role === 'admin'
            ? []
            : createUserDraft.allowedUtilities,
      });

      handleResetCreateUserForm();
      setShowCreateUserForm(false);
      setToast({
        type: 'success',
        text: `Created & activated ${created.name} (${created.email}). Ready to sign in immediately without email verification.`,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        setCreateUserError(
          'An account with this email already exists in Firebase Authentication.'
        );
      } else if (code === 'auth/weak-password') {
        setCreateUserError('Password is too weak. Use at least 6 characters.');
      } else if (code === 'auth/invalid-email') {
        setCreateUserError('The email address format is invalid.');
      } else if (code === 'auth/operation-not-allowed') {
        setCreateUserError(
          `Email/Password sign-in is disabled in Firebase Console (project: ${resolvedFirebaseConfig.projectId}). Enable Authentication → Sign-in method → Email/Password.`
        );
      } else {
        setCreateUserError(
          err instanceof Error ? err.message : 'Failed to create user.'
        );
      }
    } finally {
      setCreatingUser(false);
    }
  };

  const handleToggleAllowedUtility = async (
    target: UserProfile,
    utilityId: string
  ) => {
    const raw = target.allowedUtilities || [];
    const allIds = utilities.map((u) => u.id);
    // [] means all utilities allowed; ['__none__'] means explicitly 0 utilities allowed.
    const baseList =
      raw.length === 0
        ? allIds
        : raw.filter((id) => id !== '__none__');
    const exists = baseList.includes(utilityId);
    const nextList = exists
      ? baseList.filter((id) => id !== utilityId)
      : [...baseList, utilityId];

    // If all utilities are selected again, store [] to mean "All utilities";
    // if 0 utilities remain selected, store ['__none__'] so dashboard stays restricted.
    const normalized =
      nextList.length === 0
        ? ['__none__']
        : nextList.length === allIds.length &&
          allIds.every((id) => nextList.includes(id))
        ? []
        : nextList;

    await updateUserRecord(
      target,
      { allowedUtilities: normalized },
      `Updated visible utilities for ${target.name}.`
    );
  };

  const handleSetAllowedUtilities = async (
    target: UserProfile,
    nextIds: string[],
    label: string
  ) => {
    await updateUserRecord(
      target,
      { allowedUtilities: nextIds },
      `${label} for ${target.name}.`
    );
  };

  const handleOpenEquipmentEditor = (scopeKey: string, company: CompanyItem) => {
    const fullKey = `${scopeKey}::${company.id}`;
    setOpenEquipKey((prev) => (prev === fullKey ? null : fullKey));
  };

  const handleToggleEntryCompany = async (target: UserProfile, companyName: string) => {
    const exists = target.companies.includes(companyName);
    const nextCompanies = exists
      ? target.companies.filter((c) => c !== companyName)
      : [...target.companies, companyName];

    const nextViewCompanies =
      !exists && !target.viewCompanies.includes(companyName)
        ? [...target.viewCompanies, companyName]
        : target.viewCompanies;

    await updateUserRecord(
      target,
      {
        companies: nextCompanies,
        viewCompanies: nextViewCompanies,
        ...(target.status === 'approved' && !target.emailVerificationBypassed
          ? { emailVerificationBypassed: true }
          : {}),
      },
      `Updated entry factory permissions for ${target.name}.`
    );
  };

  const handleToggleViewCompany = async (target: UserProfile, companyName: string) => {
    const exists = target.viewCompanies.includes(companyName);
    const nextView = exists
      ? target.viewCompanies.filter((c) => c !== companyName)
      : [...target.viewCompanies, companyName];

    await updateUserRecord(
      target,
      { viewCompanies: nextView },
      `Updated view factory permissions for ${target.name}.`
    );
  };

  const handleSetViewCompanies = async (
    target: UserProfile,
    nextView: string[],
    label: string
  ) => {
    await updateUserRecord(
      target,
      { viewCompanies: nextView },
      `${label} for ${target.name}.`
    );
  };

  const handleSetEntryCompanies = async (
    target: UserProfile,
    nextCompanies: string[],
    label: string
  ) => {
    const mergedView = Array.from(
      new Set([...target.viewCompanies, ...nextCompanies])
    );
    await updateUserRecord(
      target,
      {
        companies: nextCompanies,
        viewCompanies: mergedView,
        ...(target.status === 'approved' && !target.emailVerificationBypassed
          ? { emailVerificationBypassed: true }
          : {}),
      },
      `${label} for ${target.name}.`
    );
  };

  const handleAddCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCompanyName.trim();
    if (!trimmed || !user) return;
    if (companies.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
      setToast({ type: 'error', text: 'A company with this name already exists.' });
      return;
    }

    setCompanyBusy(true);
    setToast(null);
    const id = toSafeFirestoreId('comp', `${trimmed}_${Date.now()}`);
    const nextOrder = Math.min(
      10000,
      companies.reduce(
        (max, c) => Math.max(max, typeof c.order === 'number' ? c.order : 0),
        companies.length
      ) + 1
    );
    try {
      await setDoc(doc(db, 'companies', id), {
        name: trimmed.slice(0, 100),
        order: nextOrder,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      await syncPublicCompanies([...companies.map((c) => c.name), trimmed.slice(0, 100)]);
      setNewCompanyName('');
      setToast({ type: 'success', text: `Added company "${trimmed}".` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `companies/${id}`);
    } finally {
      setCompanyBusy(false);
    }
  };

  const handleMoveCompanyOrder = async (
    companyId: string,
    direction: 'up' | 'down'
  ) => {
    setCompanyBusy(true);
    setToast(null);
    try {
      await moveCompanyOrder(companyId, direction);
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reorder factories.',
      });
    } finally {
      setCompanyBusy(false);
    }
  };

  const migrateCompanyReferences = async (oldName: string, newName: string) => {
    // 1. Migrate all historical utilityEntries from oldName -> newName
    const entriesSnap = await getDocs(
      query(collection(db, 'utilityEntries'), where('company', '==', oldName))
    );
    let migratedEntriesCount = 0;
    for (let i = 0; i < entriesSnap.docs.length; i += 400) {
      const chunk = entriesSnap.docs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const entryDoc of chunk) {
        batch.update(entryDoc.ref, {
          company: newName,
          updatedAt: serverTimestamp(),
        });
        migratedEntriesCount += 1;
      }
      await batch.commit();
    }

    // 1b. Migrate historical generationEntries from oldName -> newName
    const genSnap = await getDocs(
      query(collection(db, 'generationEntries'), where('company', '==', oldName))
    );
    for (let i = 0; i < genSnap.docs.length; i += 400) {
      const chunk = genSnap.docs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const genDoc of chunk) {
        batch.update(genDoc.ref, {
          company: newName,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    // 2. Migrate user entry, view, and organization references containing oldName
    let updatedUsersCount = 0;
    for (const u of allUsers) {
      const hasEntry = u.companies.includes(oldName);
      const hasView = u.viewCompanies.includes(oldName);
      const hasOrg = (u.organization || '') === oldName;
      if (!hasEntry && !hasView && !hasOrg) continue;

      const nextCompanies = hasEntry
        ? Array.from(new Set(u.companies.map((c) => (c === oldName ? newName : c))))
        : u.companies;
      const nextView = hasView
        ? Array.from(new Set(u.viewCompanies.map((c) => (c === oldName ? newName : c))))
        : u.viewCompanies;

      await adminUpdateUser(u, {
        ...(hasEntry ? { companies: nextCompanies } : {}),
        ...(hasView ? { viewCompanies: nextView } : {}),
        ...(hasOrg ? { organization: newName } : {}),
      });
      updatedUsersCount += 1;
    }

    // 3. Migrate saved per-user unit rates from oldName -> newName (deduplicating conflicts per effectiveDate)
    let updatedRatesCount = 0;
    for (const u of allUsers) {
      const allUserRatesSnap = await getDocs(
        collection(db, 'users', u.uid, 'unitRates')
      );
      if (allUserRatesSnap.empty) continue;

      const existingTargetKeys = new Set<string>();
      const oldRateDocs: typeof allUserRatesSnap.docs = [];
      for (const rateDoc of allUserRatesSnap.docs) {
        const data = rateDoc.data() as {
          company?: string;
          utilityId?: string;
          effectiveDate?: string;
        };
        const dedupKey = `${data.utilityId || ''}|||${normalizeEffectiveDate(data.effectiveDate)}`;
        if (data.company === newName && data.utilityId) {
          existingTargetKeys.add(dedupKey);
        } else if (data.company === oldName) {
          oldRateDocs.push(rateDoc);
        }
      }

      for (let i = 0; i < oldRateDocs.length; i += 400) {
        const chunk = oldRateDocs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const rateDoc of chunk) {
          const data = rateDoc.data() as { utilityId?: string; effectiveDate?: string };
          const dedupKey = `${data.utilityId || ''}|||${normalizeEffectiveDate(data.effectiveDate)}`;
          if (data.utilityId && existingTargetKeys.has(dedupKey)) {
            batch.delete(rateDoc.ref);
          } else {
            if (data.utilityId) existingTargetKeys.add(dedupKey);
            batch.update(rateDoc.ref, {
              company: newName,
              updatedAt: serverTimestamp(),
            });
          }
          updatedRatesCount += 1;
        }
        await batch.commit();
      }
    }

    // 3b. Migrate shared companyRates from oldName -> newName
    const allCompanyRatesSnap = await getDocs(collection(db, 'companyRates'));
    if (!allCompanyRatesSnap.empty) {
      const existingCompanyTargetKeys = new Set<string>();
      const oldCompanyRateDocs: typeof allCompanyRatesSnap.docs = [];
      for (const rateDoc of allCompanyRatesSnap.docs) {
        const data = rateDoc.data() as {
          company?: string;
          utilityId?: string;
          effectiveDate?: string;
        };
        const dedupKey = `${data.utilityId || ''}|||${normalizeEffectiveDate(data.effectiveDate)}`;
        if (data.company === newName && data.utilityId) {
          existingCompanyTargetKeys.add(dedupKey);
        } else if (data.company === oldName) {
          oldCompanyRateDocs.push(rateDoc);
        }
      }

      for (let i = 0; i < oldCompanyRateDocs.length; i += 400) {
        const chunk = oldCompanyRateDocs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const rateDoc of chunk) {
          const data = rateDoc.data() as { utilityId?: string; effectiveDate?: string };
          const dedupKey = `${data.utilityId || ''}|||${normalizeEffectiveDate(data.effectiveDate)}`;
          if (data.utilityId && existingCompanyTargetKeys.has(dedupKey)) {
            batch.delete(rateDoc.ref);
          } else {
            if (data.utilityId) existingCompanyTargetKeys.add(dedupKey);
            batch.update(rateDoc.ref, {
              company: newName,
              updatedBy: user?.uid || 'admin',
              updatedAt: serverTimestamp(),
            });
          }
          updatedRatesCount += 1;
        }
        await batch.commit();
      }
    }

    // 4. Sync renamed entries to Google Sheets and prune old factory-month tabs
    let sheetSuffix = '';
    if (Boolean(sheetsConfig?.webhookUrl?.trim())) {
      try {
        const updatedEntries = entries.map((e) =>
          e.company === oldName ? { ...e, company: newName } : e
        );
        await syncEntriesToConnectedSheet(updatedEntries, undefined, true);
        sheetSuffix = ' Google Sheets updated.';
      } catch (sheetErr) {
        const msg =
          sheetErr instanceof Error ? sheetErr.message : 'Google Sheets push failed.';
        sheetSuffix = ` (Note: Google Sheets push skipped: ${msg})`;
      }
    } else if (sheetsConfig) {
      sheetSuffix = ' Configure your Apps Script URL in Google Sheets tab to update sheet tabs.';
    }

    return {
      migratedEntriesCount,
      updatedUsersCount,
      updatedRatesCount,
      sheetSuffix,
    };
  };

  const purgeCompanyReferences = async (companyName: string) => {
    // 1. Delete all historical utilityEntries belonging to companyName
    const entriesSnap = await getDocs(
      query(collection(db, 'utilityEntries'), where('company', '==', companyName))
    );
    let deletedEntriesCount = 0;
    for (let i = 0; i < entriesSnap.docs.length; i += 400) {
      const chunk = entriesSnap.docs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const entryDoc of chunk) {
        batch.delete(entryDoc.ref);
        deletedEntriesCount += 1;
      }
      await batch.commit();
    }

    // 1b. Delete historical generationEntries belonging to companyName
    const genSnap = await getDocs(
      query(collection(db, 'generationEntries'), where('company', '==', companyName))
    );
    for (let i = 0; i < genSnap.docs.length; i += 400) {
      const chunk = genSnap.docs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const genDoc of chunk) {
        batch.delete(genDoc.ref);
      }
      await batch.commit();
    }

    // 2. Remove companyName from every user's entry & view permissions
    let updatedUsersCount = 0;
    for (const u of allUsers) {
      if (
        !u.companies.includes(companyName) &&
        !u.viewCompanies.includes(companyName)
      ) {
        continue;
      }
      await adminUpdateUser(u, {
        companies: u.companies.filter((c) => c !== companyName),
        viewCompanies: u.viewCompanies.filter((c) => c !== companyName),
      });
      updatedUsersCount += 1;
    }

    // 3. Delete saved per-user unitRates & shared companyRates for companyName
    let deletedRatesCount = 0;
    for (const u of allUsers) {
      const ratesSnap = await getDocs(
        query(collection(db, 'users', u.uid, 'unitRates'), where('company', '==', companyName))
      );
      if (ratesSnap.empty) continue;
      for (let i = 0; i < ratesSnap.docs.length; i += 400) {
        const chunk = ratesSnap.docs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const rateDoc of chunk) {
          batch.delete(rateDoc.ref);
          deletedRatesCount += 1;
        }
        await batch.commit();
      }
    }
    const companyRatesSnap = await getDocs(
      query(collection(db, 'companyRates'), where('company', '==', companyName))
    );
    for (let i = 0; i < companyRatesSnap.docs.length; i += 400) {
      const chunk = companyRatesSnap.docs.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const rateDoc of chunk) {
        batch.delete(rateDoc.ref);
        deletedRatesCount += 1;
      }
      await batch.commit();
    }

    // 4. Prune removed factory rows and monthly tabs from connected Google Sheet
    let sheetSuffix = '';
    if (Boolean(sheetsConfig?.webhookUrl?.trim())) {
      try {
        const remainingEntries = entries.filter((e) => e.company !== companyName);
        await syncEntriesToConnectedSheet(remainingEntries, undefined, true);
        sheetSuffix = ' Google Sheets updated.';
      } catch (sheetErr) {
        const msg =
          sheetErr instanceof Error ? sheetErr.message : 'Google Sheets push failed.';
        sheetSuffix = ` (Note: Google Sheets push skipped: ${msg})`;
      }
    } else if (sheetsConfig) {
      sheetSuffix = ' Configure your Apps Script URL in Google Sheets tab to remove its old sheet tabs.';
    }

    return {
      deletedEntriesCount,
      updatedUsersCount,
      deletedRatesCount,
      sheetSuffix,
    };
  };

  const handleSaveCompanyEdit = async (companyId: string) => {
    const targetCompany = companies.find((c) => c.id === companyId);
    if (!targetCompany) return;

    const oldName = targetCompany.name;
    const newName = editingCompanyName.trim().slice(0, 100);
    if (!newName) return;

    if (
      companies.some(
        (c) => c.id !== companyId && c.name.toLowerCase() === newName.toLowerCase()
      )
    ) {
      setToast({ type: 'error', text: 'A company with this name already exists.' });
      return;
    }

    if (oldName === newName) {
      setEditingCompanyId(null);
      return;
    }

    setCompanyBusy(true);
    setToast(null);
    try {
      await updateDoc(doc(db, 'companies', companyId), {
        name: newName,
      });
      const [infraSnap, specsSnap] = await Promise.all([
        getDocs(collection(db, 'companies', companyId, 'infrastructure')),
        getDocs(collection(db, 'companies', companyId, 'equipmentSpecs')),
      ]);
      const subDocs = [...infraSnap.docs, ...specsSnap.docs];
      for (let i = 0; i < subDocs.length; i += 400) {
        const chunk = subDocs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const subDoc of chunk) {
          batch.update(subDoc.ref, {
            companyName: newName,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      await syncPublicCompanies(
        companies.map((c) => (c.id === companyId ? newName : c.name))
      );

      const res = await migrateCompanyReferences(oldName, newName);
      setEditingCompanyId(null);
      setToast({
        type: 'success',
        text: `Renamed "${oldName}" to "${newName}" (${formatNumber(
          res.migratedEntriesCount,
          0
        )} entries, ${formatNumber(res.updatedUsersCount, 0)} users, ${formatNumber(
          res.updatedRatesCount,
          0
        )} saved rates updated).${res.sheetSuffix}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `companies/${companyId}`);
    } finally {
      setCompanyBusy(false);
    }
  };

  const handleMergeOrphanedCompany = async (oldName: string) => {
    const targetName = migrateTargets[oldName] || companies[0]?.name || '';
    if (!targetName || targetName === oldName) return;

    setCompanyBusy(true);
    setToast(null);
    try {
      const res = await migrateCompanyReferences(oldName, targetName);
      setToast({
        type: 'success',
        text: `Migrated "${oldName}" into "${targetName}" (${formatNumber(
          res.migratedEntriesCount,
          0
        )} entries, ${formatNumber(res.updatedUsersCount, 0)} users, ${formatNumber(
          res.updatedRatesCount,
          0
        )} saved rates updated).${res.sheetSuffix}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'utilityEntries');
    } finally {
      setCompanyBusy(false);
    }
  };

  const handlePurgeOrphanedCompany = async (companyName: string) => {
    setCompanyBusy(true);
    setToast(null);
    try {
      const res = await purgeCompanyReferences(companyName);
      setConfirmPurgeOrphan(null);
      setToast({
        type: 'success',
        text: `Permanently removed "${companyName}" (${formatNumber(
          res.deletedEntriesCount,
          0
        )} entries, ${formatNumber(res.deletedRatesCount, 0)} saved rates deleted, ${formatNumber(
          res.updatedUsersCount,
          0
        )} users updated).${res.sheetSuffix}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'utilityEntries');
    } finally {
      setCompanyBusy(false);
    }
  };

  const handleDeleteCompany = async (companyId: string) => {
    const targetCompany = companies.find((c) => c.id === companyId);
    const deletedName = targetCompany?.name || '';
    setCompanyBusy(true);
    setToast(null);
    try {
      const [infraSnap, specsSnap] = await Promise.all([
        getDocs(collection(db, 'companies', companyId, 'infrastructure')),
        getDocs(collection(db, 'companies', companyId, 'equipmentSpecs')),
      ]);
      const subDocs = [...infraSnap.docs, ...specsSnap.docs];
      for (let i = 0; i < subDocs.length; i += 400) {
        const chunk = subDocs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const subDoc of chunk) {
          batch.delete(subDoc.ref);
        }
        await batch.commit();
      }
      await deleteDoc(doc(db, 'companies', companyId));
      await syncPublicCompanies(
        companies.filter((c) => c.id !== companyId).map((c) => c.name)
      );
      let purgeSummary = '';
      if (deletedName) {
        const res = await purgeCompanyReferences(deletedName);
        purgeSummary = ` (${formatNumber(
          res.deletedEntriesCount,
          0
        )} historical entries & ${formatNumber(
          res.deletedRatesCount,
          0
        )} saved rates purged).${res.sheetSuffix}`;
      }
      setConfirmDeleteCompanyId(null);
      setToast({
        type: 'success',
        text: `Deleted "${deletedName || 'Company'}"${purgeSummary}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `companies/${companyId}`);
    } finally {
      setCompanyBusy(false);
    }
  };

  const handleAddUtility = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newUtilName.trim();
    const unit = newUtilUnit.trim();
    const color = newUtilColor.trim();
    if (!name || !unit || !user) return;

    if (utilities.some((u) => u.name.trim().toLowerCase() === name.toLowerCase())) {
      setToast({
        type: 'error',
        text: 'A utility with this name already exists.',
      });
      return;
    }

    if (!/^#[0-9A-Fa-f]{6}$/.test(color)) {
      setToast({
        type: 'error',
        text: 'Please enter a valid 6-digit hex color (e.g. #E0A100).',
      });
      return;
    }

    setUtilBusy(true);
    setToast(null);
    const id = toSafeFirestoreId('util', `${name}_${Date.now()}`);
    const nextOrder =
      utilities.reduce((max, u) => Math.max(max, u.order), 0) + 1;

    try {
      await setDoc(doc(db, 'utilities', id), {
        name: name.slice(0, 80),
        unit: unit.slice(0, 30),
        color: color.toUpperCase(),
        order: nextOrder,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setNewUtilName('');
      setNewUtilUnit('');
      setNewUtilColor('#0F766E');
      setToast({ type: 'success', text: `Added utility "${name}".` });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `utilities/${id}`);
    } finally {
      setUtilBusy(false);
    }
  };

  const handleSaveUtilEdit = async (utilId: string) => {
    const name = editUtilName.trim().slice(0, 80);
    const unit = editUtilUnit.trim().slice(0, 30);
    const color = editUtilColor.trim();
    if (!name || !unit) return;

    if (
      utilities.some(
        (u) => u.id !== utilId && u.name.trim().toLowerCase() === name.toLowerCase()
      )
    ) {
      setToast({
        type: 'error',
        text: 'A utility with this name already exists.',
      });
      return;
    }

    if (!/^#[0-9A-Fa-f]{6}$/.test(color)) {
      setToast({
        type: 'error',
        text: 'Please enter a valid 6-digit hex color (e.g. #2F6FDE).',
      });
      return;
    }

    const existingUtil = utilities.find((u) => u.id === utilId);
    const metadataChanged =
      !existingUtil || existingUtil.name !== name || existingUtil.unit !== unit;

    setUtilBusy(true);
    setToast(null);
    try {
      await updateDoc(doc(db, 'utilities', utilId), {
        name,
        unit,
        color: color.toUpperCase(),
      });

      let updatedEntriesCount = 0;
      if (metadataChanged) {
        const entriesSnap = await getDocs(
          query(collection(db, 'utilityEntries'), where('utilityId', '==', utilId))
        );
        for (let i = 0; i < entriesSnap.docs.length; i += 400) {
          const chunk = entriesSnap.docs.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const entryDoc of chunk) {
            batch.update(entryDoc.ref, {
              utilityName: name,
              unit,
              updatedAt: serverTimestamp(),
            });
            updatedEntriesCount += 1;
          }
          await batch.commit();
        }
      }

      let sheetSuffix = '';
      if (metadataChanged && Boolean(sheetsConfig?.webhookUrl?.trim())) {
        try {
          const updatedUtilities = utilities.map((u) =>
            u.id === utilId ? { ...u, name, unit, color: color.toUpperCase() } : u
          );
          const updatedEntries = entries.map((e) =>
            e.utilityId === utilId ? { ...e, utilityName: name, unit } : e
          );
          await syncEntriesToConnectedSheet(
            updatedEntries,
            undefined,
            false,
            updatedUtilities
          );
          sheetSuffix = ' Google Sheets updated.';
        } catch (sheetErr) {
          const msg =
            sheetErr instanceof Error ? sheetErr.message : 'Google Sheets push failed.';
          sheetSuffix = ` (Note: Google Sheets push skipped: ${msg})`;
        }
      }

      setEditingUtilId(null);
      setToast({
        type: 'success',
        text:
          (updatedEntriesCount > 0
            ? `Utility updated (${formatNumber(updatedEntriesCount, 0)} entries updated).`
            : 'Utility updated.') + sheetSuffix,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `utilities/${utilId}`);
    } finally {
      setUtilBusy(false);
    }
  };

  const handleDeleteUtility = async (utilId: string) => {
    const targetUtil = utilities.find((u) => u.id === utilId);
    setUtilBusy(true);
    setToast(null);
    try {
      await deleteDoc(doc(db, 'utilities', utilId));

      // Purge all historical utilityEntries referencing this deleted utility
      const entriesSnap = await getDocs(
        query(collection(db, 'utilityEntries'), where('utilityId', '==', utilId))
      );
      let deletedEntriesCount = 0;
      for (let i = 0; i < entriesSnap.docs.length; i += 400) {
        const chunk = entriesSnap.docs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const entryDoc of chunk) {
          batch.delete(entryDoc.ref);
          deletedEntriesCount += 1;
        }
        await batch.commit();
      }

      // Delete saved per-user unitRates & shared companyRates referencing this utility
      let deletedRatesCount = 0;
      for (const u of allUsers) {
        const ratesSnap = await getDocs(
          query(collection(db, 'users', u.uid, 'unitRates'), where('utilityId', '==', utilId))
        );
        if (ratesSnap.empty) continue;
        for (let i = 0; i < ratesSnap.docs.length; i += 400) {
          const chunk = ratesSnap.docs.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const rateDoc of chunk) {
            batch.delete(rateDoc.ref);
            deletedRatesCount += 1;
          }
          await batch.commit();
        }
      }
      const companyRatesUtilSnap = await getDocs(
        query(collection(db, 'companyRates'), where('utilityId', '==', utilId))
      );
      for (let i = 0; i < companyRatesUtilSnap.docs.length; i += 400) {
        const chunk = companyRatesUtilSnap.docs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const rateDoc of chunk) {
          batch.delete(rateDoc.ref);
          deletedRatesCount += 1;
        }
        await batch.commit();
      }

      let sheetSuffix = '';
      if (Boolean(sheetsConfig?.webhookUrl?.trim())) {
        try {
          const remainingUtilities = utilities.filter((u) => u.id !== utilId);
          const remainingEntries = entries.filter((e) => e.utilityId !== utilId);
          await syncEntriesToConnectedSheet(
            remainingEntries,
            undefined,
            true,
            remainingUtilities
          );
          sheetSuffix = ' Google Sheets updated.';
        } catch (sheetErr) {
          const msg =
            sheetErr instanceof Error ? sheetErr.message : 'Google Sheets push failed.';
          sheetSuffix = ` (Note: Google Sheets push skipped: ${msg})`;
        }
      } else if (sheetsConfig && deletedEntriesCount > 0) {
        sheetSuffix = ' Configure your Apps Script URL in Google Sheets tab to update sheet tabs.';
      }

      setConfirmDeleteUtilId(null);
      setToast({
        type: 'success',
        text: `Deleted "${targetUtil?.name || 'Utility'}"${
          deletedEntriesCount > 0 || deletedRatesCount > 0
            ? ` (${formatNumber(deletedEntriesCount, 0)} entries & ${formatNumber(
                deletedRatesCount,
                0
              )} saved rates purged)`
            : ''
        }.${sheetSuffix}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `utilities/${utilId}`);
    } finally {
      setUtilBusy(false);
    }
  };

  const handleMoveUtilityOrder = async (
    utilityId: string,
    direction: 'up' | 'down'
  ) => {
    setUtilBusy(true);
    setToast(null);
    try {
      await moveUtilityOrder(utilityId, direction);
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reorder utilities.',
      });
    } finally {
      setUtilBusy(false);
    }
  };

  const handleSeedDefaults = async (label: string) => {
    setCompanyBusy(true);
    setUtilBusy(true);
    setToast(null);
    try {
      await seedDefaultsIfNeeded(true);
      setToast({ type: 'success', text: `Seeded default ${label}.` });
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to seed default ${label}.`,
      });
    } finally {
      setCompanyBusy(false);
      setUtilBusy(false);
    }
  };

  // Google Sheets Handlers
  const openEditSheetConnection = () => {
    if (!sheetsConfig) return;
    setEditWebhookUrl(sheetsConfig.webhookUrl || '');
    setEditSheetUrl(sheetsConfig.spreadsheetUrl || '');
    setEditSheetTitle(sheetsConfig.spreadsheetTitle || 'Utility Hub — Google Sheet');
    setEditSheetTab(sheetsConfig.sheetName || 'Master_Backup');
    setEditingSheetConnection(true);
  };

  const handleDisconnectSheet = async () => {
    setSheetsBusy(true);
    setToast(null);
    try {
      await removeSheetsConfig();
      setConfirmDisconnect(false);
      setToast({ type: 'success', text: 'Disconnected Google Sheet.' });
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect Google Sheet.',
      });
    } finally {
      setSheetsBusy(false);
    }
  };

  const handleCopyAppsScript = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
    } catch {
      setToast({
        type: 'error',
        text: 'Could not copy to clipboard automatically. Please select and copy the script manually.',
      });
    }
  };

  const handleConnectAppsScript = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);

    const trimmedWebhook = appsScriptUrl.trim();
    if (!isValidAppsScriptUrl(trimmedWebhook)) {
      setToast({
        type: 'error',
        text: 'Please paste a valid Google Apps Script Web App URL (https://script.google.com/macros/s/.../exec).',
      });
      return;
    }

    const trimmedSheetUrl = appsScriptSheetUrl.trim();
    if (
      trimmedSheetUrl &&
      !trimmedSheetUrl.startsWith('https://docs.google.com/spreadsheets/')
    ) {
      setToast({
        type: 'error',
        text: 'Google Sheet URL must start with https://docs.google.com/spreadsheets/',
      });
      return;
    }

    let resolvedId = trimmedSheetUrl
      ? extractSpreadsheetId(trimmedSheetUrl) || 'apps-script'
      : 'apps-script';
    let resolvedUrl = trimmedSheetUrl;
    const tabName = appsScriptTab.trim() || 'Master_Backup';
    const title = appsScriptTitle.trim() || 'Utility Hub — Google Sheet';

    setSheetsBusy(true);
    try {
      const pingInfo = await pingAppsScriptWebhook(trimmedWebhook, resolvedId).catch(
        () => null
      );
      if (pingInfo) {
        setScriptPingResult(pingInfo);
        if (
          resolvedId === 'apps-script' &&
          pingInfo.spreadsheetId &&
          /^[a-zA-Z0-9_-]{5,128}$/.test(pingInfo.spreadsheetId)
        ) {
          resolvedId = pingInfo.spreadsheetId;
        }
        if (
          !resolvedUrl &&
          pingInfo.spreadsheetUrl &&
          pingInfo.spreadsheetUrl.startsWith('https://docs.google.com/spreadsheets/')
        ) {
          resolvedUrl = pingInfo.spreadsheetUrl;
        }
      }

      const syncedCount = await syncViaAppsScriptWebhook(
        trimmedWebhook,
        tabName,
        entries,
        utilities,
        {
          generationEntries,
          companies,
          pruneStaleTabs: true,
          spreadsheetId: resolvedId,
        }
      );

      await saveSheetsConfig({
        spreadsheetId: resolvedId,
        spreadsheetUrl: resolvedUrl,
        spreadsheetTitle: title,
        sheetName: tabName,
        syncMode: 'appsScript',
        webhookUrl: trimmedWebhook,
        lastSyncedCount: syncedCount,
      });

      setAppsScriptUrl('');
      setAppsScriptSheetUrl('');
      setToast({
        type: 'success',
        text: `Google Sheets connected and pushed ${formatNumber(syncedCount, 0)} rows!`,
      });
    } catch (err) {
      setToast({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to test Apps Script Web App URL.',
      });
    } finally {
      setSheetsBusy(false);
    }
  };

  const handleSaveUpdatedSheetConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheetsConfig) return;
    setToast(null);

    const trimmedWebhook = editWebhookUrl.trim();
    if (!isValidAppsScriptUrl(trimmedWebhook)) {
      setToast({
        type: 'error',
        text: 'Please paste a valid Google Apps Script Web App URL (https://script.google.com/macros/s/.../exec).',
      });
      return;
    }

    const trimmedSheetUrl = editSheetUrl.trim();
    if (
      trimmedSheetUrl &&
      !trimmedSheetUrl.startsWith('https://docs.google.com/spreadsheets/')
    ) {
      setToast({
        type: 'error',
        text: 'Google Sheet URL must start with https://docs.google.com/spreadsheets/',
      });
      return;
    }

    let resolvedId = trimmedSheetUrl
      ? extractSpreadsheetId(trimmedSheetUrl) || sheetsConfig.spreadsheetId || 'apps-script'
      : sheetsConfig.spreadsheetId || 'apps-script';
    if (!/^[a-zA-Z0-9_-]{5,128}$/.test(resolvedId)) {
      resolvedId = 'apps-script';
    }
    let resolvedUrl = trimmedSheetUrl;
    const tabName = editSheetTab.trim() || sheetsConfig.sheetName || 'Master_Backup';
    const title = editSheetTitle.trim() || sheetsConfig.spreadsheetTitle || 'Utility Hub — Google Sheet';

    setSheetsBusy(true);
    try {
      const pingInfo = await pingAppsScriptWebhook(trimmedWebhook, resolvedId).catch(
        () => null
      );
      if (pingInfo) {
        setScriptPingResult(pingInfo);
        if (
          resolvedId === 'apps-script' &&
          pingInfo.spreadsheetId &&
          /^[a-zA-Z0-9_-]{5,128}$/.test(pingInfo.spreadsheetId)
        ) {
          resolvedId = pingInfo.spreadsheetId;
        }
        if (
          !resolvedUrl &&
          pingInfo.spreadsheetUrl &&
          pingInfo.spreadsheetUrl.startsWith('https://docs.google.com/spreadsheets/')
        ) {
          resolvedUrl = pingInfo.spreadsheetUrl;
        }
      }

      const syncedCount = await syncViaAppsScriptWebhook(
        trimmedWebhook,
        tabName,
        entries,
        utilities,
        {
          generationEntries,
          companies,
          pruneStaleTabs: true,
          spreadsheetId: resolvedId,
        }
      );

      await saveSheetsConfig({
        spreadsheetId: resolvedId,
        spreadsheetUrl: resolvedUrl,
        spreadsheetTitle: title,
        sheetName: tabName,
        syncMode: 'appsScript',
        webhookUrl: trimmedWebhook,
        autoSyncEnabled: sheetsConfig.autoSyncEnabled !== false,
        lastSyncedCount: syncedCount,
      });

      setEditingSheetConnection(false);
      setToast({
        type: 'success',
        text: `Updated Apps Script connection and pushed ${formatNumber(syncedCount, 0)} rows to Google Sheets.`,
      });
    } catch (err) {
      setToast({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to update Google Sheets connection.',
      });
    } finally {
      setSheetsBusy(false);
    }
  };

  const handleTestAppsScriptConnection = async () => {
    if (!sheetsConfig?.webhookUrl?.trim()) {
      return;
    }
    setTestingScript(true);
    setToast(null);
    try {
      const result = await pingAppsScriptWebhook(
        sheetsConfig.webhookUrl,
        sheetsConfig.spreadsheetId
      );
      setScriptPingResult(result);
      const versionNote =
        result.version >= 8
          ? `Script v${result.version} healthy`
          : result.version > 0
          ? `Script v${result.version} connected (update to v8 recommended)`
          : 'Script connected (legacy version — update to v8 recommended)';
      setToast({
        type: 'success',
        text: `${versionNote} · Workbook "${result.spreadsheetTitle || sheetsConfig.spreadsheetTitle}" (${result.tabsCount} tabs).`,
      });
    } catch (err) {
      setScriptPingResult(null);
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Apps Script connection test failed.',
      });
    } finally {
      setTestingScript(false);
    }
  };

  const handleSyncAppsScriptNow = async () => {
    setSheetsBusy(true);
    setToast(null);
    try {
      const count = await syncEntriesToConnectedSheet(undefined, undefined, true);
      setToast({
        type: 'success',
        text: `Pushed ${formatNumber(count, 0)} entries to Google Sheets.`,
      });
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Google Sheets push failed.',
      });
    } finally {
      setSheetsBusy(false);
    }
  };

  const handleToggleAutoSyncClick = async (nextEnabled: boolean) => {
    if (!sheetsConfig) return;
    setTogglingAutoSync(true);
    setToast(null);
    try {
      await toggleAutoSync(nextEnabled);
      setToast({
        type: 'success',
        text: nextEnabled
          ? 'Auto-push to Google Sheets on form save enabled.'
          : 'Auto-push on form save paused.',
      });
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update auto-push setting.',
      });
    } finally {
      setTogglingAutoSync(false);
    }
  };

  const handleRestoreFromSheet = async () => {
    if (!sheetsConfig) return;
    if (!sheetsConfig.webhookUrl?.trim()) {
      setConfirmRestoreModalOpen(false);
      openEditSheetConnection();
      setToast({
        type: 'error',
        text: 'Paste your Apps Script Web App URL to restore records from Google Sheets.',
      });
      return;
    }
    setImportingSheets(true);
    setToast(null);
    try {
      const res = await importEntriesFromConnectedSheet();
      setConfirmRestoreModalOpen(false);
      if (
        res.created === 0 &&
        res.updated === 0 &&
        res.generationUpdated === 0 &&
        res.createdCompanies === 0
      ) {
        setToast({
          type: res.skipped > 0 ? 'error' : 'success',
          text:
            res.skipped > 0
              ? `No restorable records found (${formatNumber(res.skipped, 0)} rows skipped due to unknown utility or invalid date).`
              : 'All Google Sheet rows already match the app database.',
        });
      } else {
        const parts: string[] = [];
        if (res.created > 0) parts.push(`${formatNumber(res.created, 0)} entries restored`);
        if (res.updated > 0) parts.push(`${formatNumber(res.updated, 0)} entries updated`);
        if (res.generationUpdated > 0) {
          parts.push(`${formatNumber(res.generationUpdated, 0)} plant logs restored`);
        }
        if (res.createdCompanies > 0) {
          parts.push(`${formatNumber(res.createdCompanies, 0)} factories restored`);
        }
        if (res.skipped > 0) {
          parts.push(`${formatNumber(res.skipped, 0)} skipped`);
        }
        setToast({
          type: 'success',
          text: `Restored from Google Sheets: ${parts.join(', ')}.`,
        });
      }
    } catch (err) {
      setConfirmRestoreModalOpen(false);
      setToast({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to restore records from Google Sheets.',
      });
    } finally {
      setImportingSheets(false);
    }
  };

  const renderEquipmentEditor = (company: CompanyItem) => (
    <CompanyEquipmentEditor
      company={company}
      canEdit={profile?.role === 'admin'}
      onClose={() => setOpenEquipKey(null)}
      onSaved={(msg) => {
        setOpenEquipKey(null);
        setToast({ type: 'success', text: msg });
      }}
      onError={(msg) => setToast({ type: 'error', text: msg })}
    />
  );

  return (
    <div className="space-y-6">
      {/* Sub-navigation Tabs + Toast */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
          {(
            [
              {
                id: 'users' as AdminTab,
                icon: Users,
                label: `Users (${formatNumber(allUsers.length, 0)})`,
              },
              {
                id: 'companies' as AdminTab,
                icon: Building2,
                label: `Companies (${formatNumber(companies.length, 0)})`,
              },
              {
                id: 'utilities' as AdminTab,
                icon: Zap,
                label: `Utilities (${formatNumber(utilities.length, 0)})`,
              },
              {
                id: 'sheets' as AdminTab,
                icon: FileSpreadsheet,
                label: 'Google Sheets',
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="adminActiveTab"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-2 tabular-nums">
                  <Icon className="w-4 h-4" />
                  {tab.label}
                  {tab.id === 'users' && pendingCount > 0 && (
                    <span className="text-amber-700 dark:text-amber-300 font-bold">
                      · {formatNumber(pendingCount, 0)} Pending
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {toast && (
          <div
            className={`px-3.5 py-2 rounded-lg border text-sm font-medium ${
              toast.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
            }`}
          >
            {toast.text}
          </div>
        )}
      </div>

      {/* TAB 1: USERS */}
      {activeTab === 'users' && (
        <motion.div
          key="admin-users-tab"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
        >
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                User Approval, Access &amp; Daily Push Mail
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Pending users appear first. Configure factory/utility access and scheduled daily executive report emails per user.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                <Mail className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {formatNumber(enabledDailyMailUsers.length, 0)}
                  </strong>{' '}
                  scheduled
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span>
                  <strong className="text-emerald-700 dark:text-emerald-300">
                    {formatNumber(sentTodayMailCount, 0)}
                  </strong>{' '}
                  sent today
                </span>
              </div>

              {hasAppsScriptWebhook && (
                <button
                  type="button"
                  disabled={syncingMailSchedules}
                  onClick={() => void handleSyncAllMailSchedules()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-teal-700 dark:text-teal-300 ${
                      syncingMailSchedules ? 'animate-spin' : ''
                    }`}
                  />
                  {syncingMailSchedules ? 'Syncing...' : 'Sync Schedules to Script'}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCreateUserError(null);
                  setShowCreateUserForm((prev) => !prev);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  showCreateUserForm
                    ? 'bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700'
                    : 'bg-emerald-700 text-white hover:bg-emerald-800'
                }`}
              >
                {showCreateUserForm ? (
                  <>
                    <X className="w-3.5 h-3.5" />
                    Close Create User
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    Create User (No Verification)
                  </>
                )}
              </button>

              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('reports')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Report &amp; Mail Preview
                </button>
              )}
            </div>
          </div>

          <AnimatePresence initial={false}>
            {showCreateUserForm && (
              <motion.form
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                onSubmit={(e) => void handleCreateUserSubmit(e)}
                className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                      Create Approved User Account (Email &amp; Password — No Verification Needed)
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Creates and approves the account immediately while keeping your Admin session active. Share the email and password with the user so they can sign in right away.
                    </p>
                  </div>
                </div>

                {createUserError && (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs font-medium text-rose-800 dark:text-rose-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{createUserError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label
                      htmlFor="admin-create-name"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Full Name *
                    </label>
                    <input
                      id="admin-create-name"
                      type="text"
                      value={createUserDraft.name}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          name: e.target.value,
                        }))
                      }
                      placeholder="e.g. Rahim Uddin"
                      maxLength={100}
                      required
                      disabled={creatingUser}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-email"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Login Email *
                    </label>
                    <input
                      id="admin-create-email"
                      type="email"
                      value={createUserDraft.email}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          email: e.target.value,
                        }))
                      }
                      placeholder="user@company.com"
                      maxLength={150}
                      required
                      disabled={creatingUser}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-password"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Password (min 6 chars) *
                    </label>
                    <div className="relative">
                      <input
                        id="admin-create-password"
                        type={showCreatePassword ? 'text' : 'password'}
                        value={createUserDraft.password}
                        onChange={(e) =>
                          setCreateUserDraft((prev) => ({
                            ...prev,
                            password: e.target.value,
                          }))
                        }
                        placeholder="Set initial password"
                        minLength={6}
                        required
                        disabled={creatingUser}
                        className="w-full pl-3 pr-9 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCreatePassword((prev) => !prev)}
                        aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showCreatePassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-role"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Role *
                    </label>
                    <select
                      id="admin-create-role"
                      value={createUserDraft.role}
                      disabled={creatingUser}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          role: e.target.value as UserRole,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="entry">Operation Operator</option>
                      <option value="viewer">Viewer (Read-only)</option>
                      <option value="admin">Administrator</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-org"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Organization / Factory
                    </label>
                    <select
                      id="admin-create-org"
                      value={createUserDraft.organizationSelect}
                      disabled={creatingUser}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          organizationSelect: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      <option value="">Not assigned</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                      <option value="__other__">Other / Custom</option>
                    </select>
                  </div>

                  {createUserDraft.organizationSelect === '__other__' && (
                    <div>
                      <label
                        htmlFor="admin-create-custom-org"
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Custom Organization
                      </label>
                      <input
                        id="admin-create-custom-org"
                        type="text"
                        value={createUserDraft.customOrganization}
                        onChange={(e) =>
                          setCreateUserDraft((prev) => ({
                            ...prev,
                            customOrganization: e.target.value,
                          }))
                        }
                        maxLength={100}
                        disabled={creatingUser}
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="admin-create-designation"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Designation
                    </label>
                    <input
                      id="admin-create-designation"
                      type="text"
                      value={createUserDraft.designation}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          designation: e.target.value,
                        }))
                      }
                      placeholder="e.g. Utility Engineer"
                      maxLength={80}
                      disabled={creatingUser}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-department"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Department
                    </label>
                    <input
                      id="admin-create-department"
                      type="text"
                      value={createUserDraft.department}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          department: e.target.value,
                        }))
                      }
                      placeholder="e.g. Maintenance"
                      maxLength={80}
                      disabled={creatingUser}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-phone"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Phone Number
                    </label>
                    <input
                      id="admin-create-phone"
                      type="text"
                      value={createUserDraft.phone}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          phone: e.target.value,
                        }))
                      }
                      maxLength={30}
                      disabled={creatingUser}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-create-empid"
                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Employee ID
                    </label>
                    <input
                      id="admin-create-empid"
                      type="text"
                      value={createUserDraft.employeeId}
                      onChange={(e) =>
                        setCreateUserDraft((prev) => ({
                          ...prev,
                          employeeId: e.target.value,
                        }))
                      }
                      maxLength={40}
                      disabled={creatingUser}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                </div>

                {createUserDraft.role !== 'admin' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                    {createUserDraft.role === 'entry' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            Entry Factories
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setCreateUserDraft((prev) => {
                                const allNames = companies.map((c) => c.name);
                                return {
                                  ...prev,
                                  companies: allNames,
                                  viewCompanies: Array.from(
                                    new Set([...prev.viewCompanies, ...allNames])
                                  ),
                                };
                              })
                            }
                            className="text-[11px] font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                          >
                            Select All
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                          {companies.map((c) => {
                            const checked = createUserDraft.companies.includes(c.name);
                            return (
                              <label
                                key={c.id}
                                className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] rounded border cursor-pointer ${
                                  checked
                                    ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/70 text-teal-900 dark:text-teal-200 font-semibold'
                                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleCreateEntryCompany(c.name)}
                                  className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300"
                                />
                                {c.name}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          View Factories
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setCreateUserDraft((prev) => ({
                              ...prev,
                              viewCompanies: companies.map((c) => c.name),
                            }))
                          }
                          className="text-[11px] font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                        >
                          Select All
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                        {companies.map((c) => {
                          const checked = createUserDraft.viewCompanies.includes(c.name);
                          return (
                            <label
                              key={c.id}
                              className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] rounded border cursor-pointer ${
                                checked
                                  ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/70 text-teal-900 dark:text-teal-200 font-semibold'
                                  : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleCreateViewCompany(c.name)}
                                className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300"
                              />
                              {c.name}
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          Allowed Utilities ({createUserDraft.allowedUtilities.length === 0 ? 'All' : 'Custom'})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setCreateUserDraft((prev) => ({
                              ...prev,
                              allowedUtilities: [],
                            }))
                          }
                          className="text-[11px] font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                        >
                          All Utilities
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                        {utilities.map((u) => {
                          const raw = createUserDraft.allowedUtilities;
                          const checked =
                            raw.length === 0
                              ? true
                              : raw[0] !== '__none__' && raw.includes(u.id);
                          return (
                            <label
                              key={u.id}
                              className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] rounded border cursor-pointer ${
                                checked
                                  ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/70 text-teal-900 dark:text-teal-200 font-semibold'
                                  : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleCreateAllowedUtility(u.id)}
                                className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300"
                              />
                              {u.name}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={creatingUser}
                    onClick={() => {
                      handleResetCreateUserForm();
                      setShowCreateUserForm(false);
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {creatingUser ? 'Creating User...' : 'Create & Activate User'}
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {sortedUsers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No registered users yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {sortedUsers.map((u) => {
                const isSelf = u.uid === user?.uid;
                const isBusy = busyUid === u.uid;
                const statusMeta = STATUS_LABELS[u.status];

                return (
                  <div
                    key={u.uid}
                    className={`p-5 sm:p-6 transition-colors ${
                      u.status === 'pending' ? 'bg-amber-50/40 dark:bg-amber-950/30' : 'bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            {u.name}
                          </span>
                          {isSelf && (
                            <span className="text-xs font-medium text-teal-700 dark:text-teal-300">
                              (You)
                            </span>
                          )}
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className={`text-xs ${statusMeta.className}`}>
                            {statusMeta.text}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span>{u.email}</span>
                          {u.organization && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-teal-800 dark:text-teal-200">
                                {u.organization}
                              </span>
                            </>
                          )}
                          {(u.designation || u.department) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {[u.designation, u.department].filter(Boolean).join(' / ')}
                              </span>
                            </>
                          )}
                          {u.employeeId && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num">ID: {u.employeeId}</span>
                            </>
                          )}
                          {u.phone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{u.phone}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>
                            Registered: {formatDateTime(u.createdAt?.toDate())}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {u.status === 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleMailPanel(u)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                              expandedMailUids[u.uid]
                                ? 'bg-teal-800 border-teal-800 text-white'
                                : u.dailyMailEnabled
                                ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/70 text-teal-900 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50'
                                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            <Mail className="w-3.5 h-3.5" />
                            {u.dailyMailEnabled
                              ? `Mail: ${u.dailyMailTime || '08:30'}`
                              : 'Daily Mail'}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenUserProfileEditor(u)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                            editingProfileUid === u.uid
                              ? 'bg-slate-900 dark:bg-slate-800 border-slate-900 dark:border-slate-700 text-white'
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          {editingProfileUid === u.uid ? 'Close Info' : 'Edit Info'}
                        </button>

                        <div className="flex items-center gap-2">
                          <label
                            htmlFor={`role-${u.uid}`}
                            className="text-xs text-slate-600 dark:text-slate-400"
                          >
                            Role:
                          </label>
                          <select
                            id={`role-${u.uid}`}
                            value={u.role}
                            disabled={isSelf || isBusy}
                            onChange={(e) => {
                              const nextRole = e.target.value as UserRole;
                              const updates: Partial<
                                Pick<
                                  UserProfile,
                                  'role' | 'viewCompanies' | 'emailVerificationBypassed'
                                >
                              > = {
                                role: nextRole,
                                ...(u.status === 'approved' && !u.emailVerificationBypassed
                                  ? { emailVerificationBypassed: true }
                                  : {}),
                              };
                              if (nextRole === 'entry' && u.companies.length > 0) {
                                updates.viewCompanies = Array.from(
                                  new Set([...u.viewCompanies, ...u.companies])
                                );
                              }
                              void updateUserRecord(
                                u,
                                updates,
                                `Changed ${u.name}'s role to ${ROLE_LABELS[nextRole]}.`
                              );
                            }}
                            className="px-3 py-1.5 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100 disabled:text-slate-500"
                          >
                            <option value="admin">Admin</option>
                            <option value="entry">Operation</option>
                            <option value="viewer">Viewer</option>
                          </select>
                        </div>

                        {u.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={isSelf || isBusy}
                            onClick={() =>
                              void updateUserRecord(
                                u,
                                { status: 'approved', emailVerificationBypassed: true },
                                `Approved ${u.name} (ready to sign in without email verification).`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-teal-700 text-white text-xs font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                        )}

                        {u.status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={isSelf || isBusy}
                            onClick={() =>
                              void updateUserRecord(
                                u,
                                { status: 'rejected' },
                                `Rejected ${u.name}.`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700/70 text-rose-700 dark:text-rose-300 text-xs font-semibold rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}
                      </div>
                    </div>

                    {editingProfileUid === u.uid && (
                      <div className="mt-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-3">
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Edit User Profile Information (Email locked: {u.email})
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Full Name
                            </label>
                            <input
                              type="text"
                              value={userProfileDraft.name}
                              onChange={(e) =>
                                setUserProfileDraft((prev) => ({
                                  ...prev,
                                  name: e.target.value,
                                }))
                              }
                              maxLength={100}
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Organization / Company
                            </label>
                            <select
                              value={userProfileDraft.organizationSelect}
                              onChange={(e) =>
                                setUserProfileDraft((prev) => ({
                                  ...prev,
                                  organizationSelect: e.target.value,
                                }))
                              }
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            >
                              <option value="">Not assigned</option>
                              {companies.map((c) => (
                                <option key={c.id} value={c.name}>
                                  {c.name}
                                </option>
                              ))}
                              <option value="__other__">Other / Custom</option>
                            </select>
                          </div>

                          {userProfileDraft.organizationSelect === '__other__' && (
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                                Custom Organization
                              </label>
                              <input
                                type="text"
                                value={userProfileDraft.customOrganization}
                                onChange={(e) =>
                                  setUserProfileDraft((prev) => ({
                                    ...prev,
                                    customOrganization: e.target.value,
                                  }))
                                }
                                maxLength={100}
                                className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                              />
                            </div>
                          )}

                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Department
                            </label>
                            <input
                              type="text"
                              value={userProfileDraft.department}
                              onChange={(e) =>
                                setUserProfileDraft((prev) => ({
                                  ...prev,
                                  department: e.target.value,
                                }))
                              }
                              maxLength={80}
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Designation
                            </label>
                            <input
                              type="text"
                              value={userProfileDraft.designation}
                              onChange={(e) =>
                                setUserProfileDraft((prev) => ({
                                  ...prev,
                                  designation: e.target.value,
                                }))
                              }
                              maxLength={80}
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Employee ID
                            </label>
                            <input
                              type="text"
                              value={userProfileDraft.employeeId}
                              onChange={(e) =>
                                setUserProfileDraft((prev) => ({
                                  ...prev,
                                  employeeId: e.target.value,
                                }))
                              }
                              maxLength={40}
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                              Phone Number
                            </label>
                            <input
                              type="text"
                              value={userProfileDraft.phone}
                              onChange={(e) =>
                                setUserProfileDraft((prev) => ({
                                  ...prev,
                                  phone: e.target.value,
                                }))
                              }
                              maxLength={30}
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          </div>
                        </div>

                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingProfileUid(null)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveUserProfileDetails(u)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-teal-700 text-white text-xs font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {isBusy ? 'Saving...' : 'Save Info'}
                          </button>
                        </div>
                      </div>
                    )}

                    {isSelf && (
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                        You cannot demote or reject your own administrator account.
                      </p>
                    )}

                    {u.role === 'admin' && !isSelf && (
                      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                        Administrators can enter and view utility records across all factories.
                      </p>
                    )}

                    {u.status === 'approved' && (() => {
                      const mailOpen = Boolean(expandedMailUids[u.uid]);
                      const mailDraft = mailDrafts[u.uid] || {
                        enabled: Boolean(u.dailyMailEnabled),
                        email: (u.dailyMailEmail || u.email || '').trim(),
                        time: u.dailyMailTime || '08:30',
                      };
                      const sentToday = u.lastDailyMailSentDate === todayISO;

                      return (
                        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/70">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-400">
                              <Mail
                                className={`w-3.5 h-3.5 ${
                                  u.dailyMailEnabled ? 'text-teal-700 dark:text-teal-300' : 'text-slate-400'
                                }`}
                              />
                              {u.dailyMailEnabled ? (
                                <>
                                  <span className="font-semibold text-teal-800 dark:text-teal-200 tabular-nums">
                                    Daily Push: {u.dailyMailTime || '08:30'}
                                  </span>
                                  <span className="text-slate-300" aria-hidden="true">
                                    →
                                  </span>
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {u.dailyMailEmail || u.email}
                                  </span>
                                  {sentToday && (
                                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Sent today
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400">
                                  Daily push email: <strong className="font-medium text-slate-700 dark:text-slate-300">Off</strong>
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleToggleMailPanel(u)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:text-teal-900 dark:hover:text-teal-200 cursor-pointer"
                            >
                              <Clock className="w-3.5 h-3.5" />
                              {mailOpen ? 'Hide Mail Schedule' : 'Configure Daily Mail'}
                              {mailOpen ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          <AnimatePresence initial={false}>
                            {mailOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                                className="mt-3 p-4 rounded-xl bg-teal-50/40 dark:bg-teal-950/30 border border-teal-200/80 space-y-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={mailDraft.enabled}
                                      disabled={isBusy}
                                      onChange={(e) =>
                                        setMailDrafts((prev) => ({
                                          ...prev,
                                          [u.uid]: {
                                            ...mailDraft,
                                            enabled: e.target.checked,
                                          },
                                        }))
                                      }
                                      className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300 focus:ring-teal-600"
                                    />
                                    <span>Enable Daily Push Executive Brief</span>
                                  </label>

                                  {u.lastDailyMailSentDate && (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                      Last sent: {u.lastDailyMailSentDate}
                                    </span>
                                  )}
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                                  <div className="sm:col-span-6">
                                    <div className="flex items-center justify-between mb-1">
                                      <label
                                        htmlFor={`mail-email-${u.uid}`}
                                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
                                      >
                                        Designated Email Address
                                      </label>
                                      {mailDraft.email !== u.email && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setMailDrafts((prev) => ({
                                              ...prev,
                                              [u.uid]: {
                                                ...mailDraft,
                                                email: u.email,
                                              },
                                            }))
                                          }
                                          className="text-[11px] font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                                        >
                                          Use login email
                                        </button>
                                      )}
                                    </div>
                                    <input
                                      id={`mail-email-${u.uid}`}
                                      type="email"
                                      value={mailDraft.email}
                                      disabled={isBusy}
                                      onChange={(e) =>
                                        setMailDrafts((prev) => ({
                                          ...prev,
                                          [u.uid]: {
                                            ...mailDraft,
                                            email: e.target.value,
                                          },
                                        }))
                                      }
                                      placeholder={u.email}
                                      className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                                    />
                                  </div>

                                  <div className="sm:col-span-3">
                                    <label
                                      htmlFor={`mail-time-${u.uid}`}
                                      className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                                    >
                                      Daily Delivery Time
                                    </label>
                                    <input
                                      id={`mail-time-${u.uid}`}
                                      type="time"
                                      value={mailDraft.time}
                                      disabled={isBusy}
                                      onChange={(e) =>
                                        setMailDrafts((prev) => ({
                                          ...prev,
                                          [u.uid]: {
                                            ...mailDraft,
                                            time: e.target.value,
                                          },
                                        }))
                                      }
                                      className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                                    />
                                  </div>

                                  <div className="sm:col-span-3 flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedMailUids((prev) => ({
                                          ...prev,
                                          [u.uid]: false,
                                        }))
                                      }
                                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleSaveUserDailyMail(u)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-teal-700 text-white text-xs font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                                    >
                                      <Save className="w-3.5 h-3.5" />
                                      {isBusy ? 'Saving...' : 'Save Schedule'}
                                    </button>
                                  </div>
                                </div>

                                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                                  Each daily brief is automatically scoped to {u.name}&apos;s assigned factories ({u.role === 'admin' ? 'All Factories' : u.viewCompanies.length > 0 ? u.viewCompanies.join(', ') : 'None assigned'}) and includes yesterday&apos;s spend, operating hours, burn rate, and data validation alerts.
                                </p>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })()}

                    {(u.role === 'entry' || u.role === 'viewer') && (() => {
                      const isExpanded =
                        expandedUserUids[u.uid] ?? u.status === 'pending';
                      const rawAllowed = u.allowedUtilities || [];
                      const isNoneSelected =
                        rawAllowed.length === 1 && rawAllowed[0] === '__none__';
                      const allowedUtilCount =
                        rawAllowed.length === 0
                          ? null
                          : rawAllowed.filter((id) => id !== '__none__').length;

                      return (
                        <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-800/80">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                              {u.role === 'entry' && (
                                <>
                                  <span>
                                    <span className="text-slate-400">Entry:</span>{' '}
                                    <span className="font-medium text-slate-800 dark:text-slate-200">
                                      {u.companies.length > 0
                                        ? u.companies.join(', ')
                                        : 'None'}
                                    </span>
                                  </span>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                </>
                              )}
                              <span
                                className={
                                  isNoneSelected
                                    ? 'text-amber-800 dark:text-amber-200 font-semibold'
                                    : 'text-slate-600 dark:text-slate-400'
                                }
                              >
                                <span className="text-slate-400 font-normal">Utilities:</span>{' '}
                                <span className="font-medium">
                                  {allowedUtilCount === null
                                    ? 'All'
                                    : isNoneSelected || allowedUtilCount === 0
                                    ? 'None'
                                    : `${formatNumber(allowedUtilCount, 0)} selected`}
                                </span>
                              </span>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span
                                className={
                                  u.status === 'approved' &&
                                  u.viewCompanies.length === 0
                                    ? 'text-amber-800 dark:text-amber-200 font-semibold'
                                    : 'text-slate-600 dark:text-slate-400'
                                }
                              >
                                <span className="text-slate-400 font-normal">View:</span>{' '}
                                <span className="font-medium">
                                  {u.viewCompanies.length > 0
                                    ? u.viewCompanies.join(', ')
                                    : 'None'}
                                </span>
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setExpandedUserUids((prev) => ({
                                  ...prev,
                                  [u.uid]: !isExpanded,
                                }))
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 rounded-lg cursor-pointer shrink-0"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              {isExpanded
                                ? 'Hide Access'
                                : 'Access & Equipment'}
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="mt-4 space-y-4">
                        {u.role === 'entry' && (
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                  Entry Factories (Can Add, Edit & Delete Data)
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Only checked factories appear in this user's Daily Operation form.
                                </div>
                              </div>
                              {companies.length > 0 && (
                                <div className="flex items-center gap-2 text-xs">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleSetEntryCompanies(
                                        u,
                                        companies.map((c) => c.name),
                                        'Enabled entry for all factories'
                                      )
                                    }
                                    className="text-teal-700 dark:text-teal-300 hover:underline font-medium cursor-pointer disabled:opacity-50"
                                  >
                                    Select All
                                  </button>
                                  <span className="text-slate-300">·</span>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void updateUserRecord(
                                        u,
                                        { companies: [] },
                                        `Cleared entry factories for ${u.name}.`
                                      )
                                    }
                                    className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50"
                                  >
                                    Clear
                                  </button>
                                </div>
                              )}
                            </div>

                            {companies.length === 0 ? (
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                No factories available. Add factories in the Companies tab first.
                              </p>
                            ) : (
                              <div className="flex flex-wrap gap-2.5">
                                {companies.map((c) => {
                                  const checked = u.companies.includes(c.name);
                                  return (
                                    <label
                                      key={`entry-${c.id}`}
                                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm cursor-pointer transition-colors ${
                                        checked
                                          ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/70 text-teal-900 dark:text-teal-200 font-medium'
                                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={isBusy}
                                        onChange={() =>
                                          void handleToggleEntryCompany(u, c.name)
                                        }
                                        className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300 focus:ring-teal-600"
                                      />
                                      <span>{c.name}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            )}

                            {u.companies.length > 0 && (
                              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/70 space-y-2">
                                <div>
                                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                    Plant Equipment &amp; Grid Setup (Boilers · Diesel/Gas Gen · Solar · PDB/DESCO/REB)
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    Define equipment counts &amp; power providers for this user&apos;s assigned factories.
                                  </div>
                                </div>

                                <div className="space-y-2">
                                  {u.companies.map((compName) => {
                                    const compObj = companies.find(
                                      (c) => c.name === compName
                                    );
                                    if (!compObj) return null;
                                    const scopeKey = `user-${u.uid}`;
                                    const isOpen =
                                      openEquipKey === `${scopeKey}::${compObj.id}`;
                                    return (
                                      <div
                                        key={`user-equip-${u.uid}-${compObj.id}`}
                                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="min-w-0">
                                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                              {compObj.name}
                                            </span>
                                            <span className="text-slate-300 mx-2">·</span>
                                            <span className="text-xs text-slate-600 dark:text-slate-400">
                                              {formatEquipmentSummary(compObj)}
                                            </span>
                                          </div>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleOpenEquipmentEditor(
                                                scopeKey,
                                                compObj
                                              )
                                            }
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 rounded-md cursor-pointer shrink-0"
                                          >
                                            <SlidersHorizontal className="w-3.5 h-3.5" />
                                            {isOpen ? 'Hide Setup' : 'Configure Equipment'}
                                          </button>
                                        </div>
                                        {isOpen && renderEquipmentEditor(compObj)}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {utilities.length > 0 && (
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800/70">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                  Allowed Utilities (Dashboard{u.role === 'entry' ? ' & Entry Form' : ''})
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Only checked utilities are visible to this user. (All checked by default.)
                                </div>
                              </div>
                              <div className="flex items-center gap-2 text-xs">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSetAllowedUtilities(
                                      u,
                                      [],
                                      'Enabled all utilities'
                                    )
                                  }
                                  className="text-teal-700 dark:text-teal-300 hover:underline font-medium cursor-pointer disabled:opacity-50"
                                >
                                  Select All
                                </button>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSetAllowedUtilities(
                                      u,
                                      ['__none__'],
                                      'Hidden all utilities'
                                    )
                                  }
                                  className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  Clear (None)
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {utilities.map((util) => {
                                const raw = u.allowedUtilities || [];
                                const isAll = raw.length === 0;
                                const checked = isAll || raw.includes(util.id);
                                return (
                                  <label
                                    key={`util-${u.uid}-${util.id}`}
                                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                      checked
                                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700/70 text-emerald-950 dark:text-emerald-200 font-medium'
                                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={isBusy}
                                      onChange={() =>
                                        void handleToggleAllowedUtility(u, util.id)
                                      }
                                      className="rounded border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-300 focus:ring-teal-600"
                                    />
                                    <span
                                      className="w-2 h-2 rounded-sm shrink-0"
                                      style={{ backgroundColor: util.color }}
                                    />
                                    <span>
                                      {util.name} ({util.unit})
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <div>
                              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                View Factories (Dashboard, Analytics & Reports)
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Controls which factories this user can inspect on the Dashboard.
                              </div>
                            </div>
                            {companies.length > 0 && (
                              <div className="flex items-center gap-2 text-xs">
                                {u.role === 'entry' && u.companies.length > 0 && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleSetViewCompanies(
                                          u,
                                          [...u.companies],
                                          'Matched view factories to entry factories'
                                        )
                                      }
                                      className="text-indigo-700 dark:text-indigo-300 hover:underline font-medium cursor-pointer disabled:opacity-50"
                                    >
                                      Same as Entry
                                    </button>
                                    <span className="text-slate-300">·</span>
                                  </>
                                )}
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSetViewCompanies(
                                      u,
                                      companies.map((c) => c.name),
                                      'Enabled view access for all factories'
                                    )
                                  }
                                  className="text-teal-700 dark:text-teal-300 hover:underline font-medium cursor-pointer disabled:opacity-50"
                                >
                                  Select All
                                </button>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSetViewCompanies(
                                      u,
                                      [],
                                      'Cleared view factories'
                                    )
                                  }
                                  className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  Clear
                                </button>
                              </div>
                            )}
                          </div>

                          {companies.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              No factories available. Add factories in the Companies tab first.
                            </p>
                          ) : (
                            <div className="flex flex-wrap gap-2.5">
                              {companies.map((c) => {
                                const checked = u.viewCompanies.includes(c.name);
                                return (
                                  <label
                                    key={`view-${c.id}`}
                                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm cursor-pointer transition-colors ${
                                      checked
                                        ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700/70 text-indigo-950 dark:text-indigo-200 font-medium'
                                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={isBusy}
                                      onChange={() =>
                                        void handleToggleViewCompany(u, c.name)
                                      }
                                      className="rounded border-slate-300 dark:border-slate-700 text-indigo-700 dark:text-indigo-300 focus:ring-indigo-600"
                                    />
                                    <span>{c.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}

                          {u.status === 'approved' && u.viewCompanies.length === 0 && (
                            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                              No view factories assigned — this user&apos;s Dashboard will stay empty until at least one factory is checked above.
                            </p>
                          )}
                        </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </motion.div>
      )}

      {/* TAB 2: COMPANIES */}
      {activeTab === 'companies' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Manage Companies
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add, rename, or remove companies in your group.
              </p>
            </div>

            {companies.length === 0 && (
              <button
                type="button"
                disabled={companyBusy}
                onClick={() => void handleSeedDefaults('companies')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Seed Default Companies
              </button>
            )}
          </div>

          <form
            onSubmit={handleAddCompany}
            className="p-5 sm:p-6 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3"
          >
            <input
              type="text"
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
              placeholder="Enter new company name (e.g. Company D)"
              maxLength={100}
              required
              className="flex-1 px-3.5 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <button
              type="submit"
              disabled={companyBusy}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Company
            </button>
          </form>

          {companies.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No companies configured yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {companies.map((c, cIdx) => {
                const compScopeKey = 'company-tab';
                const isEquipOpen = openEquipKey === `${compScopeKey}::${c.id}`;
                const isSpecsOpen = openSpecsCompanyId === c.id;
                return (
                  <div key={c.id} className="px-5 sm:px-6 py-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      {editingCompanyId === c.id ? (
                        <div className="flex items-center gap-2 flex-1 max-w-md">
                          <input
                            type="text"
                            value={editingCompanyName}
                            onChange={(e) => setEditingCompanyName(e.target.value)}
                            maxLength={100}
                            className="flex-1 px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                          />
                          <button
                            type="button"
                            disabled={companyBusy}
                            onClick={() => void handleSaveCompanyEdit(c.id)}
                            className="px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCompanyId(null)}
                            className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="flex flex-col items-center gap-0.5 pt-0.5 shrink-0">
                            <span className="text-[10px] font-mono-num font-semibold text-slate-400">
                              #{cIdx + 1}
                            </span>
                            <div className="inline-flex items-center border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-800/60">
                              <button
                                type="button"
                                disabled={companyBusy || cIdx === 0}
                                onClick={() => void handleMoveCompanyOrder(c.id, 'up')}
                                title="Move factory up"
                                aria-label={`Move ${c.name} up`}
                                className="p-0.5 text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={companyBusy || cIdx === companies.length - 1}
                                onClick={() => void handleMoveCompanyOrder(c.id, 'down')}
                                title="Move factory down"
                                aria-label={`Move ${c.name} down`}
                                className="p-0.5 text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {c.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1">
                                <Flame className="w-3 h-3 text-orange-500" />
                                <Zap className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                                <Sun className="w-3 h-3 text-amber-500" />
                                {formatEquipmentSummary(c)}
                              </span>
                            </div>
                          </div>
                        </div>
                      )}

                      {editingCompanyId !== c.id && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenSpecsCompanyId(null);
                              handleOpenEquipmentEditor(compScopeKey, c);
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded cursor-pointer ${
                              isEquipOpen
                                ? 'bg-teal-700 text-white'
                                : 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-900/50'
                            }`}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            Equipment Setup
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setOpenEquipKey(null);
                              setOpenSpecsCompanyId((prev) =>
                                prev === c.id ? null : c.id
                              );
                            }}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded cursor-pointer ${
                              isSpecsOpen
                                ? 'bg-sky-700 text-white'
                                : 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-900/50'
                            }`}
                          >
                            <Gauge className="w-3.5 h-3.5" />
                            Tech Specs &amp; Water
                          </button>

                          {confirmDeleteCompanyId === c.id ? (
                            <>
                              <button
                                type="button"
                                disabled={companyBusy}
                                onClick={() => void handleDeleteCompany(c.id)}
                                className="px-2.5 py-1 text-xs font-semibold bg-rose-600 text-white rounded hover:bg-rose-700 cursor-pointer disabled:opacity-60"
                              >
                                Confirm Delete &amp; Purge Data
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCompanyId(null)}
                                className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCompanyId(c.id);
                                  setEditingCompanyName(c.name);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCompanyId(c.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {isEquipOpen && renderEquipmentEditor(c)}
                    {isSpecsOpen && (
                      <OrganizationEquipmentSpecsPanel
                        company={c}
                        canEdit={true}
                        onClose={() => setOpenSpecsCompanyId(null)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {orphanedCompanyStats.length > 0 && (
            <div className="p-5 sm:p-6 bg-amber-50/70 dark:bg-amber-950/30 border-t border-amber-200 dark:border-amber-800/70 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-amber-950 dark:text-amber-200">
                  Legacy / Unlisted Factory Names in Historical Data
                </h3>
                <p className="text-xs text-amber-800 dark:text-amber-200 mt-0.5">
                  These removed or legacy names still exist in older database entries or permissions. Merge them into an active factory or permanently delete their historical data.
                </p>
              </div>
              <div className="space-y-2.5">
                {orphanedCompanyStats.map((item) => {
                  const selectedTarget =
                    migrateTargets[item.name] || companies[0]?.name || '';
                  const isConfirmingPurge = confirmPurgeOrphan === item.name;
                  return (
                    <div
                      key={item.name}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/70 rounded-lg px-4 py-3"
                    >
                      <div className="text-sm">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 ml-2 tabular-nums">
                          ({formatNumber(item.entryCount, 0)} entries)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {companies.length > 0 && (
                          <>
                            <span className="text-xs text-slate-500 dark:text-slate-400">Merge into:</span>
                            <select
                              value={selectedTarget}
                              onChange={(e) =>
                                setMigrateTargets((prev) => ({
                                  ...prev,
                                  [item.name]: e.target.value,
                                }))
                              }
                              aria-label={`Select target factory for ${item.name}`}
                              className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg"
                            >
                              {companies.map((c) => (
                                <option key={c.id} value={c.name}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={companyBusy}
                              onClick={() => void handleMergeOrphanedCompany(item.name)}
                              className="px-3 py-1.5 text-xs font-semibold bg-amber-700 text-white rounded-lg hover:bg-amber-800 disabled:opacity-60 cursor-pointer"
                            >
                              Migrate Entries
                            </button>
                          </>
                        )}
                        {isConfirmingPurge ? (
                          <>
                            <button
                              type="button"
                              disabled={companyBusy}
                              onClick={() => void handlePurgeOrphanedCompany(item.name)}
                              className="px-3 py-1.5 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                            >
                              Confirm Delete Data
                            </button>
                            <button
                              type="button"
                              disabled={companyBusy}
                              onClick={() => setConfirmPurgeOrphan(null)}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={companyBusy}
                            onClick={() => setConfirmPurgeOrphan(item.name)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700/70 text-rose-700 dark:text-rose-300 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-60 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete Data
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: UTILITIES */}
      {activeTab === 'utilities' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Manage Utilities
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Configure utility names, measurement units, and chart hex colors.
              </p>
            </div>

            {utilities.length === 0 && (
              <button
                type="button"
                disabled={utilBusy}
                onClick={() => void handleSeedDefaults('utilities')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Seed Default Utilities
              </button>
            )}
          </div>

          <form
            onSubmit={handleAddUtility}
            className="p-5 sm:p-6 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-4">
              <label
                htmlFor="util-name"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Utility Name
              </label>
              <input
                id="util-name"
                type="text"
                value={newUtilName}
                onChange={(e) => setNewUtilName(e.target.value)}
                placeholder="e.g. Solar Power"
                maxLength={80}
                required
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="util-unit"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Unit
              </label>
              <input
                id="util-unit"
                type="text"
                value={newUtilUnit}
                onChange={(e) => setNewUtilUnit(e.target.value)}
                placeholder="e.g. kWh / Liters"
                maxLength={30}
                required
                className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="util-color"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Chart Color (Hex)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={/^#[0-9A-Fa-f]{6}$/.test(newUtilColor) ? newUtilColor : '#0F766E'}
                  onChange={(e) => setNewUtilColor(e.target.value.toUpperCase())}
                  aria-label="Pick chart color"
                  className="w-10 h-9 p-0.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded cursor-pointer shrink-0"
                />
                <input
                  id="util-color"
                  type="text"
                  value={newUtilColor}
                  onChange={(e) => setNewUtilColor(e.target.value)}
                  maxLength={7}
                  required
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={utilBusy}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add
              </button>
            </div>
          </form>

          {utilities.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No utilities configured yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4 w-24">Order</th>
                    <th className="py-3 px-5">Utility Name</th>
                    <th className="py-3 px-4">Unit</th>
                    <th className="py-3 px-4">Chart Color</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {utilities.map((u, uIdx) => {
                    const isEditing = editingUtilId === u.id;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-[11px] font-mono-num font-semibold text-slate-400 w-5">
                              #{uIdx + 1}
                            </span>
                            <div className="inline-flex items-center border border-slate-200 dark:border-slate-800 rounded bg-slate-50 dark:bg-slate-800/60">
                              <button
                                type="button"
                                disabled={utilBusy || uIdx === 0}
                                onClick={() => void handleMoveUtilityOrder(u.id, 'up')}
                                title="Move utility up"
                                aria-label={`Move ${u.name} up`}
                                className="p-0.5 text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={utilBusy || uIdx === utilities.length - 1}
                                onClick={() => void handleMoveUtilityOrder(u.id, 'down')}
                                title="Move utility down"
                                aria-label={`Move ${u.name} down`}
                                className="p-0.5 text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-5">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editUtilName}
                              onChange={(e) => setEditUtilName(e.target.value)}
                              maxLength={80}
                              className="w-full max-w-[180px] px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          ) : (
                            <div className="flex items-center gap-2.5 font-semibold text-slate-900 dark:text-slate-100">
                              <span
                                className="w-3.5 h-3.5 rounded-sm shrink-0"
                                style={{ backgroundColor: u.color }}
                              />
                              {u.name}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editUtilUnit}
                              onChange={(e) => setEditUtilUnit(e.target.value)}
                              maxLength={30}
                              className="w-full max-w-[120px] px-3 py-1.5 text-sm border border-slate-300 dark:border-slate-700 rounded-lg"
                            />
                          ) : (
                            u.unit
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="color"
                                value={
                                  /^#[0-9A-Fa-f]{6}$/.test(editUtilColor)
                                    ? editUtilColor
                                    : '#0F766E'
                                }
                                onChange={(e) =>
                                  setEditUtilColor(e.target.value.toUpperCase())
                                }
                                className="w-8 h-8 p-0.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded cursor-pointer"
                              />
                              <input
                                type="text"
                                value={editUtilColor}
                                onChange={(e) => setEditUtilColor(e.target.value)}
                                maxLength={7}
                                className="w-24 px-2.5 py-1.5 text-xs font-mono-num border border-slate-300 dark:border-slate-700 rounded-lg"
                              />
                            </div>
                          ) : (
                            <span className="font-mono-num text-xs text-slate-600 dark:text-slate-400">
                              {u.color}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={utilBusy}
                                onClick={() => void handleSaveUtilEdit(u.id)}
                                className="px-3 py-1 text-xs font-semibold bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingUtilId(null)}
                                className="px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : confirmDeleteUtilId === u.id ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={utilBusy}
                                onClick={() => void handleDeleteUtility(u.id)}
                                className="px-2.5 py-1 text-xs font-semibold bg-rose-600 text-white rounded hover:bg-rose-700 cursor-pointer disabled:opacity-60"
                              >
                                {(() => {
                                  const count = utilityEntryCountMap.get(u.id) || 0;
                                  return count > 0
                                    ? `Confirm Delete & Purge (${formatNumber(count, 0)} entries)`
                                    : 'Confirm Delete';
                                })()}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUtilId(null)}
                                className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUtilId(u.id);
                                  setEditUtilName(u.name);
                                  setEditUtilUnit(u.unit);
                                  setEditUtilColor(u.color);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 rounded cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUtilId(u.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: GOOGLE SHEETS */}
      {activeTab === 'sheets' && (
        <div className="space-y-6">
          {/* Active Spreadsheet Status */}
          {sheetsConfig ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row xl:items-start justify-between gap-5">
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {sheetsConfig.spreadsheetTitle}
                    </h3>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      Tab: {sheetsConfig.sheetName}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        !sheetsConfig.webhookUrl?.trim()
                          ? 'text-amber-700 dark:text-amber-300'
                          : sheetsConfig.autoSyncEnabled === false
                          ? 'text-slate-500 dark:text-slate-400'
                          : autoSyncState.status === 'error'
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {!sheetsConfig.webhookUrl?.trim()
                        ? 'Apps Script URL Needed'
                        : sheetsConfig.autoSyncEnabled === false
                        ? 'Apps Script (Auto-Push Paused)'
                        : 'Auto-Push on Save Active (Apps Script)'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 tabular-nums">
                    <span>
                      Last Activity:{' '}
                      {formatDateTime(
                        autoSyncState.lastSyncedAt || sheetsConfig.lastSyncedAt?.toDate()
                      )}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {formatNumber(sheetsConfig.lastSyncedCount, 0)} records
                    </span>
                    {(autoSyncState.lastResultText || sheetsConfig.lastSyncSummary) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {autoSyncState.lastResultText || sheetsConfig.lastSyncSummary}
                        </span>
                      </>
                    )}
                  </div>

                  {/* One-Way Push Control Strip */}
                  <div className="pt-1 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={togglingAutoSync || sheetsBusy || importingSheets}
                      onClick={() =>
                        void handleToggleAutoSyncClick(sheetsConfig.autoSyncEnabled === false)
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                        sheetsConfig.autoSyncEnabled === false
                          ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                      }`}
                    >
                      {sheetsConfig.autoSyncEnabled === false ? (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          Enable Auto-Push on Save
                        </>
                      ) : (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          Auto-Push On (Pause)
                        </>
                      )}
                    </button>

                    {sheetsConfig.webhookUrl?.trim() && (
                      <button
                        type="button"
                        disabled={testingScript || sheetsBusy || importingSheets}
                        onClick={() => void handleTestAppsScriptConnection()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 disabled:opacity-60 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                        {testingScript ? 'Testing...' : 'Test Connection'}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={sheetsBusy || importingSheets}
                      onClick={() =>
                        editingSheetConnection
                          ? setEditingSheetConnection(false)
                          : openEditSheetConnection()
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 disabled:opacity-60 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {editingSheetConnection
                        ? 'Close URL Editor'
                        : sheetsConfig.webhookUrl?.trim()
                        ? 'Edit URL'
                        : 'Configure URL'}
                    </button>
                  </div>

                  {autoSyncState.status === 'error' && autoSyncState.lastResultText && (
                    <div className="mt-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-900 dark:text-rose-200 space-y-1.5">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-rose-700 dark:text-rose-300 shrink-0" />
                        <span>Last Google Sheets Push Error</span>
                      </div>
                      <p className="leading-relaxed text-rose-800 dark:text-rose-200">{autoSyncState.lastResultText}</p>
                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        {sheetsConfig.webhookUrl?.trim() && (
                          <button
                            type="button"
                            onClick={() => void handleTestAppsScriptConnection()}
                            className="font-semibold text-rose-900 dark:text-rose-200 underline cursor-pointer"
                          >
                            Test Connection
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowAppsScriptUpgrade(true)}
                          className="font-semibold text-rose-900 dark:text-rose-200 underline cursor-pointer"
                        >
                          View v8 Apps Script Code
                        </button>
                      </div>
                    </div>
                  )}

                  {scriptPingResult && scriptPingResult.version > 0 && scriptPingResult.version < 8 && (
                    <div className="mt-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Detected Apps Script v{scriptPingResult.version}. Update to v8 and deploy a New version for multi-user scoped Sheets push, atomic lock protection, and sheet ID fallback.
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAppsScriptUpgrade(true)}
                        className="font-semibold underline cursor-pointer"
                      >
                        Show v8 Code
                      </button>
                    </div>
                  )}

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                    One-way Push automatically sends form saves (including entries from approved operators) to Google Sheets (<span className="font-mono-num">Executive_Summary</span>, <span className="font-mono-num">Factory - YYYY</span> report tabs, and <span className="font-mono-num">Master_Backup</span>). Data in Google Sheets never overwrites the app automatically unless an Administrator explicitly clicks <strong>Restore from Sheet</strong>.
                  </p>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowAppsScriptUpgrade((prev) => !prev)}
                      className="text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                    >
                      {showAppsScriptUpgrade
                        ? 'Hide Formatted Report Apps Script Code'
                        : 'View / Update Apps Script Code (v8: Scoped Multi-User Push + Atomic Backup + Admin Restore)'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {sheetsConfig.spreadsheetUrl && (
                    <a
                      href={sheetsConfig.spreadsheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Sheet
                    </a>
                  )}

                  <button
                    type="button"
                    disabled={sheetsBusy || importingSheets}
                    onClick={async () => {
                      if (!sheetsConfig.webhookUrl?.trim()) {
                        openEditSheetConnection();
                        setToast({
                          type: 'error',
                          text: 'Paste your Apps Script Web App URL below to enable Google Sheets Push.',
                        });
                        return;
                      }
                      await handleSyncAppsScriptNow();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        sheetsBusy || autoSyncState.status === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    {sheetsBusy || autoSyncState.status === 'syncing'
                      ? 'Pushing...'
                      : `Push to Sheet (${formatNumber(entries.length + generationEntries.length, 0)})`}
                  </button>

                  <button
                    type="button"
                    disabled={sheetsBusy || importingSheets}
                    onClick={() => setConfirmRestoreModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {importingSheets ? 'Restoring...' : 'Restore from Sheet'}
                  </button>

                  {confirmDisconnect ? (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={sheetsBusy || importingSheets}
                        onClick={() => void handleDisconnectSheet()}
                        className="px-3 py-2 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700 cursor-pointer"
                      >
                        Confirm Disconnect
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnect(false)}
                        className="px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                  )}
                </div>
              </div>

              {editingSheetConnection && (
                <form
                  onSubmit={handleSaveUpdatedSheetConnection}
                  className="p-5 sm:p-6 bg-amber-50/60 dark:bg-amber-950/30 border-b border-slate-200 dark:border-slate-800 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        Configure / Update Google Apps Script Web App URL
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Paste your <span className="font-mono-num">/exec</span> Web App URL (deployed with <em>Execute as: Me</em> and <em>Who has access: Anyone</em>). Saving will immediately test and sync all backup tabs.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingSheetConnection(false)}
                      className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Apps Script Web App URL (/exec) *
                      </label>
                      <input
                        type="url"
                        value={editWebhookUrl}
                        onChange={(e) => setEditWebhookUrl(e.target.value)}
                        placeholder="https://script.google.com/macros/s/.../exec"
                        required
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Google Sheet URL (Recommended for standalone scripts)
                      </label>
                      <input
                        type="url"
                        value={editSheetUrl}
                        onChange={(e) => setEditSheetUrl(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/..."
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Display Title
                      </label>
                      <input
                        type="text"
                        value={editSheetTitle}
                        onChange={(e) => setEditSheetTitle(e.target.value)}
                        maxLength={150}
                        required
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Target Backup Tab
                      </label>
                      <input
                        type="text"
                        value={editSheetTab}
                        onChange={(e) => setEditSheetTab(e.target.value)}
                        maxLength={100}
                        required
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={sheetsBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {sheetsBusy ? 'Testing & Syncing...' : 'Save URL & Sync Backup Now'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAppsScriptUpgrade(true)}
                      className="px-3 py-2 text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                    >
                      View v8 Apps Script Code
                    </button>
                  </div>
                </form>
              )}

              {showAppsScriptUpgrade && (
                <div className="p-5 sm:p-6 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        Formatted Factory × Year Executive Report Apps Script (v8)
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Includes lock protection for concurrent saves, scoped multi-user merge support for Master_Backup &amp; Executive_Summary, explicit JSON error reporting, bound or Sheet-ID workbook resolution, 1-row-per-day Factory × Year reports, and workbook read support for Admin Restore. After pasting, click Deploy → Manage deployments → Edit → New version (Who has access: Anyone) → Deploy.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyAppsScript()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                    >
                      {copiedScript ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy Script
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-slate-100 text-xs font-mono-num overflow-x-auto max-h-64 leading-relaxed">
                    {APPS_SCRIPT_TEMPLATE}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Recommended: Automatic Push via Google Apps Script */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Automatic One-Way Push via Google Apps Script
                    </h2>
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Recommended · Live-Formula Factory × Year Reports + Admin Restore (v8)
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Connect your Google Sheet for reliable one-way push: whenever a form is submitted or updated in the app, data automatically pushes into <span className="font-mono-num">Executive_Summary</span>, <span className="font-mono-num">Factory - YYYY</span> report tabs, and <span className="font-mono-num">Master_Backup</span>. An Administrator can recall/restore rows from Google Sheets back into the app whenever needed.
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Step 1: Paste this script into Extensions → Apps Script
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyAppsScript()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                      >
                        {copiedScript ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Script
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-slate-100 text-xs font-mono-num overflow-x-auto leading-relaxed">
                      {APPS_SCRIPT_TEMPLATE}
                    </pre>
                    <ol className="text-xs text-slate-600 dark:text-slate-400 space-y-1 list-decimal list-inside">
                      <li>Open your Google Sheet and go to Extensions → Apps Script.</li>
                      <li>Replace the default code with the script above and Save.</li>
                      <li>
                        Click <strong>Deploy → New deployment</strong> → Select type <strong>Web app</strong> → Set <em>Execute as: Me</em> and <em>Who has access: Anyone</em> → Deploy and copy the <span className="font-mono-num">/exec</span> URL.
                      </li>
                    </ol>
                  </div>

                  <form onSubmit={handleConnectAppsScript} className="space-y-4">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Step 2: Connect Web App URL
                    </div>

                    <div>
                      <label
                        htmlFor="apps-script-url"
                        className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Apps Script Web App URL (/exec) *
                      </label>
                      <input
                        id="apps-script-url"
                        type="url"
                        value={appsScriptUrl}
                        onChange={(e) => setAppsScriptUrl(e.target.value)}
                        placeholder="https://script.google.com/macros/s/.../exec"
                        required
                        className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="apps-script-sheet-url"
                        className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Google Sheet URL (Optional, for quick open link)
                      </label>
                      <input
                        id="apps-script-sheet-url"
                        type="url"
                        value={appsScriptSheetUrl}
                        onChange={(e) => setAppsScriptSheetUrl(e.target.value)}
                        placeholder="https://docs.google.com/spreadsheets/d/..."
                        className="w-full px-3.5 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="apps-script-title"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Display Title
                        </label>
                        <input
                          id="apps-script-title"
                          type="text"
                          value={appsScriptTitle}
                          onChange={(e) => setAppsScriptTitle(e.target.value)}
                          maxLength={150}
                          required
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="apps-script-tab"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Target Tab Name
                        </label>
                        <input
                          id="apps-script-tab"
                          type="text"
                          value={appsScriptTab}
                          onChange={(e) => setAppsScriptTab(e.target.value)}
                          maxLength={100}
                          required
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={sheetsBusy}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                      {sheetsBusy ? 'Connecting & Pushing...' : 'Connect Sheet & Push Now'}
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {sheetsConfig && confirmRestoreModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-sheets-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Download className="w-5 h-5 text-teal-700 dark:text-teal-300" />
                <h3
                  id="restore-sheets-title"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
                  Restore Data from Google Sheets
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmRestoreModalOpen(false)}
                disabled={importingSheets}
                aria-label="Close dialog"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <p>
                Recall and restore missing or updated records from{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  &quot;{sheetsConfig.spreadsheetTitle}&quot;
                </span>{' '}
                back into the app database.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Reads <span className="font-mono-num">Master_Backup</span> and all{' '}
                <span className="font-mono-num">Factory - YYYY</span> tabs to add missing entries and update records that differ from the Sheet. Only Administrators can perform this restore action.
              </p>
            </div>

            <div className="px-5 py-4 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmRestoreModalOpen(false)}
                disabled={importingSheets}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRestoreFromSheet()}
                disabled={importingSheets}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
              >
                {importingSheets ? 'Restoring...' : 'Confirm & Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
