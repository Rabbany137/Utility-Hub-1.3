import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  BarChart3,
  ClipboardPlus,
  FileSpreadsheet,
  FileText,
  Home,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
  UserCircle,
  X,
} from 'lucide-react';
import { AdminPage } from './components/AdminPage';
import {
  AuthLoginScreen,
  PendingApprovalScreen,
  RejectedScreen,
  VerifyEmailScreen,
} from './components/AuthScreens';
import { DailyEntryPage } from './components/DailyEntryPage';
import { DashboardPage } from './components/DashboardPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ForecastBudgetPage } from './components/ForecastBudgetPage';
import { OnboardingTourModal } from './components/OnboardingTourModal';
import { QuickCommandModal } from './components/QuickCommandModal';
import { ReportsPage } from './components/ReportsPage';
import { CompactThemePanel, HeaderThemeToggle } from './components/ThemeSwitcher';
import { UserProfilePage } from './components/UserProfilePage';
import { APP_NAME } from './config';
import { AppProvider, useApp } from './context/AppContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { resolvedFirebaseConfig } from './firebaseConfig';
import type { ActivePage, UserRole } from './types';

const ROLE_DISPLAY: Record<UserRole, string> = {
  admin: 'Admin',
  entry: 'Operation',
  viewer: 'Viewer',
};

function getAvatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const PAGE_TITLES: Record<ActivePage, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Energy Intelligence & Operations',
    subtitle: 'Consumption, hourly intensity, tariff efficiency, and multi-factory spend benchmarking',
  },
  entry: {
    title: 'Daily Operation',
    subtitle: 'Record daily utility meters, equipment operating hours, captive power, and boiler steam',
  },
  reports: {
    title: 'Auto Summary Reports & Email',
    subtitle: 'Executive operational briefs, audit coverage, print exports, and daily mail preview',
  },
  forecast: {
    title: 'Budgets, Carbon & Forecast',
    subtitle: 'Month-end spend projections, factory budget variance, carbon footprint, and scenario simulation',
  },
  profile: {
    title: 'User Profile & Organization',
    subtitle: 'Manage your profile details, organization identity, and facility directory',
  },
  admin: {
    title: 'Administration & Setup',
    subtitle: 'Manage user permissions, daily push mails, factory assets, utility meters, and Sheets',
  },
};

