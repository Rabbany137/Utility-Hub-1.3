import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Flame,
  Mail,
  Monitor,
  Printer,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { APP_NAME } from '../config';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { Bar3DShape, type Bar3DShapeProps } from './Chart3D';
import {
  STANDALONE_MAIL_APPS_SCRIPT_TEMPLATE,
  isValidEmailAddress,
  sendReportViaAppsScript,
  testMailRelayWebhook,
} from '../services/dailyMail';
import { isValidAppsScriptUrl } from '../services/googleSheets';
import type { ActivePage } from '../types';
import {
  buildDailyReportEmailHtml,
  buildDailyReportPlainText,
  buildDailyReportSubject,
  buildExecutiveSummaryReport,
} from '../utils/dailyReportBuilder';
import {
  computeElectricityAnalytics,
  isElectricityUtility,
} from '../utils/electricityAnalytics';
import {
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  formatNumber,
  formatPercent,
  getDaysAgoISO,
  getMonthEndISO,
  getMonthStartISO,
  getTodayISO,
  shiftDaysISO,
} from '../utils/formatters';
import {
  loadUserPreferences,
  updateUserPreferences,
} from '../utils/userPreferences';

type ReportPreset = 'yesterday' | 'today' | '7d' | 'thisMonth' | 'custom';
type ReportTab = 'summary' | 'email';

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

interface DispatchTarget {
  uid?: string;
  name: string;
  email: string;
  scheduledTime?: string;
  organization?: string;
  companies: string[];
  allowedUtilities: string[];
}

