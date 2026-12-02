import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ClipboardPlus,
  Compass,
  FileText,
  Palette,
  Sparkles,
  TrendingUp,
  UserCircle,
  X,
} from 'lucide-react';
import { APP_NAME } from '../config';
import type { ActivePage, UserRole } from '../types';

interface TourStep {
  id: string;
  badge: string;
  title: string;
  description: string;
  highlights: string[];
  icon: React.ReactNode;
  page?: ActivePage;
}

interface OnboardingTourModalProps {
  open: boolean;
  role: UserRole;
  userName?: string;
  onComplete: () => void;
  onNavigate?: (page: ActivePage) => void;
}

export function OnboardingTourModal({
  open,
  role,
  userName,
  onComplete,
  onNavigate,
}: OnboardingTourModalProps) {
  const [stepIndex, setStepIndex] = useState(0);

  const steps = useMemo<TourStep[]>(() => {
    const canEnter = role === 'admin' || role === 'entry';
    const isAdmin = role === 'admin';
    const firstName = (userName || '').trim().split(/\s+/)[0];

    const list: TourStep[] = [
      {
        id: 'welcome',
        badge: 'Welcome',
        title: firstName
          ? `Welcome to ${APP_NAME}, ${firstName}`
          : `Welcome to ${APP_NAME}`,
        description:
          'Your centralized workspace for monitoring daily utility consumption, cost efficiency, and plant performance across all assigned factories.',
        highlights: [
          'Use the top filter bar to narrow by date range, factory, or utility.',
          'In Daily Utility Cost Trend (BDT), use the All Utilities dropdown to inspect part-by-part trends for any single utility.',
        ],
        icon: <BarChart3 className="w-5 h-5 text-teal-700 dark:text-teal-300" />,
        page: 'dashboard',
      },
    ];

    if (canEnter) {
      list.push({
        id: 'operation',
        badge: 'Daily Operation',
        title: 'Log Daily Utility & Plant Readings',
        description:
          'Record daily meter readings, operating hours, grid Peak/Off-Peak kWh, boiler steam, generator fuel, and water pumps in one unified form.',
        highlights: [
          'Changes auto-save as you type and calculate unit rates automatically.',
          'Review historical daily entries and export records from the bottom ledger.',
        ],
        icon: <ClipboardPlus className="w-5 h-5 text-sky-700 dark:text-sky-300" />,
        page: 'entry',
      });
    }

    list.push({
      id: 'forecast',
      badge: 'Forecast & Carbon',
      title: 'Budgets, Burn Pace & CO₂ Footprint',
      description:
        'Track month-end spend projections against monthly factory budgets, inspect daily burn velocity, and analyze carbon emissions.',
      highlights: [
        'Spot budget variance early with month-to-date pace trajectories.',
        'Model cost scenarios to estimate savings across utilities.',
      ],
      icon: <TrendingUp className="w-5 h-5 text-emerald-700 dark:text-emerald-300" />,
      page: 'forecast',
    });

    if (isAdmin) {
      list.push({
        id: 'reports',
        badge: 'Admin Only',
        title: 'Executive Reports & Automated Mail',
        description:
          'Generate print-ready operational summaries, verify audit coverage, and dispatch daily executive mail briefs from one place.',
        highlights: [
          'Reports & Mail is exclusively visible to Administrators.',
          'Configure scheduled recipients and preview desktop/mobile email layouts.',
        ],
        icon: <FileText className="w-5 h-5 text-amber-700 dark:text-amber-300" />,
        page: 'reports',
      });
    }

    list.push({
      id: 'profile-theme',
      badge: 'Personalize',
      title: 'Profile Photo, Equipment Specs & Themes',
      description:
        'Add a profile photo, manage your organization details, inspect facility equipment specs, and switch between Light and Dark themes anytime.',
      highlights: [
        'Light theme is enabled by default — toggle Light/Dark anytime from the header or User Profile.',
        'Press Ctrl+K (or ⌘K) anywhere for quick page navigation and theme switching.',
      ],
      icon: <UserCircle className="w-5 h-5 text-teal-700 dark:text-teal-300" />,
      page: 'profile',
    });

    return list;
  }, [role, userName]);

  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onComplete();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onComplete]);

  const currentStep = steps[Math.min(stepIndex, steps.length - 1)];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= steps.length - 1;

  const handleFinishAndClose = () => {
    onComplete();
  };

  return (
    <AnimatePresence>
      {open && currentStep && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 dark:bg-slate-950/75 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-tour-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Header Strip */}
            <div className="px-5 py-4 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800 flex items-center justify-center shrink-0">
                  <Compass className="w-4 h-4 text-teal-700 dark:text-teal-300" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                    Quick Workspace Tour · {stepIndex + 1} of {steps.length}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    One-time walkthrough for your account
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleFinishAndClose}
                aria-label="Skip and close tour"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 space-y-5">
              {/* Progress Bar */}
              <div className="flex items-center gap-1.5">
                {steps.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStepIndex(idx)}
                    aria-label={`Go to step ${idx + 1}: ${s.title}`}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      idx === stepIndex
                        ? 'flex-1 bg-teal-700 dark:bg-teal-400'
                        : idx < stepIndex
                        ? 'w-7 bg-teal-500/60 dark:bg-teal-600'
                        : 'w-5 bg-slate-200 dark:bg-slate-700'
                    }`}
                  />
                ))}
              </div>

              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={currentStep.id}
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-4"
                >
                  <div className="flex items-start gap-3.5">
                    <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                      {currentStep.icon}
                    </div>
                    <div className="space-y-1 min-w-0">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-teal-700 dark:text-teal-300">
                        <Sparkles className="w-3 h-3" />
                        {currentStep.badge}
                      </span>
                      <h2
                        id="onboarding-tour-title"
                        className="text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug"
                      >
                        {currentStep.title}
                      </h2>
                    </div>
                  </div>

                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {currentStep.description}
                  </p>

                  <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-xl p-3.5 space-y-2.5">
                    {currentStep.highlights.map((tip, i) => (
                      <div key={i} className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                        <CheckCircle2 className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                        <span>{tip}</span>
                      </div>
                    ))}
                  </div>

                  {currentStep.page && onNavigate && (
                    <div className="flex items-center justify-between pt-0.5 text-xs">
                      <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                        <Palette className="w-3.5 h-3.5" />
                        Preview behind or jump directly:
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate(currentStep.page!)}
                        className="font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                      >
                        View Section →
                      </button>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Footer Actions */}
            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleFinishAndClose}
                className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                Skip Tour (Don’t show again)
              </button>

              <div className="flex items-center gap-2">
                {!isFirst && (
                  <button
                    type="button"
                    onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back
                  </button>
                )}

                {isLast ? (
                  <button
                    type="button"
                    onClick={handleFinishAndClose}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg btn-3d transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Finish Tour
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStepIndex((i) => Math.min(steps.length - 1, i + 1))}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg btn-3d transition-colors cursor-pointer"
                  >
                    Next
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