function WorkspaceShell() {
  const {
    user,
    emailVerified,
    authReady,
    profile,
    profileLoading,
    profileError,
    allUsers,
    companies,
    sheetsConfig,
    autoSyncState,
    syncEntriesToConnectedSheet,
    completeOnboardingTour,
    logout,
    retryProfileLoad,
  } = useApp();
  const { bindUserUid } = useTheme();
  const [activePage, setActivePage] = useState<ActivePage>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickModalOpen, setQuickModalOpen] = useState(false);

  useEffect(() => {
    bindUserUid(user?.uid || profile?.uid || null);
  }, [user?.uid, profile?.uid, bindUserUid]);

  useEffect(() => {
    setMobileMenuOpen(false);
    setQuickModalOpen(false);
    setActivePage('dashboard');
  }, [user?.uid]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const navItems = useMemo(() => {
    if (!profile) return [];
    const items: { id: ActivePage; label: string; icon: React.ReactNode; badge?: number }[] = [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: <BarChart3 className="w-4 h-4 shrink-0" />,
      },
    ];
    if (profile.role === 'admin' || profile.role === 'entry') {
      items.push({
        id: 'entry',
        label: 'Operation',
        icon: <ClipboardPlus className="w-4 h-4 shrink-0" />,
      });
    }
    if (profile.role === 'admin') {
      items.push({
        id: 'reports',
        label: 'Reports & Mail',
        icon: <FileText className="w-4 h-4 shrink-0" />,
      });
    }
    items.push({
      id: 'forecast',
      label: 'Budget & Forecast',
      icon: <TrendingUp className="w-4 h-4 shrink-0" />,
    });
    items.push({
      id: 'profile',
      label: 'User Profile',
      icon: <UserCircle className="w-4 h-4 shrink-0" />,
    });
    if (profile.role === 'admin') {
      const pending = allUsers.filter((u) => u.status === 'pending').length;
      items.push({
        id: 'admin',
        label: 'User Management',
        icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
        badge: pending > 0 ? pending : undefined,
      });
    }
    return items;
  }, [profile, allUsers]);

  useEffect(() => {
    if (navItems.length > 0 && !navItems.some((item) => item.id === activePage)) {
      setActivePage('dashboard');
    }
  }, [navItems, activePage]);

  const quickCompanies = useMemo(() => {
    if (!profile) return [];
    if (profile.role === 'admin') return companies.map((c) => c.name);
    const allowed = new Set(profile.viewCompanies);
    return companies.filter((c) => allowed.has(c.name)).map((c) => c.name);
  }, [profile, companies]);

  const handleGoHome = () => {
    setActivePage('dashboard');
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-teal-700 dark:border-teal-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthLoginScreen />;
  }

  if (!emailVerified) {
    return <VerifyEmailScreen />;
  }

  if (profileError && !profile) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-4">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Database Connection Error
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {profileError}
          </p>
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
            <div>
              Active Firebase Project:{' '}
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {resolvedFirebaseConfig.projectId}
              </span>
            </div>
            <div>
              Open{' '}
              <a
                href={`https://console.firebase.google.com/project/${resolvedFirebaseConfig.projectId}/firestore/databases/${resolvedFirebaseConfig.firestoreDatabaseId || '-default-'}/rules`}
                target="_blank"
                rel="noreferrer"
                className="text-teal-700 dark:text-teal-400 font-medium underline"
              >
                Firebase Console Firestore Rules
              </a>{' '}
              for database{' '}
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {resolvedFirebaseConfig.firestoreDatabaseId || '(default)'}
              </span>{' '}
              and publish <span className="font-mono-num">firestore.rules</span>.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void retryProfileLoad()}
              className="px-4 py-2 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 transition-colors cursor-pointer"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="px-4 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-sm font-medium rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile || profile.status === 'pending') {
    return <PendingApprovalScreen />;
  }

  if (profile.status === 'rejected') {
    return <RejectedScreen />;
  }

  const pageMeta = PAGE_TITLES[activePage];
  const canEnter = profile.role === 'admin' || profile.role === 'entry';
  const showOnboardingTour = Boolean(
    profile.status === 'approved' &&
      !profile.tourCompleted &&
      (typeof window === 'undefined' ||
        !window.localStorage.getItem(`utility_hub_tour_done_${profile.uid}`))
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col relative">

      {/* Collapsible Navigation Drawer (Hidden by default on login; opens on click) */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-slate-900/50 dark:bg-slate-950/75"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-y-0 left-0 w-72 max-w-[86vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10 overflow-y-auto shadow-xl"
            >
              <div className="h-14 lg:h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={handleGoHome}
                  title="Go to Dashboard Home"
                  className="text-lg font-bold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 transition-colors cursor-pointer"
                >
                  {APP_NAME}
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setQuickModalOpen(true);
                    }}
                    aria-label="Quick search"
                    className="p-2 min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <Search className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Close menu"
                    className="p-2 min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <nav className="flex-1 p-4 space-y-1">
                {navItems.map((item) => {
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActivePage(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[44px] text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200 font-semibold'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        {item.icon}
                        <span>{item.label}</span>
                      </span>
                      {item.badge !== undefined && (
                        <span className="text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>

              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800">
                <CompactThemePanel showAccent />
              </div>

              <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setActivePage('profile');
                    setMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-2.5 cursor-pointer"
                >
                  {profile.photoUrl ? (
                    <img
                      src={profile.photoUrl}
                      alt={profile.name}
                      className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-teal-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                      {getAvatarInitials(profile.name)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {profile.name}
                    </div>
                    {profile.organization && (
                      <div className="text-[11px] font-semibold text-teal-800 dark:text-teal-300 truncate">
                        {profile.organization}
                      </div>
                    )}
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {ROLE_DISPLAY[profile.role]} · {profile.email}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setQuickModalOpen(false);
                    void logout();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Crisp 3-Zone Top Bar */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2.5 sm:px-5 lg:px-8 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              title="Open Menu"
              className="w-9 h-9 sm:w-10 sm:h-10 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleGoHome}
              aria-label="Go to Utility Hub Home"
              title="Back to Utility Hub Home"
              className="h-9 sm:h-10 px-2 sm:px-2.5 inline-flex items-center gap-2 rounded-lg bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/70 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Home className="w-5 h-5 shrink-0" />
              <span className="hidden lg:inline text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {APP_NAME}
              </span>
            </button>
            <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0 hidden sm:block" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                {pageMeta.title}
              </h1>
              <p className="hidden 2xl:block text-xs text-slate-500 dark:text-slate-400 truncate">
                {pageMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setQuickModalOpen(true)}
              title="Search pages & factories (Ctrl+K)"
              aria-label="Quick search and navigation"
              className="inline-flex items-center justify-between gap-2 h-9 px-2.5 sm:px-3 sm:w-36 md:w-44 lg:w-56 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:text-slate-900 dark:hover:text-slate-100 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer shrink-0"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Search className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
                <span className="hidden sm:inline truncate">Search...</span>
              </span>
              <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-500 dark:text-slate-400 shrink-0">
                ⌘K
              </kbd>
            </button>

            {sheetsConfig &&
              Boolean(sheetsConfig.webhookUrl?.trim()) &&
              (profile.role === 'admin' ||
                (profile.role === 'entry' && profile.companies.length > 0)) &&
              (() => {
                const isAdminRole = profile.role === 'admin';
                const isPaused = sheetsConfig.autoSyncEnabled === false;
                const isSyncing = autoSyncState.status === 'syncing';
                const isError = autoSyncState.status === 'error';

                return (
                  <button
                    type="button"
                    disabled={isSyncing || (isPaused && !isAdminRole)}
                    onClick={() => {
                      if (isPaused) {
                        if (isAdminRole) setActivePage('admin');
                      } else {
                        void syncEntriesToConnectedSheet(
                          undefined,
                          undefined,
                          isAdminRole
                        ).catch(() => {});
                      }
                    }}
                    title={
                      autoSyncState.lastResultText ||
                      sheetsConfig.lastSyncSummary ||
                      'Push app records to Google Sheets'
                    }
                    className={`hidden md:inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 disabled:opacity-70 ${
                      isPaused && !isAdminRole ? 'cursor-default' : 'cursor-pointer'
                    } ${
                      isError
                        ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/50'
                        : isPaused
                        ? 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        : 'bg-emerald-50/80 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                    }`}
                  >
                    {isSyncing ? (
                      <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                    ) : (
                      <FileSpreadsheet className="w-3 h-3 shrink-0" />
                    )}
                    <span>
                      {isSyncing
                        ? 'Pushing'
                        : isError
                        ? 'Retry Push'
                        : isPaused
                        ? 'Auto-Push Off'
                        : 'Push Sheets'}
                    </span>
                  </button>
                );
              })()}

            <HeaderThemeToggle />

            <div className="hidden 2xl:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              {profile.organization && (
                <>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{profile.organization}</span>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                </>
              )}
              <span>{ROLE_DISPLAY[profile.role]}</span>
            </div>

            {activePage !== 'entry' && canEnter && (
              <button
                type="button"
                onClick={() => setActivePage('entry')}
                title="Open Daily Operation"
                aria-label="Open Daily Operation"
                className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3.5 bg-teal-700 text-white text-xs sm:text-sm font-semibold rounded-lg hover:bg-teal-800 btn-3d whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ClipboardPlus className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Operation</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setQuickModalOpen(false);
                void logout();
              }}
              title="Log Out"
              aria-label="Log Out"
              className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 dark:hover:border-rose-800 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Log Out</span>
            </button>
          </div>
        </header>

        <main className="relative z-10 flex-1 p-3 sm:p-6 lg:p-8 pb-8 max-w-[1400px] w-full mx-auto">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activePage}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {activePage === 'dashboard' && (
                <DashboardPage onNavigate={setActivePage} />
              )}
              {activePage === 'entry' && canEnter && <DailyEntryPage />}
              {activePage === 'reports' && profile.role === 'admin' && (
                <ReportsPage onNavigate={setActivePage} />
              )}
              {activePage === 'forecast' && (
                <ForecastBudgetPage onNavigate={setActivePage} />
              )}
              {activePage === 'profile' && <UserProfilePage />}
              {activePage === 'admin' && profile.role === 'admin' && (
                <AdminPage onNavigate={setActivePage} />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <QuickCommandModal
        open={quickModalOpen}
        onClose={() => setQuickModalOpen(false)}
        navItems={navItems}
        companies={quickCompanies}
        uid={user?.uid || profile?.uid || null}
        onSelectPage={setActivePage}
      />

      <OnboardingTourModal
        open={showOnboardingTour}
        role={profile.role}
        userName={profile.name}
        onComplete={() => void completeOnboardingTour()}
        onNavigate={setActivePage}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ThemeProvider>
          <AppProvider>
            <WorkspaceShell />
          </AppProvider>
        </ThemeProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