export function ReportsPage({
  onNavigate,
}: {
  onNavigate?: (page: ActivePage) => void;
} = {}) {
  const {
    user,
    profile,
    dataLoading,
    allUsers,
    companies,
    utilities,
    entries,
    generationEntries,
    sheetsConfig,
    mailConfig,
    saveMailConfig,
    removeMailConfig,
    adminUpdateUser,
  } = useApp();

  const { isDark } = useTheme();
  const chartGridStroke = isDark ? '#33476b' : '#E2E8F0';
  const chartTickColor = isDark ? '#b8c7dc' : '#475569';
  const chartLabelColor = isDark ? '#f8fafc' : '#0F172A';
  const prefUid = user?.uid || profile?.uid || null;
  const isAdmin = profile?.role === 'admin';
  const todayISO = getTodayISO();
  const yesterdayISO = getDaysAgoISO(1);

  const [preset, setPreset] = useState<ReportPreset>('yesterday');
  const [customStart, setCustomStart] = useState<string>(() => getDaysAgoISO(6));
  const [customEnd, setCustomEnd] = useState<string>(() => getTodayISO());
  const [selectedCompany, setSelectedCompany] = useState<string>('ALL');
  const [activeTab, setActiveTab] = useState<ReportTab>('summary');
  const [gridChartMetric, setGridChartMetric] = useState<'kwh' | 'cost'>('kwh');

  const [selectedRecipientUid, setSelectedRecipientUid] = useState<string>('__custom__');
  const [customRecipientEmail, setCustomRecipientEmail] = useState<string>(
    () => profile?.dailyMailEmail || profile?.email || ''
  );
  const [customRecipientName, setCustomRecipientName] = useState<string>(
    () => profile?.name || 'Stakeholder'
  );

  const activeMailWebhookUrl =
    mailConfig?.webhookUrl && isValidAppsScriptUrl(mailConfig.webhookUrl)
      ? mailConfig.webhookUrl
      : sheetsConfig?.webhookUrl && isValidAppsScriptUrl(sheetsConfig.webhookUrl)
      ? sheetsConfig.webhookUrl
      : '';

  const hasAppsScriptWebhook = Boolean(activeMailWebhookUrl);
  const isUsingDedicatedMailRelay = Boolean(
    mailConfig?.webhookUrl && isValidAppsScriptUrl(mailConfig.webhookUrl)
  );

  const [showRelaySetup, setShowRelaySetup] = useState(false);
  const [relayUrlInput, setRelayUrlInput] = useState(() => mailConfig?.webhookUrl || '');
  const [relayLabelInput, setRelayLabelInput] = useState(
    () => mailConfig?.senderLabel || ''
  );
  const [savingRelay, setSavingRelay] = useState(false);
  const [copiedMailScript, setCopiedMailScript] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const [confirmDispatch, setConfirmDispatch] = useState<{
    mode: 'single' | 'batch';
    targets: DispatchTarget[];
  } | null>(null);
  const [sendingMail, setSendingMail] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (mailConfig?.webhookUrl) {
      setRelayUrlInput(mailConfig.webhookUrl);
      setRelayLabelInput(mailConfig.senderLabel || '');
    }
  }, [mailConfig]);

  const visibleCompanies = useMemo(() => {
    if (!profile) return [];
    if (profile.role === 'admin') {
      return companies.map((c) => c.name);
    }
    const allowedSet = new Set(profile.viewCompanies);
    return companies.filter((c) => allowedSet.has(c.name)).map((c) => c.name);
  }, [profile, companies]);

  const companyPrefHydratedRef = useRef<string | null>(null);
  useEffect(() => {
    if (dataLoading) return;
    if (companies.length > 0 && visibleCompanies.length === 0) return;
    const uidKey = prefUid || 'default';
    if (companyPrefHydratedRef.current !== uidKey) {
      companyPrefHydratedRef.current = uidKey;
      const saved = loadUserPreferences(prefUid).analyticsCompany;
      if (saved && (saved === 'ALL' || visibleCompanies.includes(saved))) {
        setSelectedCompany(saved);
        return;
      }
    }
    if (selectedCompany !== 'ALL' && !visibleCompanies.includes(selectedCompany)) {
      setSelectedCompany('ALL');
    }
  }, [visibleCompanies, selectedCompany, dataLoading, companies.length, prefUid]);

  useEffect(() => {
    const uidKey = prefUid || 'default';
    if (dataLoading || companyPrefHydratedRef.current !== uidKey) return;
    if (selectedCompany === 'ALL' || visibleCompanies.includes(selectedCompany)) {
      updateUserPreferences(prefUid, { analyticsCompany: selectedCompany });
    }
  }, [selectedCompany, visibleCompanies, dataLoading, prefUid]);

  useEffect(() => {
    const handleFactoryFocus = (e: Event) => {
      const target = (e as CustomEvent<string>).detail;
      if (target && (target === 'ALL' || visibleCompanies.includes(target))) {
        setSelectedCompany(target);
      }
    };
    window.addEventListener('utilityhub:factory-focus', handleFactoryFocus);
    return () => window.removeEventListener('utilityhub:factory-focus', handleFactoryFocus);
  }, [visibleCompanies]);

  const userAllowedUtilityIds = useMemo(() => {
    if (!profile || profile.role === 'admin') return undefined;
    return profile.allowedUtilities;
  }, [profile]);

  const dateBounds = useMemo(() => {
    if (preset === 'yesterday') {
      const comp = shiftDaysISO(yesterdayISO, -1);
      return {
        startDate: yesterdayISO,
        endDate: yesterdayISO,
        periodLabel: `Yesterday (${formatDate(yesterdayISO)})`,
        comparisonStart: comp,
        comparisonEnd: comp,
        comparisonLabel: formatDate(comp),
      };
    }
    if (preset === 'today') {
      return {
        startDate: todayISO,
        endDate: todayISO,
        periodLabel: `Today (${formatDate(todayISO)})`,
        comparisonStart: yesterdayISO,
        comparisonEnd: yesterdayISO,
        comparisonLabel: formatDate(yesterdayISO),
      };
    }
    if (preset === '7d') {
      const start = getDaysAgoISO(6);
      const compEnd = shiftDaysISO(start, -1);
      const compStart = shiftDaysISO(compEnd, -6);
      return {
        startDate: start,
        endDate: todayISO,
        periodLabel: 'Last 7 Days',
        comparisonStart: compStart,
        comparisonEnd: compEnd,
        comparisonLabel: `${formatDate(compStart)} – ${formatDate(compEnd)}`,
      };
    }
    if (preset === 'thisMonth') {
      const start = getMonthStartISO(0);
      const prevStart = getMonthStartISO(-1);
      const prevEnd = getMonthEndISO(-1);
      return {
        startDate: start,
        endDate: todayISO,
        periodLabel: 'Month to Date',
        comparisonStart: prevStart,
        comparisonEnd: prevEnd,
        comparisonLabel: `${formatDate(prevStart)} – ${formatDate(prevEnd)}`,
      };
    }
    const safeStart = customStart <= customEnd ? customStart : customEnd;
    const safeEnd = customEnd >= customStart ? customEnd : customStart;
    return {
      startDate: safeStart,
      endDate: safeEnd,
      periodLabel: `${formatDate(safeStart)} – ${formatDate(safeEnd)}`,
      comparisonStart: undefined,
      comparisonEnd: undefined,
      comparisonLabel: undefined,
    };
  }, [preset, todayISO, yesterdayISO, customStart, customEnd]);

  const scopeCompanies = useMemo(() => {
    if (selectedCompany !== 'ALL' && visibleCompanies.includes(selectedCompany)) {
      return [selectedCompany];
    }
    return visibleCompanies;
  }, [selectedCompany, visibleCompanies]);

  const report = useMemo(
    () =>
      buildExecutiveSummaryReport({
        entries,
        generationEntries,
        companies,
        utilities,
        startDate: dateBounds.startDate,
        endDate: dateBounds.endDate,
        periodLabel: dateBounds.periodLabel,
        comparisonStart: dateBounds.comparisonStart,
        comparisonEnd: dateBounds.comparisonEnd,
        comparisonLabel: dateBounds.comparisonLabel,
        scopeCompanies,
        allowedUtilityIds: userAllowedUtilityIds,
        todayISO,
      }),
    [
      entries,
      generationEntries,
      companies,
      utilities,
      dateBounds,
      scopeCompanies,
      userAllowedUtilityIds,
      todayISO,
    ]
  );

  const canViewElectricity = useMemo(() => {
    if (!userAllowedUtilityIds) return true;
    const allowedSet = new Set(userAllowedUtilityIds);
    return (
      allowedSet.has('electricity') ||
      utilities.some((u) => allowedSet.has(u.id) && isElectricityUtility(u))
    );
  }, [userAllowedUtilityIds, utilities]);

  const electricityAnalytics = useMemo(() => {
    if (!canViewElectricity) {
      return computeElectricityAnalytics({
        entries: [],
        generationEntries: [],
        companies,
        utilities,
        startDate: dateBounds.startDate,
        endDate: dateBounds.endDate,
        scopeCompanies: [],
        granularity: 'daily',
      });
    }
    return computeElectricityAnalytics({
      entries,
      generationEntries,
      companies,
      utilities,
      startDate: dateBounds.startDate,
      endDate: dateBounds.endDate,
      scopeCompanies,
      granularity: 'daily',
    });
  }, [
    canViewElectricity,
    entries,
    generationEntries,
    companies,
    utilities,
    dateBounds.startDate,
    dateBounds.endDate,
    scopeCompanies,
  ]);

  const approvedUsers = useMemo(
    () =>
      allUsers
        .filter((u) => u.status === 'approved')
        .sort((a, b) => {
          const ae = a.dailyMailEnabled ? 0 : 1;
          const be = b.dailyMailEnabled ? 0 : 1;
          if (ae !== be) return ae - be;
          return a.name.localeCompare(b.name);
        }),
    [allUsers]
  );

  const enabledDailyMailUsers = useMemo(
    () =>
      approvedUsers.filter(
        (u) => u.dailyMailEnabled && isValidEmailAddress(u.dailyMailEmail || u.email)
      ),
    [approvedUsers]
  );

  const dueDailyMailUsers = useMemo(
    () => enabledDailyMailUsers.filter((u) => u.lastDailyMailSentDate !== todayISO),
    [enabledDailyMailUsers, todayISO]
  );

  const selectedUserRecord = useMemo(() => {
    if (!isAdmin || selectedRecipientUid === '__custom__') return null;
    return approvedUsers.find((u) => u.uid === selectedRecipientUid) || null;
  }, [isAdmin, selectedRecipientUid, approvedUsers]);

  // Scoped preview report matching the selected recipient (if Admin picks a specific user)
  const previewReport = useMemo(() => {
    if (!selectedUserRecord) return report;
    const allCompNames = companies.map((c) => c.name);
    const userCompanies =
      selectedUserRecord.role === 'admin'
        ? allCompNames
        : selectedUserRecord.viewCompanies.filter((c) => allCompNames.includes(c));
    const finalScope =
      selectedCompany !== 'ALL' && userCompanies.includes(selectedCompany)
        ? [selectedCompany]
        : userCompanies.length > 0
        ? userCompanies
        : scopeCompanies;

    return buildExecutiveSummaryReport({
      entries,
      generationEntries,
      companies,
      utilities,
      startDate: dateBounds.startDate,
      endDate: dateBounds.endDate,
      periodLabel: dateBounds.periodLabel,
      comparisonStart: dateBounds.comparisonStart,
      comparisonEnd: dateBounds.comparisonEnd,
      comparisonLabel: dateBounds.comparisonLabel,
      scopeCompanies: finalScope,
      allowedUtilityIds:
        selectedUserRecord.role === 'admin'
          ? undefined
          : selectedUserRecord.allowedUtilities,
      todayISO,
    });
  }, [
    selectedUserRecord,
    report,
    companies,
    selectedCompany,
    scopeCompanies,
    entries,
    generationEntries,
    utilities,
    dateBounds,
    todayISO,
  ]);

  const effectiveRecipientEmail = useMemo(() => {
    if (selectedUserRecord) {
      return (selectedUserRecord.dailyMailEmail || selectedUserRecord.email).trim();
    }
    return customRecipientEmail.trim();
  }, [selectedUserRecord, customRecipientEmail]);

  const effectiveRecipientName = useMemo(() => {
    if (selectedUserRecord) return selectedUserRecord.name;
    return customRecipientName.trim() || profile?.name || 'Stakeholder';
  }, [selectedUserRecord, customRecipientName, profile?.name]);

  const emailSubject = useMemo(
    () => buildDailyReportSubject(previewReport, APP_NAME),
    [previewReport]
  );

  const emailHtml = useMemo(
    () =>
      buildDailyReportEmailHtml(previewReport, {
        recipientName: effectiveRecipientName,
        scheduledTime: selectedUserRecord?.dailyMailTime || undefined,
        organizationLabel: selectedUserRecord?.organization || profile?.organization,
      }),
    [
      previewReport,
      effectiveRecipientName,
      selectedUserRecord?.dailyMailTime,
      selectedUserRecord?.organization,
      profile?.organization,
    ]
  );

  const handleExportReportCSV = () => {
    const lines: string[] = [
      ['Executive Summary Report', report.periodLabel, `${report.startDate} to ${report.endDate}`].join(','),
      ['Total Spend (BDT)', report.totalCost.toFixed(2)].join(','),
      ['Daily Average (BDT)', report.dailyAvg.toFixed(2)].join(','),
      ['Asset Operating Hours', report.totalAssetHours.toFixed(1)].join(','),
      ['Data Quality Score (%)', report.validation.healthScorePct.toFixed(1)].join(','),
      '',
      ['Factory', 'Total Cost (BDT)', 'Share (%)', 'Active Days', 'Run Hours', 'Cost/Hr (BDT)', 'Steam (kg)', 'Generator (kWh)', 'Solar (kWh)', 'Audit Flags'].join(','),
      ...report.factoryRows.map((f) =>
        [
          `"${f.company.replace(/"/g, '""')}}`,
          f.totalCost.toFixed(2),
          f.sharePct.toFixed(1),
          f.activeDays,
          f.totalHours.toFixed(1),
          f.costPerHour !== null ? f.costPerHour.toFixed(2) : '',
          f.steamKg.toFixed(1),
          f.genKwh.toFixed(1),
          f.solarKwh.toFixed(1),
          f.flagCount,
        ].join(',')
      ),
      '',
      ['Utility', 'Consumption', 'Unit', 'Total Cost (BDT)', 'Share (%)', 'Avg Unit Cost (BDT)', 'Run Hours', 'Hourly Rate'].join(','),
      ...report.utilityRows.map((u) =>
        [
          `"${u.name.replace(/"/g, '""')}}`,
          u.consumption.toFixed(2),
          `"${u.unit}"`,
          u.cost.toFixed(2),
          u.sharePct.toFixed(1),
          u.avgUnitCost !== null ? u.avgUnitCost.toFixed(2) : '',
          u.hours.toFixed(1),
          u.avgHourlyRate !== null ? u.avgHourlyRate.toFixed(2) : '',
        ].join(',')
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `UtilityHub_Executive_Report_${report.startDate}_to_${report.endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const emailPlainText = useMemo(
    () =>
      buildDailyReportPlainText(previewReport, {
        recipientName: effectiveRecipientName,
      }),
    [previewReport, effectiveRecipientName]
  );

  const mailtoHref = useMemo(() => {
    const cleanTo = isValidEmailAddress(effectiveRecipientEmail)
      ? effectiveRecipientEmail.trim()
      : '';
    const trimmedBody =
      emailPlainText.length > 1500
        ? `${emailPlainText.slice(0, 1480)}\n...\n[Truncated for email link — use Apps Script relay or Copy Brief for full table]`
        : emailPlainText;
    return `mailto:${encodeURIComponent(cleanTo)}?subject=${encodeURIComponent(
      emailSubject
    )}&body=${encodeURIComponent(trimmedBody)}`;
  }, [effectiveRecipientEmail, emailSubject, emailPlainText]);

  const handleCopyMailScript = async () => {
    try {
      await navigator.clipboard.writeText(STANDALONE_MAIL_APPS_SCRIPT_TEMPLATE);
      setCopiedMailScript(true);
      setTimeout(() => setCopiedMailScript(false), 2500);
    } catch {
      setToast({
        type: 'error',
        text: 'Could not copy automatically. Please copy the script manually.',
      });
    }
  };

  const handleCopyPlainTextBrief = async () => {
    try {
      await navigator.clipboard.writeText(emailPlainText);
      setCopiedBrief(true);
      setTimeout(() => setCopiedBrief(false), 2200);
      setToast({
        type: 'success',
        text: 'Copied plain-text executive report brief to clipboard.',
      });
    } catch {
      setToast({
        type: 'error',
        text: 'Could not copy report text to clipboard.',
      });
    }
  };

  const handleSaveMailRelay = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);
    const trimmedUrl = relayUrlInput.trim();
    if (!isValidAppsScriptUrl(trimmedUrl)) {
      setToast({
        type: 'error',
        text: 'Please paste a valid Google Apps Script Web App URL (https://script.google.com/macros/s/.../exec).',
      });
      return;
    }

    setSavingRelay(true);
    try {
      await testMailRelayWebhook(trimmedUrl);
      await saveMailConfig(trimmedUrl, relayLabelInput.trim() || undefined);
      setShowRelaySetup(false);
      setToast({
        type: 'success',
        text: 'Mail Relay tested and connected! You can now dispatch HTML report emails directly.',
      });
    } catch (err) {
      setToast({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to test or save the Mail Relay URL.',
      });
    } finally {
      setSavingRelay(false);
    }
  };

  const handleDisconnectMailRelay = async () => {
    setSavingRelay(true);
    setToast(null);
    try {
      await removeMailConfig();
      setRelayUrlInput('');
      setRelayLabelInput('');
      setToast({
        type: 'success',
        text: 'Disconnected dedicated Mail Relay URL.',
      });
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect Mail Relay.',
      });
    } finally {
      setSavingRelay(false);
    }
  };

  const handleOpenSingleSendConfirm = () => {
    setToast(null);
    if (!hasAppsScriptWebhook) {
      setShowRelaySetup(true);
      setToast({
        type: 'error',
        text: 'Connect your Apps Script Mail Relay below first, or use "Open in Email App" / "Copy Brief" right away.',
      });
      return;
    }
    if (!isValidEmailAddress(effectiveRecipientEmail)) {
      setToast({
        type: 'error',
        text: 'Please select a valid user or enter a valid recipient email address.',
      });
      return;
    }

    const target: DispatchTarget = selectedUserRecord
      ? {
          uid: selectedUserRecord.uid,
          name: selectedUserRecord.name,
          email: effectiveRecipientEmail,
          scheduledTime: selectedUserRecord.dailyMailTime,
          organization: selectedUserRecord.organization,
          companies:
            selectedUserRecord.role === 'admin'
              ? companies.map((c) => c.name)
              : selectedUserRecord.viewCompanies,
          allowedUtilities:
            selectedUserRecord.role === 'admin'
              ? []
              : selectedUserRecord.allowedUtilities || [],
        }
      : {
          name: effectiveRecipientName,
          email: effectiveRecipientEmail,
          organization: profile?.organization,
          companies: scopeCompanies,
          allowedUtilities: userAllowedUtilityIds || [],
        };

    setConfirmDispatch({
      mode: 'single',
      targets: [target],
    });
  };

  const handleOpenBatchSendConfirm = () => {
    setToast(null);
    if (!hasAppsScriptWebhook) {
      setShowRelaySetup(true);
      setToast({
        type: 'error',
        text: 'Connect your Apps Script Mail Relay below to push scheduled daily briefs.',
      });
      return;
    }
    const list = dueDailyMailUsers.length > 0 ? dueDailyMailUsers : enabledDailyMailUsers;
    if (list.length === 0) {
      setToast({
        type: 'error',
        text: 'No users have Daily Push Mail enabled yet. Enable schedules in User Management first.',
      });
      return;
    }

    const targets: DispatchTarget[] = list.map((u) => ({
      uid: u.uid,
      name: u.name,
      email: (u.dailyMailEmail || u.email).trim(),
      scheduledTime: u.dailyMailTime || '08:30',
      organization: u.organization,
      companies:
        u.role === 'admin'
          ? companies.map((c) => c.name)
          : u.viewCompanies.filter((c) => visibleCompanies.includes(c)),
      allowedUtilities: u.role === 'admin' ? [] : u.allowedUtilities || [],
    }));

    setConfirmDispatch({
      mode: 'batch',
      targets,
    });
  };

  const handleConfirmSendNow = async () => {
    if (!confirmDispatch || !isAdmin) return;
    setSendingMail(true);
    setToast(null);

    try {
      if (!activeMailWebhookUrl) {
        throw new Error(
          'Apps Script Mail Relay URL is not configured yet. Set it up in the Mail Relay panel first.'
        );
      }

      const allCompNames = companies.map((c) => c.name);
      let sentCount = 0;

      for (const target of confirmDispatch.targets) {
        const targetScope =
          target.companies.length > 0
            ? target.companies.filter((c) => allCompNames.includes(c))
            : allCompNames;

        const targetReport =
          confirmDispatch.mode === 'single' && !target.uid
            ? previewReport
            : buildExecutiveSummaryReport({
                entries,
                generationEntries,
                companies,
                utilities,
                startDate: dateBounds.startDate,
                endDate: dateBounds.endDate,
                periodLabel: dateBounds.periodLabel,
                comparisonStart: dateBounds.comparisonStart,
                comparisonEnd: dateBounds.comparisonEnd,
                comparisonLabel: dateBounds.comparisonLabel,
                scopeCompanies: targetScope.length > 0 ? targetScope : allCompNames,
                allowedUtilityIds:
                  target.allowedUtilities.length > 0
                    ? target.allowedUtilities
                    : undefined,
                todayISO,
              });

        const subject = buildDailyReportSubject(targetReport, APP_NAME);
        const textBody = buildDailyReportPlainText(targetReport, {
          recipientName: target.name,
        });
        const htmlBody = buildDailyReportEmailHtml(targetReport, {
          recipientName: target.name,
          scheduledTime: target.scheduledTime,
          organizationLabel: target.organization,
        });

        await sendReportViaAppsScript({
          webhookUrl: activeMailWebhookUrl,
          to: target.email,
          subject,
          htmlBody,
          textBody,
        });

        sentCount += 1;
        if (target.uid) {
          const matchedUser = allUsers.find((u) => u.uid === target.uid);
          if (matchedUser) {
            await adminUpdateUser(matchedUser, {
              lastDailyMailSentDate: todayISO,
            }).catch(() => undefined);
          }
        }
      }

      setConfirmDispatch(null);
      setToast({
        type: 'success',
        text:
          sentCount === 1
            ? `Report email dispatched successfully to ${confirmDispatch.targets[0].email}.`
            : `Dispatched ${formatNumber(sentCount, 0)} scheduled daily report emails.`,
      });
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to send report email.',
      });
    } finally {
      setSendingMail(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center max-w-xl mx-auto space-y-3">
        <ShieldCheck className="w-10 h-10 text-amber-600 dark:text-amber-400 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          Administrator Access Required
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Reports &amp; automated email dispatch are restricted to Administrator accounts.
        </p>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 transition-colors cursor-pointer"
          >
            Back to Dashboard
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Report Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {/* Period & Scope Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: 'Last 7 Days' },
                  { id: 'thisMonth', label: 'This Month' },
                  { id: 'custom', label: 'Custom' },
                ] as { id: ReportPreset; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={`relative px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    preset === item.id
                      ? 'text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {preset === item.id && (
                    <motion.span
                      layoutId="reportsPeriodPill"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-sm"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              ))}
            </div>

            {visibleCompanies.length > 1 && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg">
                <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300 shrink-0" />
                <select
                  value={selectedCompany}
                  onChange={(e) => setSelectedCompany(e.target.value)}
                  aria-label="Filter report factory scope"
                  className="text-xs font-medium text-slate-800 dark:text-slate-200 bg-transparent focus:outline-none cursor-pointer"
                >
                  <option value="ALL">
                    All Factories ({visibleCompanies.length})
                  </option>
                  {visibleCompanies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Mode Tabs & Export Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('summary')}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  activeTab === 'summary' ? 'text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {activeTab === 'summary' && (
                  <motion.span
                    layoutId="reportsModeTab"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <FileText className="w-3.5 h-3.5 relative z-10 text-teal-700 dark:text-teal-300" />
                <span className="relative z-10">Executive Summary</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('email')}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                  activeTab === 'email' ? 'text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {activeTab === 'email' && (
                  <motion.span
                    layoutId="reportsModeTab"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <Eye className="w-3.5 h-3.5 relative z-10 text-teal-700 dark:text-teal-300" />
                <span className="relative z-10">Email Preview &amp; Push</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportReportCSV}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </button>
          </div>
        </div>

        {preset === 'custom' && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <label htmlFor="rep-start" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                From:
              </label>
              <input
                id="rep-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="rep-end" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                To:
              </label>
              <input
                id="rep-end"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>
        )}

        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
                toast.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-current opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Mode 1: Executive Summary Document */}
      <AnimatePresence mode="wait" initial={false}>
        {activeTab === 'summary' ? (
          <motion.div
            key="summary-view"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
            id="executive-report-print"
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          >
            {/* Dark Executive Masthead */}
            <div className="bg-slate-900 dark:bg-slate-800 text-white px-6 py-6 sm:px-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-teal-300">
                  <Sparkles className="w-3.5 h-3.5" />
                  {APP_NAME} · Auto-Generated Operations Brief
                </div>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                  Executive Utility &amp; Plant Energy Report
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-teal-400" />
                    {report.periodLabel} ({report.startDate} – {report.endDate})
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {report.scopeCompanies.length === 1
                      ? report.scopeCompanies[0]
                      : `${report.scopeCompanies.length} Factories in Scope`}
                  </span>
                  {report.comparisonLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Baseline: {report.comparisonLabel}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="text-left md:text-right text-xs text-slate-300 space-y-1 tabular-nums">
                <div>
                  Validated Records:{' '}
                  <strong className="text-white">{formatNumber(report.recordCount, 0)}</strong>
                </div>
                <div>
                  Data Quality Score:{' '}
                  <strong className="text-emerald-300">
                    {formatNumber(report.validation.healthScorePct, 0)}%
                  </strong>
                </div>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-7">
              {/* 4-Card KPI Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-1">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Utility Spend</div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatCurrency(report.totalCost)}
                  </div>
                  <div className="text-xs tabular-nums">
                    {report.costDeltaPct !== null ? (
                      <span
                        className={`font-semibold ${
                          report.costDeltaPct > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {report.costDeltaPct >= 0 ? '+' : ''}
                        {formatPercent(report.costDeltaPct)} vs baseline
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatNumber(report.activeCompaniesCount, 0)}/
                        {formatNumber(report.scopeCompanies.length, 0)} factories logged
                      </span>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-1">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Daily Spend Average</div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatCurrency(report.dailyAvg)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {report.peakDay
                      ? `Peak: ${formatDate(report.peakDay.date)} (${formatCompactCurrency(report.peakDay.cost)})`
                      : `${formatNumber(report.activeDaysCount, 0)} active day(s)`}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-1">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Logged Asset Runtime</div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatNumber(report.totalAssetHours, 1)}{' '}
                    <span className="text-sm font-medium text-slate-500 dark:text-slate-400">hrs</span>
                  </div>
                  <div className="text-xs text-teal-800 dark:text-teal-200 font-semibold tabular-nums">
                    {report.blendedCostPerHour !== null
                      ? `Burn Rate: ৳ ${formatNumber(report.blendedCostPerHour, 0)}/hr`
                      : 'Enter Run Hrs for burn rate'}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/30 space-y-1">
                  <div className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
                    Validation &amp; Coverage
                  </div>
                  <div className="text-2xl font-bold text-emerald-950 dark:text-emerald-200 tabular-nums">
                    {formatNumber(report.validation.healthScorePct, 0)}%
                  </div>
                  <div className="text-xs text-emerald-800 dark:text-emerald-200 tabular-nums">
                    {formatPercent(report.validation.coveragePct)} coverage ·{' '}
                    {formatNumber(report.validation.issues.length, 0)} flag
                    {report.validation.issues.length === 1 ? '' : 's'}
                  </div>
                </div>
              </div>

              {/* Automated Analyst Highlights */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                  <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                  Executive Insights &amp; Anomaly Summary
                </div>
                <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-300 list-disc list-inside">
                  {report.highlights.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Visual Factory Spend & Burn Overview Chart */}
              {report.factoryRows.some((f) => f.totalCost > 0) && (
                <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 card-3d-rim">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                        Factory Spend Distribution (BDT)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Ranked spend with logged operating hours &amp; hourly burn rate per factory
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-teal-800 dark:text-teal-200 tabular-nums">
                      Total: {formatCompactCurrency(report.totalCost)}
                    </span>
                  </div>

                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={report.factoryRows.filter((f) => f.totalCost > 0)}
                        layout="vertical"
                        margin={{ top: 10, right: 24, left: 6, bottom: 4 }}
                        barCategoryGap="24%"
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={chartGridStroke}
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          tickFormatter={(v) => formatCompactCurrency(Number(v))}
                          tick={{ fontSize: 11, fill: chartTickColor }}
                          axisLine={{ stroke: chartGridStroke }}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="company"
                          width={134}
                          tick={{ fontSize: 11, fill: chartLabelColor, fontWeight: 500 }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(val: string) =>
                            val.length > 18 ? `${val.slice(0, 17)}…` : val
                          }
                        />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(51, 65, 85, 0.35)' : '#F8FAFC' }}
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const row = payload[0].payload as (typeof report.factoryRows)[number];
                            return (
                              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs shadow-sm space-y-1">
                                <div className="font-bold text-slate-900 dark:text-slate-100">{row.company}</div>
                                <div className="text-slate-700 dark:text-slate-300 tabular-nums">
                                  Spend: <strong>{formatCurrency(row.totalCost)}</strong> (
                                  {formatPercent(row.sharePct)})
                                </div>
                                {row.totalHours > 0 && (
                                  <div className="text-teal-800 dark:text-teal-200 tabular-nums">
                                    Runtime: {formatNumber(row.totalHours, 1)} hrs
                                    {row.costPerHour !== null
                                      ? ` · Burn: ৳ ${formatNumber(row.costPerHour, 0)}/hr`
                                      : ''}
                                  </div>
                                )}
                              </div>
                            );
                          }}
                        />
                        <Bar
                          dataKey="totalCost"
                          maxBarSize={28}
                          minPointSize={3}
                          shape={(barProps: unknown) => (
                            <Bar3DShape
                              {...(barProps as Bar3DShapeProps)}
                              orientation="horizontal"
                              isDark={isDark}
                            />
                          )}
                          animationDuration={620}
                          animationEasing="ease-out"
                        >
                          {report.factoryRows
                            .filter((f) => f.totalCost > 0)
                            .map((entry, idx) => (
                              <Cell
                                key={entry.company}
                                fill={idx === 0 ? '#0F766E' : '#14B8A6'}
                              />
                            ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Conditional Grid Electricity Chart: Peak vs Off-Peak vs Single Flat Rate */}
              {electricityAnalytics.hasData &&
                electricityAnalytics.points.length > 0 &&
                (() => {
                  const isPeakOffPeak = electricityAnalytics.hasPeakOffPeak;
                  const offPeakFirst = electricityAnalytics.tariffOrder !== 'peakFirst';
                  const showKwh = gridChartMetric === 'kwh';

                  const offPeakSummary = (
                    <div
                      key="offPeak"
                      className="px-3 py-1.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 text-xs tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-sky-900 dark:text-sky-200">
                        <span className="w-2 h-2 rounded-sm bg-[#0EA5E9]" />
                        Off-Peak
                      </span>
                      <span className="ml-2 text-slate-800 dark:text-slate-200 font-bold">
                        {formatNumber(electricityAnalytics.offPeakKwh, 0)} kWh
                      </span>
                      <span className="ml-1.5 text-slate-600 dark:text-slate-400">
                        · {formatCurrency(electricityAnalytics.offPeakCost)}
                      </span>
                      {electricityAnalytics.avgOffPeakRate > 0 && (
                        <span className="ml-1.5 text-sky-800 dark:text-sky-200 font-medium">
                          (৳{formatNumber(electricityAnalytics.avgOffPeakRate, 2)}/kWh)
                        </span>
                      )}
                    </div>
                  );

                  const peakSummary = (
                    <div
                      key="peak"
                      className="px-3 py-1.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 text-xs tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-900 dark:text-indigo-200">
                        <span className="w-2 h-2 rounded-sm bg-[#4F46E5]" />
                        Peak
                      </span>
                      <span className="ml-2 text-slate-800 dark:text-slate-200 font-bold">
                        {formatNumber(electricityAnalytics.peakKwh, 0)} kWh
                      </span>
                      <span className="ml-1.5 text-slate-600 dark:text-slate-400">
                        · {formatCurrency(electricityAnalytics.peakCost)}
                      </span>
                      {electricityAnalytics.avgPeakRate > 0 && (
                        <span className="ml-1.5 text-indigo-800 dark:text-indigo-200 font-medium">
                          (৳{formatNumber(electricityAnalytics.avgPeakRate, 2)}/kWh)
                        </span>
                      )}
                    </div>
                  );

                  const orderedSeries = offPeakFirst
                    ? [
                        {
                          dataKey: showKwh ? 'offPeakKwh' : 'offPeakCost',
                          name: showKwh ? 'Off-Peak (kWh)' : 'Off-Peak (৳)',
                          fill: '#0EA5E9',
                        },
                        {
                          dataKey: showKwh ? 'peakKwh' : 'peakCost',
                          name: showKwh ? 'Peak (kWh)' : 'Peak (৳)',
                          fill: '#4F46E5',
                        },
                      ]
                    : [
                        {
                          dataKey: showKwh ? 'peakKwh' : 'peakCost',
                          name: showKwh ? 'Peak (kWh)' : 'Peak (৳)',
                          fill: '#4F46E5',
                        },
                        {
                          dataKey: showKwh ? 'offPeakKwh' : 'offPeakCost',
                          name: showKwh ? 'Off-Peak (kWh)' : 'Off-Peak (৳)',
                          fill: '#0EA5E9',
                        },
                      ];

                  if (isPeakOffPeak && electricityAnalytics.hasFlatFallback) {
                    orderedSeries.push({
                      dataKey: showKwh ? 'flatKwh' : 'flatCost',
                      name: showKwh ? 'Flat / Unsplit (kWh)' : 'Flat / Unsplit (৳)',
                      fill: '#94A3B8',
                    });
                  }

                  return (
                    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
                            <Zap className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                            {isPeakOffPeak
                              ? 'Grid Electricity: Peak vs Off-Peak'
                              : 'Grid Electricity (Flat Rate)'}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {isPeakOffPeak
                              ? `${
                                  offPeakFirst ? 'Off-Peak first' : 'Peak first'
                                } tariff breakdown across active window`
                              : 'Single flat-rate grid consumption & spend across active window'}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0">
                          {(
                            [
                              ['kwh', 'kWh'],
                              ['cost', 'Cost (৳)'],
                            ] as const
                          ).map(([mKey, mLabel]) => (
                            <button
                              key={`report-elec-${mKey}`}
                              type="button"
                              onClick={() => setGridChartMetric(mKey)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                                gridChartMetric === mKey
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm font-semibold'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {mLabel}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {isPeakOffPeak ? (
                          <>
                            {offPeakFirst
                              ? [offPeakSummary, peakSummary]
                              : [peakSummary, offPeakSummary]}
                            {electricityAnalytics.hasFlatFallback && (
                              <div className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-xs tabular-nums">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                                  <span className="w-2 h-2 rounded-sm bg-[#94A3B8]" />
                                  Flat
                                </span>
                                <span className="ml-2 text-slate-800 dark:text-slate-200 font-bold">
                                  {formatNumber(electricityAnalytics.flatKwh, 0)} kWh
                                </span>
                                <span className="ml-1.5 text-slate-600 dark:text-slate-400">
                                  · {formatCurrency(electricityAnalytics.flatCost)}
                                </span>
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="px-3 py-1.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 text-xs tabular-nums">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-blue-900 dark:text-blue-200">
                              <span className="w-2 h-2 rounded-sm bg-[#2F6FDE]" />
                              Grid Total
                            </span>
                            <span className="ml-2 text-slate-900 dark:text-slate-100 font-bold">
                              {formatNumber(electricityAnalytics.totalKwh, 0)} kWh
                            </span>
                            <span className="ml-1.5 text-slate-600 dark:text-slate-400">
                              · {formatCurrency(electricityAnalytics.totalCost)}
                            </span>
                            {electricityAnalytics.avgFlatRate > 0 && (
                              <span className="ml-1.5 text-blue-800 dark:text-blue-200 font-medium">
                                (৳{formatNumber(electricityAnalytics.avgFlatRate, 2)}/kWh avg)
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="h-[240px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={electricityAnalytics.points}
                            barCategoryGap="22%"
                            margin={{ top: 14, right: 20, left: 4, bottom: 4 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={chartGridStroke} />
                            <XAxis
                              dataKey="label"
                              minTickGap={18}
                              tick={{ fontSize: 11, fill: chartTickColor }}
                            />
                            <YAxis
                              tickFormatter={(v) =>
                                showKwh
                                  ? formatNumber(Number(v), 0)
                                  : formatCompactCurrency(Number(v))
                              }
                              tick={{ fontSize: 11, fill: chartTickColor }}
                              width={60}
                            />
                            <Tooltip
                              content={({ active, payload }) => {
                                if (!active || !payload?.length) return null;
                                const row = payload[0]
                                  .payload as (typeof electricityAnalytics.points)[number];
                                return (
                                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 shadow-sm text-xs space-y-1.5 min-w-[210px] tabular-nums">
                                    <div className="font-bold text-slate-900 dark:text-slate-100 pb-1 border-b border-slate-100 dark:border-slate-800/70">
                                      {formatDate(row.key)}
                                    </div>
                                    {isPeakOffPeak ? (
                                      <>
                                        {(offPeakFirst
                                          ? [
                                              {
                                                name: 'Off-Peak',
                                                color: '#0EA5E9',
                                                kwh: row.offPeakKwh,
                                                cost: row.offPeakCost,
                                                rate: row.offPeakRate,
                                              },
                                              {
                                                name: 'Peak',
                                                color: '#4F46E5',
                                                kwh: row.peakKwh,
                                                cost: row.peakCost,
                                                rate: row.peakRate,
                                              },
                                            ]
                                          : [
                                              {
                                                name: 'Peak',
                                                color: '#4F46E5',
                                                kwh: row.peakKwh,
                                                cost: row.peakCost,
                                                rate: row.peakRate,
                                              },
                                              {
                                                name: 'Off-Peak',
                                                color: '#0EA5E9',
                                                kwh: row.offPeakKwh,
                                                cost: row.offPeakCost,
                                                rate: row.offPeakRate,
                                              },
                                            ]
                                        ).map((item) => (
                                          <div
                                            key={item.name}
                                            className="flex items-center justify-between gap-3"
                                          >
                                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                                              <span
                                                className="w-2 h-2 rounded-sm"
                                                style={{ backgroundColor: item.color }}
                                              />
                                              {item.name}
                                            </span>
                                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                                              {formatNumber(item.kwh, 0)} kWh ·{' '}
                                              {formatCurrency(item.cost)}
                                              {item.rate > 0
                                                ? ` (৳${formatNumber(item.rate, 2)})`
                                                : ''}
                                            </span>
                                          </div>
                                        ))}
                                        {row.flatKwh > 0 && (
                                          <div className="flex items-center justify-between gap-3 text-slate-600 dark:text-slate-400">
                                            <span>Flat</span>
                                            <span>
                                              {formatNumber(row.flatKwh, 0)} kWh ·{' '}
                                              {formatCurrency(row.flatCost)}
                                            </span>
                                          </div>
                                        )}
                                        <div className="pt-1 border-t border-slate-100 dark:border-slate-800/70 flex items-center justify-between font-bold text-slate-900 dark:text-slate-100">
                                          <span>Total Grid</span>
                                          <span>
                                            {formatNumber(row.totalKwh, 0)} kWh ·{' '}
                                            {formatCurrency(row.totalCost)}
                                          </span>
                                        </div>
                                      </>
                                    ) : (
                                      <>
                                        <div className="flex items-center justify-between gap-3">
                                          <span className="text-slate-600 dark:text-slate-400">Usage</span>
                                          <span className="font-bold text-slate-900 dark:text-slate-100">
                                            {formatNumber(row.totalKwh, 0)} kWh
                                          </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-3">
                                          <span className="text-slate-600 dark:text-slate-400">Cost</span>
                                          <span className="font-bold text-slate-900 dark:text-slate-100">
                                            {formatCurrency(row.totalCost)}
                                          </span>
                                        </div>
                                        {row.flatRate > 0 && (
                                          <div className="flex items-center justify-between gap-3 text-blue-800 dark:text-blue-200">
                                            <span>Rate</span>
                                            <span className="font-semibold">
                                              ৳{formatNumber(row.flatRate, 2)}/kWh
                                            </span>
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </div>
                                );
                              }}
                            />
                            {isPeakOffPeak && <Legend />}
                            {isPeakOffPeak ? (
                              orderedSeries.map((s) => (
                                <Bar
                                  key={s.dataKey}
                                  dataKey={s.dataKey}
                                  name={s.name}
                                  stackId="gridTariff"
                                  fill={s.fill}
                                  maxBarSize={34}
                                  shape={(barProps: unknown) => (
                                    <Bar3DShape
                                      {...(barProps as Bar3DShapeProps)}
                                      orientation="vertical"
                                      isDark={isDark}
                                    />
                                  )}
                                  animationDuration={620}
                          animationEasing="ease-out"
                                />
                              ))
                            ) : (
                              <Bar
                                dataKey={showKwh ? 'totalKwh' : 'totalCost'}
                                name={
                                  showKwh ? 'Grid Electricity (kWh)' : 'Grid Electricity (৳)'
                                }
                                fill="#2F6FDE"
                                maxBarSize={36}
                                shape={(barProps: unknown) => (
                                  <Bar3DShape
                                    {...(barProps as Bar3DShapeProps)}
                                    orientation="vertical"
                                    isDark={isDark}
                                  />
                                )}
                                animationDuration={620}
                                animationEasing="ease-out"
                              />
                            )}
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  );
                })()}

              {/* Factory Ranking & Efficiency Table */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Factory-Wise Spend &amp; Efficiency Ranking
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatNumber(report.factoryRows.length, 0)} factories
                  </span>
                </div>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-3 px-4">Factory</th>
                        <th className="py-3 px-4 text-right">Total Spend</th>
                        <th className="py-3 px-4 text-right">Share</th>
                        <th className="py-3 px-4 text-right">Run Hrs</th>
                        <th className="py-3 px-4 text-right">Burn / Hr</th>
                        <th className="py-3 px-4 text-right">Steam / Gen / Solar</th>
                        <th className="py-3 px-4 text-center">Audit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs sm:text-sm">
                      {report.factoryRows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                            No factory records in selected period.
                          </td>
                        </tr>
                      ) : (
                        report.factoryRows.map((row) => (
                          <tr key={row.company} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70 transition-colors">
                            <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.company}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                              {formatCurrency(row.totalCost)}
                            </td>
                            <td className="py-3 px-4 text-right text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              <div className="inline-flex flex-col items-end gap-1 min-w-[68px]">
                                <span>{formatPercent(row.sharePct)}</span>
                                <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <motion.div
                                    initial={{ scaleX: 0 }}
                                    animate={{ scaleX: Math.min(1, Math.max(0, row.sharePct / 100)) }}
                                    transition={{ duration: 0.35, ease: EASE_OUT }}
                                    style={{ originX: 0 }}
                                    className="h-full w-full bg-teal-600 rounded-full"
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                              {row.totalHours > 0 ? `${formatNumber(row.totalHours, 1)}h` : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-teal-800 dark:text-teal-200 tabular-nums whitespace-nowrap">
                              {row.costPerHour !== null
                                ? `৳ ${formatNumber(row.costPerHour, 0)}/h`
                                : '—'}
                            </td>
                            <td className="py-3 px-4 text-right text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {row.steamKg > 0 || row.genKwh > 0 || row.solarKwh > 0
                                ? `${formatNumber(row.steamKg, 0)}kg · ${formatNumber(row.genKwh, 0)}kWh · ${formatNumber(row.solarKwh, 0)}kWh☀`
                                : '—'}
                            </td>
                            <td className="py-3 px-4 text-center whitespace-nowrap">
                              {row.flagCount > 0 ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  {row.flagCount}
                                </span>
                              ) : row.totalCost > 0 ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  OK
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">No log</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Utility Breakdown Table */}
              <div className="space-y-3">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Utility Consumption &amp; Unit Cost Summary
                </h3>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-3 px-4">Utility</th>
                        <th className="py-3 px-4 text-right">Consumption</th>
                        <th className="py-3 px-4 text-right">Avg Unit Rate</th>
                        <th className="py-3 px-4 text-right">Run Hrs</th>
                        <th className="py-3 px-4 text-right">Hourly Rate</th>
                        <th className="py-3 px-4 text-right">Total Spend</th>
                        <th className="py-3 px-4 text-right">Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs sm:text-sm">
                      {report.utilityRows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-500 dark:text-slate-400">
                            No utility readings recorded in this window.
                          </td>
                        </tr>
                      ) : (
                        report.utilityRows.map((u) => (
                          <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/70 transition-colors">
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                                <span
                                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                                  style={{ backgroundColor: u.color }}
                                />
                                <span>{u.name}</span>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                              {u.unit ? `${formatNumber(u.consumption)} ${u.unit}` : 'Plant Fuel'}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-teal-800 dark:text-teal-200 tabular-nums whitespace-nowrap">
                              {u.avgUnitCost !== null && u.unit
                                ? `৳ ${formatNumber(u.avgUnitCost, 2)}/${u.unit}`
                                : '—'}
                            </td>
                            <td className="py-3 px-4 text-right text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                              {u.hours > 0 ? `${formatNumber(u.hours, 1)}h` : '—'}
                            </td>
                            <td className="py-3 px-4 text-right text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                              {u.avgHourlyRate !== null && u.unit
                                ? `${formatNumber(u.avgHourlyRate, 1)} ${u.unit}/h`
                                : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                              {formatCurrency(u.cost)}
                            </td>
                            <td className="py-3 px-4 text-right text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              <div className="inline-flex flex-col items-end gap-1 min-w-[68px]">
                                <span>{formatPercent(u.sharePct)}</span>
                                <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <motion.div
                                    initial={{ scaleX: 0 }}
                                    animate={{ scaleX: Math.min(1, Math.max(0, u.sharePct / 100)) }}
                                    transition={{ duration: 0.35, ease: EASE_OUT }}
                                    style={{
                                      originX: 0,
                                      backgroundColor: u.color || '#0F766E',
                                    }}
                                    className="h-full w-full rounded-full"
                                  />
                                </div>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Captive Plant & Solar Performance */}
              {report.generation.hasRecords && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-orange-700 dark:text-orange-300">
                      <Flame className="w-3.5 h-3.5" />
                      Boiler Steam Output
                    </div>
                    <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatNumber(report.generation.totalSteamKg, 0)} kg
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      {report.generation.steamCostPerKg !== null
                        ? `৳ ${formatNumber(report.generation.steamCostPerKg, 2)}/kg`
                        : 'No fuel cost'}{' '}
                      ·{' '}
                      {report.generation.steamPerHour !== null
                        ? `${formatNumber(report.generation.steamPerHour, 0)} kg/hr`
                        : 'Log boiler hrs'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                      <Zap className="w-3.5 h-3.5" />
                      Captive Generator Output
                    </div>
                    <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatNumber(report.generation.totalGenKwh, 0)} kWh
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      {report.generation.genCostPerKwh !== null
                        ? `৳ ${formatNumber(report.generation.genCostPerKwh, 2)}/kWh`
                        : 'No fuel cost'}{' '}
                      ·{' '}
                      {report.generation.avgGenKw !== null
                        ? `${formatNumber(report.generation.avgGenKw, 0)} kW avg`
                        : 'Log gen hrs'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                      <Sun className="w-3.5 h-3.5" />
                      Clean Solar Generation &amp; Savings
                    </div>
                    <div className="text-lg font-bold text-emerald-950 dark:text-emerald-200 tabular-nums">
                      {formatCurrency(report.generation.totalSolarSavings)}
                    </div>
                    <div className="text-xs text-emerald-800 dark:text-emerald-200 tabular-nums">
                      {formatNumber(report.generation.totalSolarKwh, 0)} kWh (
                      {formatPercent(report.generation.solarSharePct)} total power)
                    </div>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        ) : (
          /* Mode 2: Live Email Preview & Admin Dispatch */
          <motion.div
            key="email-view"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-6"
          >
            {/* Left Controls Panel */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Email Preview &amp; Daily Push
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Inspect the exact responsive HTML brief before dispatching to stakeholders.
                    </p>
                  </div>
                  {isAdmin && onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('admin')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 rounded-md cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      Manage Schedules
                    </button>
                  )}
                </div>

                {isAdmin ? (
                  <>
                    <div>
                      <label
                        htmlFor="preview-recipient-select"
                        className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Select User Schedule / Recipient
                      </label>
                      <select
                        id="preview-recipient-select"
                        value={selectedRecipientUid}
                        onChange={(e) => setSelectedRecipientUid(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        <option value="__custom__">Custom Recipient / Group Brief</option>
                        {approvedUsers.map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.name} ({u.dailyMailEnabled ? `Auto ${u.dailyMailTime || '08:30'}` : 'Manual'}) ·{' '}
                            {u.dailyMailEmail || u.email}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedRecipientUid === '__custom__' && (
                      <div className="space-y-3 pt-1">
                        <div>
                          <label
                            htmlFor="custom-mail-name"
                            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                          >
                            Recipient Greeting Name
                          </label>
                          <input
                            id="custom-mail-name"
                            type="text"
                            value={customRecipientName}
                            onChange={(e) => setCustomRecipientName(e.target.value)}
                            maxLength={80}
                            className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="custom-mail-to"
                            className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                          >
                            Recipient Email Address
                          </label>
                          <input
                            id="custom-mail-to"
                            type="email"
                            value={customRecipientEmail}
                            onChange={(e) => setCustomRecipientEmail(e.target.value)}
                            placeholder="director@company.com"
                            className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                          />
                        </div>
                      </div>
                    )}

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                          Apps Script Mail Relay
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            hasAppsScriptWebhook ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {hasAppsScriptWebhook ? 'Connected' : 'Setup Needed'}
                        </span>
                      </div>

                      {hasAppsScriptWebhook ? (
                        <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-[11px] text-emerald-950 dark:text-emerald-200 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">
                              {isUsingDedicatedMailRelay
                                ? mailConfig?.senderLabel || 'Dedicated Mail Relay'
                                : 'Shared Google Sheets Apps Script'}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setShowRelaySetup((prev) => !prev)}
                                className="font-semibold text-teal-800 dark:text-teal-200 hover:underline cursor-pointer"
                              >
                                {showRelaySetup ? 'Hide' : 'Configure'}
                              </button>
                              {isUsingDedicatedMailRelay && (
                                <button
                                  type="button"
                                  disabled={savingRelay}
                                  onClick={() => void handleDisconnectMailRelay()}
                                  aria-label="Disconnect dedicated Mail Relay"
                                  className="text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-200 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="text-[10px] text-emerald-800 dark:text-emerald-200 truncate font-mono-num">
                            {activeMailWebhookUrl}
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowRelaySetup((prev) => !prev)}
                          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          {showRelaySetup
                            ? 'Hide Mail Relay Setup'
                            : 'Connect Mail Relay'}
                        </button>
                      )}

                      {showRelaySetup && (
                        <form
                          onSubmit={(e) => void handleSaveMailRelay(e)}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-2.5 text-[11px]"
                        >
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            2-Step Mail Relay Setup (Works on GitHub &amp; Preview)
                          </div>
                          <ol className="space-y-1 text-slate-600 dark:text-slate-400 list-decimal list-inside leading-relaxed">
                            <li>
                              Copy the mail relay script and paste into{' '}
                              <a
                                href="https://script.google.com"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 font-semibold text-teal-700 dark:text-teal-300 hover:underline"
                              >
                                script.google.com
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </li>
                            <li>
                              Click <strong>Deploy → New deployment → Web app</strong> (Execute as:{' '}
                              <em>Me</em>, Access: <em>Anyone</em>) and paste the{' '}
                              <span className="font-mono-num">/exec</span> URL below.
                            </li>
                          </ol>

                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopyMailScript()}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              {copiedMailScript ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                                  Copied Relay Script
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  Copy Relay Script
                                </>
                              )}
                            </button>
                          </div>

                          <div>
                            <label
                              htmlFor="mail-relay-url"
                              className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                            >
                              Apps Script Web App URL (/exec) *
                            </label>
                            <input
                              id="mail-relay-url"
                              type="url"
                              value={relayUrlInput}
                              onChange={(e) => setRelayUrlInput(e.target.value)}
                              placeholder="https://script.google.com/macros/s/.../exec"
                              required
                              disabled={savingRelay}
                              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="mail-relay-label"
                              className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                            >
                              Sender Label (Optional)
                            </label>
                            <input
                              id="mail-relay-label"
                              type="text"
                              value={relayLabelInput}
                              onChange={(e) => setRelayLabelInput(e.target.value)}
                              placeholder="e.g. Ops Gmail Relay"
                              maxLength={80}
                              disabled={savingRelay}
                              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </div>

                          <div className="flex justify-end gap-2 pt-1">
                            <button
                              type="button"
                              disabled={savingRelay}
                              onClick={() => setShowRelaySetup(false)}
                              className="px-2.5 py-1.5 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingRelay}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-teal-700 text-white font-semibold rounded-md hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                            >
                              {savingRelay ? 'Testing...' : 'Test & Save Mail Relay'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>

                    <div className="pt-2 space-y-2.5">
                      <button
                        type="button"
                        onClick={handleOpenSingleSendConfirm}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 text-white text-xs font-semibold rounded-lg hover:bg-teal-800 transition-colors cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Send Previewed Mail Now
                      </button>

                      {enabledDailyMailUsers.length > 0 && (
                        <button
                          type="button"
                          onClick={handleOpenBatchSendConfirm}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                          {dueDailyMailUsers.length > 0
                            ? `Push Due Daily Briefs (${dueDailyMailUsers.length})`
                            : `Push All Enabled Briefs (${enabledDailyMailUsers.length})`}
                        </button>
                      )}

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <a
                          href={mailtoHref}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Mail className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                          Open Email App
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopyPlainTextBrief()}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                          {copiedBrief ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                              Copied Brief
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                              Copy Brief
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Your Scheduled Brief Status
                      </div>
                      <div>
                        Daily Mail:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {profile?.dailyMailEnabled
                            ? `Active at ${profile.dailyMailTime || '08:30'}`
                            : 'Managed by Admin'}
                        </strong>
                      </div>
                      <div>
                        Target Email:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {profile?.dailyMailEmail || profile?.email}
                        </strong>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <a
                        href={mailtoHref}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                        Open Email App
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopyPlainTextBrief()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                      >
                        {copiedBrief ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                            Copied Brief
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                            Copy Brief
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800/70 space-y-1.5 text-xs">
                  <div className="text-slate-500 dark:text-slate-400">Email Subject Preview</div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 font-medium text-slate-900 dark:text-slate-100 break-words">
                    {emailSubject}
                  </div>
                  {selectedUserRecord?.dailyMailEnabled && (
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span>Scheduled Time: {selectedUserRecord.dailyMailTime || '08:30'}</span>
                      <span>
                        Last Sent: {selectedUserRecord.lastDailyMailSentDate || 'Never'}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {isAdmin && enabledDailyMailUsers.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Active Daily Push Recipients
                    </div>
                    <span className="text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                      {enabledDailyMailUsers.length} active
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                    {enabledDailyMailUsers.map((u) => (
                      <button
                        key={u.uid}
                        type="button"
                        onClick={() => setSelectedRecipientUid(u.uid)}
                        className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                          selectedRecipientUid === u.uid
                            ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700/70'
                            : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-800 hover:bg-slate-100/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{u.name}</span>
                          <span className="inline-flex items-center gap-1.5 font-mono-num text-[11px] font-bold text-teal-800 dark:text-teal-200 shrink-0">
                            {u.lastDailyMailSentDate === todayISO && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            )}
                            {u.dailyMailTime || '08:30'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {u.dailyMailEmail || u.email}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Live Email HTML Iframe Preview */}
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                  <Mail className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                  <span>Live Email Client Preview</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-600 dark:text-slate-400 font-normal">
                    To: {effectiveRecipientEmail || 'Preview'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
                    <button
                      type="button"
                      onClick={() => setPreviewViewport('desktop')}
                      aria-label="Desktop email preview"
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                        previewViewport === 'desktop'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <Monitor className="w-3 h-3" />
                      Desktop
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewViewport('mobile')}
                      aria-label="Mobile email preview"
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                        previewViewport === 'mobile'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <Smartphone className="w-3 h-3" />
                      Mobile
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline">
                    {previewReport.scopeCompanies.length}{' '}
                    {previewReport.scopeCompanies.length === 1 ? 'Factory' : 'Factories'} ·{' '}
                    {formatCurrency(previewReport.totalCost)}
                  </span>
                </div>
              </div>

              <div className="p-3 sm:p-4 bg-slate-100 dark:bg-slate-800 flex-1 flex justify-center overflow-x-auto">
                <iframe
                  srcDoc={emailHtml}
                  title="Daily Utility Report Email Preview"
                  className={`h-[640px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 ${
                    previewViewport === 'mobile' ? 'w-[375px]' : 'w-full'
                  }`}
                  sandbox="allow-same-origin"
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Explicit Confirmation Modal Before Email Dispatch */}
      <AnimatePresence>
        {confirmDispatch && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 6 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-slate-100 text-base">
                  <Send className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                  Confirm Email Dispatch
                </div>
                <button
                  type="button"
                  disabled={sendingMail}
                  onClick={() => setConfirmDispatch(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs text-slate-700 dark:text-slate-300">
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Period:</span>{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {dateBounds.periodLabel} ({dateBounds.startDate} – {dateBounds.endDate})
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Transport:</span>{' '}
                    <strong className="text-teal-800 dark:text-teal-200">Apps Script Mail Relay</strong>
                  </div>
                  {confirmDispatch.mode === 'single' && (
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">Subject:</span>{' '}
                      <strong className="text-slate-900 dark:text-slate-100">{emailSubject}</strong>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Recipients ({confirmDispatch.targets.length}):
                  </div>
                  <div className="max-h-44 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800/70">
                    {confirmDispatch.targets.map((t, i) => (
                      <div key={i} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{t.name}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{t.email}</div>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 text-right">
                          {t.companies.length} {t.companies.length === 1 ? 'factory' : 'factories'}
                          {t.scheduledTime ? ` · ${t.scheduledTime}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={sendingMail}
                  onClick={() => setConfirmDispatch(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={sendingMail}
                  onClick={() => void handleConfirmSendNow()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 hidden" />
                  <Send className="w-3.5 h-3.5" />
                  {sendingMail ? 'Sending...' : 'Confirm & Send Email'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
