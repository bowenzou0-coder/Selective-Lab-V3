import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Flag,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import {
  api,
  peekCachedResource,
  type AccountDeleteResponse,
  type ApiError,
  type LearnerDailySettingsView,
  type StudentSettingsResponse,
} from '../api';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { NumericInput } from './ui/NumericInput';
import { Skeleton, SkeletonRegion } from './ui/Skeleton';
import { StatusBanner } from './ui/StatusBanner';
import { Toast } from './ui/Toast';
import { useI18n } from '../i18n';
import { useUndoableState, useUndoRedoShortcuts } from '../undoHistory';
import { SegmentedControl } from './ui/SegmentedControl';
import {
  DAILY_PLAN_LIMITS,
  DEFAULT_AUTO_CALIBRATE,
  DEFAULT_LEARNING_CONFIG,
  type DailyFocusPlan,
  type QuestionFlagRecord,
  type SectionCode,
} from '../../shared/contracts';

export interface SettingsViewProps {
  onAccountDeleted: (result?: AccountDeleteResponse) => void;
  onReplayTour: () => void;
}

const FALLBACK_DAILY: LearnerDailySettingsView = {
  autoCalibrate: { ...DEFAULT_AUTO_CALIBRATE },
  dailyQuestionLimitBySection: { ...DEFAULT_LEARNING_CONFIG.sessionDefaults.dailyQuestionLimitBySection },
  dailyGoalMinutes: DEFAULT_LEARNING_CONFIG.sessionDefaults.dailyGoalMinutes,
  sectionDrillQuestionCount: DEFAULT_LEARNING_CONFIG.sessionDefaults.sectionDrillQuestionCount,
  sectionDrillTimeMinutes: DEFAULT_LEARNING_CONFIG.sessionDefaults.sectionDrillTimeMinutes,
};

/** Mirrors the daily-plan card and the stacked settings sections below it. */
function SettingsSkeleton({ title, subtitle, label }: { title: string; subtitle: string; label: string }) {
  return (
    <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-8 max-w-[728px] mx-auto text-ink">
      <header className="space-y-1">
        <h1 className="font-serif-display font-normal text-[32px] leading-[38px] sm:text-[44px] sm:leading-[50px] tracking-[-0.01em] text-ink">
          {title}
        </h1>
        <p className="text-[16px] leading-6 text-ink-soft">{subtitle}</p>
      </header>
      <SkeletonRegion label={label} className="space-y-8">
        <section className="rounded-[16px] border border-line bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <Skeleton className="h-[24px] w-56 max-w-full" />
              <Skeleton className="h-[13px] w-72 max-w-full" />
            </div>
            <Skeleton className="h-[36px] w-40 rounded-[12px]" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((field) => (
              <div key={field} className="space-y-1.5">
                <Skeleton className="h-[12px] w-16" />
                <Skeleton className="h-[38px] w-full rounded-[10px]" />
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2.5">
            <Skeleton className="h-[36px] w-28 rounded-[10px]" />
            <Skeleton className="h-[36px] w-32 rounded-[10px]" />
          </div>
        </section>
        {[0, 1].map((card) => (
          <section key={card} className="rounded-[16px] bg-white border border-line p-6 space-y-4">
            <Skeleton className="h-[20px] w-48" />
            <Skeleton className="h-[13px] w-full max-w-lg" />
            <Skeleton className="h-[13px] w-2/3 max-w-md" />
          </section>
        ))}
      </SkeletonRegion>
    </main>
  );
}

export function SettingsView({ onAccountDeleted, onReplayTour }: SettingsViewProps) {
  const { t, sectionShortLabel, skillName, formatDate } = useI18n();
  // Paint the cached settings at once; the mount request revalidates in the background.
  const [initialSettings] = useState<StudentSettingsResponse | null>(() => peekCachedResource('settings') ?? null);
  const [data, setData] = useState<StudentSettingsResponse | null>(initialSettings);
  const {
    value: form,
    setValue: setForm,
    reset: resetFormHistory,
    undo: undoForm,
    redo: redoForm,
  } = useUndoableState<LearnerDailySettingsView>(initialSettings?.effectiveConfig ?? FALLBACK_DAILY);
  const [savedForm, setSavedForm] = useState<LearnerDailySettingsView>(
    initialSettings?.effectiveConfig ?? FALLBACK_DAILY
  );
  const [todayPlan, setTodayPlan] = useState<DailyFocusPlan | null>(initialSettings?.dailyFocusPlan ?? null);
  const [flags, setFlags] = useState<QuestionFlagRecord[]>(initialSettings?.flags ?? []);
  const [loading, setLoading] = useState(initialSettings === null);
  const [saving, setSaving] = useState(false);
  const [recalibrating, setRecalibrating] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Study data reset confirmation
  const [resetOpen, setResetOpen] = useState(false);
  const [resetInput, setResetInput] = useState('');
  const [resetting, setResetting] = useState(false);

  // Flag withdrawal confirmation
  const [withdrawTarget, setWithdrawTarget] = useState<QuestionFlagRecord | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);

  // Account deletion confirmation
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteInput, setDeleteInput] = useState('');
  const [deleting, setDeleting] = useState(false);

  const formRef = useRef(form);
  const savedFormRef = useRef(savedForm);
  const hasDataRef = useRef(initialSettings !== null);
  useEffect(() => {
    formRef.current = form;
    savedFormRef.current = savedForm;
  }, [form, savedForm]);

  const loadSettings = useCallback(async (force = false) => {
    if (!hasDataRef.current) setLoading(true);
    try {
      const res = await api.getStudentSettings({ force });
      // Never clobber unsaved edits with a background refresh.
      const dirty = JSON.stringify(formRef.current) !== JSON.stringify(savedFormRef.current);
      hasDataRef.current = true;
      setData(res);
      if (!dirty) resetFormHistory(res.effectiveConfig);
      setSavedForm(res.effectiveConfig);
      setTodayPlan(res.dailyFocusPlan);
      setFlags(res.flags || []);
    } catch (err) {
      if (!hasDataRef.current) setError(err instanceof Error ? err.message : 'Unable to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const isLocked = Boolean(data?.adminOverrideLocked && data.role !== 'admin');

  useUndoRedoShortcuts({
    enabled: !loading && !isLocked && !saving,
    onUndo: () => {
      if (!undoForm()) return false;
      setNotice(t('common.undidSetting'));
      return true;
    },
    onRedo: () => {
      if (!redoForm()) return false;
      setNotice(t('common.redidSetting'));
      return true;
    },
  });
  const hasPersonalPrefs = Boolean(
    data?.preferences?.autoCalibrate ||
      data?.preferences?.dailyQuestionLimitBySection ||
      data?.preferences?.dailyGoalMinutes ||
      data?.preferences?.sectionDrillQuestionCount ||
      data?.preferences?.sectionDrillTimeMinutes
  );

  const updateAuto = (patch: Partial<LearnerDailySettingsView['autoCalibrate']>) => {
    setForm((prev) => {
      const merged = { ...prev.autoCalibrate, ...patch };
      if (merged.minDailyQuestions > merged.maxDailyQuestions) {
        merged.maxDailyQuestions = merged.minDailyQuestions;
      }
      return { ...prev, autoCalibrate: merged };
    });
  };

  const updateLimit = (section: SectionCode, value: number) => {
    setForm((prev) => ({
      ...prev,
      dailyQuestionLimitBySection: {
        ...prev.dailyQuestionLimitBySection,
        [section]: value,
      },
    }));
  };

  const handleSavePlan = async () => {
    if (isLocked) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.saveStudentDailyPlan(form);
      setForm(res.effectiveConfig);
      setSavedForm(res.effectiveConfig);
      setData((prev) =>
        prev
          ? {
              ...prev,
              preferences: res.preferences,
              effectiveConfig: res.effectiveConfig,
              adminOverrideLocked: res.adminOverrideLocked,
            }
          : prev
      );
      setNotice(t('settings.savedNotice'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save daily plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPlanDefaults = async () => {
    if (isLocked) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await api.saveStudentDailyPlan({ resetToDefaults: true });
      setForm(res.effectiveConfig);
      setSavedForm(res.effectiveConfig);
      setData((prev) =>
        prev
          ? {
              ...prev,
              preferences: res.preferences,
              effectiveConfig: res.effectiveConfig,
              adminOverrideLocked: res.adminOverrideLocked,
            }
          : prev
      );
      setNotice(t('settings.savedNotice'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore default plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecalibrate = async () => {
    setRecalibrating(true);
    setError('');
    setNotice('');
    try {
      const res = await api.recalibrateStudentDailyPlan(
        isLocked ? undefined : { autoCalibrate: form.autoCalibrate }
      );
      if (res.plan) setTodayPlan(res.plan);
      if (res.effectiveConfig) {
        setForm(res.effectiveConfig);
        setSavedForm(res.effectiveConfig);
      }
      setNotice(t('settings.recalibratedNotice'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to recalibrate today’s mix.');
    } finally {
      setRecalibrating(false);
    }
  };

  const handleConfirmWithdrawFlag = async () => {
    const target = withdrawTarget;
    if (!target || withdrawing) return;
    setWithdrawing(true);
    setError('');
    setNotice('');
    try {
      await api.withdrawStudentFlag(target.flagId);
      setFlags((prev) => prev.filter((f) => f.flagId !== target.flagId));
      setNotice(t('settings.flagWithdrawn'));
    } catch (err) {
      const status = (err as ApiError)?.status;
      if (status === 409) {
        // An admin got there first: show it as reviewed rather than leaving a stale Withdraw button.
        setFlags((prev) => prev.map((f) => (f.flagId === target.flagId ? { ...f, status: 'resolved' } : f)));
        setError(t('settings.flagAlreadyReviewed'));
      } else if (status === 404) {
        setFlags((prev) => prev.filter((f) => f.flagId !== target.flagId));
        setError(t('settings.flagWithdrawError'));
      } else {
        setError(t('settings.flagWithdrawError'));
      }
    } finally {
      setWithdrawing(false);
      setWithdrawTarget(null);
    }
  };

  const handleConfirmResetProgress = async () => {
    if (resetInput.trim().toUpperCase() !== 'RESET') return;
    setResetting(true);
    setError('');
    setNotice('');
    try {
      await api.resetOwnStudyProgress('RESET');
      setResetOpen(false);
      setResetInput('');
      setNotice(t('settings.resetSuccess'));
      await loadSettings(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset study progress.');
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (deleteInput.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setError('');
    try {
      const result = await api.deleteOwnAccount('DELETE');
      onAccountDeleted(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
      setDeleting(false);
    }
  };

  if (loading && !data) {
    return <SettingsSkeleton title={t('settings.title')} subtitle={t('settings.subtitle')} label={t('settings.loading')} />;
  }

  const decidedLimits = todayPlan?.dailyQuestionLimitBySection ?? form.dailyQuestionLimitBySection;
  const decidedTotal =
    (decidedLimits.READ || 0) +
    (decidedLimits.MATH || 0) +
    (decidedLimits.THINK || 0) +
    (decidedLimits.WRIT || 0);
  const manualTotal =
    (form.dailyQuestionLimitBySection.READ || 0) +
    (form.dailyQuestionLimitBySection.MATH || 0) +
    (form.dailyQuestionLimitBySection.THINK || 0) +
    (form.dailyQuestionLimitBySection.WRIT || 0);
  const counts = data?.progressCounts;

  return (
    <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-8 max-w-[728px] mx-auto text-ink">
      <header className="space-y-1">
        <h1 className="font-serif-display font-normal text-[32px] leading-[38px] sm:text-[44px] sm:leading-[50px] tracking-[-0.01em] text-ink">
          {t('settings.title')}
        </h1>
        <p className="text-[16px] leading-6 text-ink-soft">{t('settings.subtitle')}</p>
      </header>

      <Toast message={notice} onDismiss={() => setNotice('')} dismissLabel={t('admin.dismissNotice')} />
      {error && (
        <StatusBanner onDismiss={() => setError('')} dismissLabel={t('admin.dismissError')}>
          {error}
        </StatusBanner>
      )}

      {/* 1. Personal Daily Practice Plan */}
      <section
        className={`rounded-[16px] border p-6 space-y-5 transition-colors ${
          form.autoCalibrate.enabled
            ? 'bg-select/70 border-line'
            : 'bg-white border-line'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="w-4 h-4 text-ink shrink-0" />
              <h2 className="font-sans-display font-semibold text-[20px] tracking-[-0.015em] text-ink">
                {t('settings.dailyTitle')}
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-sans-display font-semibold ${
                  isLocked
                    ? 'bg-shell text-ink border border-line-strong'
                    : hasPersonalPrefs
                      ? 'bg-white text-ink border border-line'
                      : 'bg-shell text-ink-soft'
                }`}
              >
                {isLocked && <Lock className="w-3 h-3" />}
                <span>
                  {isLocked
                    ? t('settings.lockedBadge')
                    : hasPersonalPrefs
                      ? t('settings.personalBadge')
                      : t('settings.defaultBadge')}
                </span>
              </span>
            </div>
            <p className="text-[13px] text-ink-soft">{t('settings.dailySubtitle')}</p>
          </div>

          <SegmentedControl
            ariaLabel={t('settings.dailyTitle')}
            disabled={isLocked}
            value={form.autoCalibrate.enabled ? 'auto' : 'manual'}
            onChange={(mode) => updateAuto({ enabled: mode === 'auto' })}
            options={[
              { value: 'auto', label: t('cfg.modeAuto') },
              { value: 'manual', label: t('cfg.modeManual') },
            ]}
          />
        </div>

        {isLocked && (
          <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 text-xs text-ink-soft flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-ink shrink-0" />
            <span>{t('settings.lockedNote')}</span>
          </div>
        )}

        {form.autoCalibrate.enabled ? (
          <div className="space-y-4">
            <p className="text-[13px] text-ink-soft">{t('cfg.autoDesc')}</p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="rounded-[12px] bg-white border border-line p-3.5 space-y-1.5">
                <label htmlFor="settings-min-q" className="block text-xs font-sans-display font-semibold text-ink">
                  {t('cfg.minDailyQ')}
                </label>
                <NumericInput
                  id="settings-min-q"
                  integer
                  showRange
                  stepper
                  label={t('cfg.minDailyQ')}
                  value={form.autoCalibrate.minDailyQuestions}
                  min={DAILY_PLAN_LIMITS.minDailyQuestionsMin}
                  max={DAILY_PLAN_LIMITS.minDailyQuestionsMax}
                  disabled={isLocked}
                  onCommit={(v) => updateAuto({ minDailyQuestions: v })}
                />
              </div>

              <div className="rounded-[12px] bg-white border border-line p-3.5 space-y-1.5">
                <label htmlFor="settings-max-q" className="block text-xs font-sans-display font-semibold text-ink">
                  {t('cfg.maxDailyQ')}
                </label>
                <NumericInput
                  id="settings-max-q"
                  integer
                  showRange
                  stepper
                  label={t('cfg.maxDailyQ')}
                  value={form.autoCalibrate.maxDailyQuestions}
                  min={form.autoCalibrate.minDailyQuestions}
                  max={DAILY_PLAN_LIMITS.maxDailyQuestionsMax}
                  disabled={isLocked}
                  onCommit={(v) => updateAuto({ maxDailyQuestions: v })}
                />
              </div>

              <div className="rounded-[12px] bg-white border border-line p-3.5 flex flex-col justify-between gap-2">
                <span className="text-xs font-sans-display font-semibold text-ink">
                  {t('cfg.writingScheduling')}
                </span>
                <label className="inline-flex items-center gap-2 text-xs text-ink-soft cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isLocked}
                    checked={form.autoCalibrate.includeWriting}
                    onChange={(e) => updateAuto({ includeWriting: e.target.checked })}
                    className="accent-ink"
                  />
                  <span>{t('cfg.includeWriting')}</span>
                </label>
              </div>
            </div>

            {/* Today's Decided Mix */}
            <div className="rounded-[14px] bg-white border border-line p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-sans-display font-semibold text-ink">
                  {t('cfg.decidedMixTitle', {
                    total: decidedTotal,
                    minutes: todayPlan?.dailyGoalMinutes ?? form.dailyGoalMinutes,
                  })}
                </div>
                <button
                  type="button"
                  disabled={recalibrating}
                  onClick={handleRecalibrate}
                  className="min-h-11 px-3.5 rounded-[10px] border border-line-strong bg-canvas hover:bg-shell text-ink text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${recalibrating ? 'animate-spin' : ''}`} />
                  <span>{recalibrating ? t('cfg.recalibratingBtn') : t('cfg.recalibrateBtn')}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => (
                  <div key={sec} className="rounded-[10px] bg-canvas border border-line px-3 py-2">
                    <div className="text-[11px] text-ink-muted">{sectionShortLabel(sec)}</div>
                    <div className="font-serif-display font-normal text-[22px] text-ink tabular-nums">
                      {decidedLimits[sec] ?? 0}
                    </div>
                  </div>
                ))}
              </div>

              {todayPlan && (
                <div className="space-y-2 pt-0.5">
                  {todayPlan.focusSkillIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {todayPlan.focusSkillIds.map((sid) => (
                        <span
                          key={sid}
                          className="px-2.5 py-0.5 rounded-full bg-shell text-xs font-medium text-ink"
                        >
                          {skillName(sid)}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-ink-soft leading-relaxed">{todayPlan.rationale}</p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] text-ink-soft">{t('cfg.manualDesc')}</p>
              <span className="px-2.5 py-1 rounded-full bg-shell text-xs font-medium text-ink tabular-nums">
                {t('cfg.questionsPerDay', { count: manualTotal })}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => (
                <div key={sec} className="space-y-1">
                  <label htmlFor={`settings-manual-${sec}`} className="block text-xs font-medium text-ink-soft">
                    {t('cfg.sectionPerDay', { section: sectionShortLabel(sec) })}
                  </label>
                  <NumericInput
                    id={`settings-manual-${sec}`}
                    integer
                    showRange
                    stepper
                    label={t('cfg.sectionPerDay', { section: sectionShortLabel(sec) })}
                    value={form.dailyQuestionLimitBySection[sec]}
                    min={0}
                    max={sec === 'WRIT' ? DAILY_PLAN_LIMITS.manualWritingMax : DAILY_PLAN_LIMITS.manualSectionMax}
                    disabled={isLocked}
                    onCommit={(v) => updateLimit(sec, v)}
                  />
                </div>
              ))}
              <div className="space-y-1">
                <label htmlFor="settings-goal-min" className="block text-xs font-medium text-ink-soft">
                  {t('cfg.dailyGoalMin')}
                </label>
                <NumericInput
                  id="settings-goal-min"
                  integer
                  showRange
                  stepper
                  label={t('cfg.dailyGoalMin')}
                  value={form.dailyGoalMinutes}
                  min={DAILY_PLAN_LIMITS.dailyGoalMinutesMin}
                  max={DAILY_PLAN_LIMITS.dailyGoalMinutesMax}
                  disabled={isLocked}
                  onCommit={(v) => setForm((prev) => ({ ...prev, dailyGoalMinutes: v }))}
                />
              </div>
            </div>
          </div>
        )}

        {/* Section Drill Defaults */}
        <div className="pt-4 border-t border-stone/80 space-y-3">
          <div>
            <h3 className="font-sans-display font-semibold text-sm text-ink">
              {t('settings.drillSectionTitle')}
            </h3>
            <p className="text-xs text-ink-soft">{t('settings.drillSectionSub')}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1">
              <label htmlFor="settings-drill-count" className="block text-xs font-medium text-ink-soft">
                {t('cfg.drillCountLabel')}
              </label>
              <NumericInput
                id="settings-drill-count"
                integer
                showRange
                stepper
                label={t('cfg.drillCountLabel')}
                value={form.sectionDrillQuestionCount}
                min={3}
                max={40}
                disabled={isLocked}
                onCommit={(v) => setForm((prev) => ({ ...prev, sectionDrillQuestionCount: v }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="settings-drill-min" className="block text-xs font-medium text-ink-soft">
                {t('cfg.drillMinutesLabel')}
              </label>
              <NumericInput
                id="settings-drill-min"
                integer
                showRange
                stepper
                label={t('cfg.drillMinutesLabel')}
                value={form.sectionDrillTimeMinutes}
                min={3}
                max={60}
                disabled={isLocked}
                onCommit={(v) => setForm((prev) => ({ ...prev, sectionDrillTimeMinutes: v }))}
              />
            </div>
          </div>
        </div>

        {!isLocked && (
          <div className="pt-2">
            {JSON.stringify(form) !== JSON.stringify(savedForm) ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-white border border-ink/25 px-4 py-3 shadow-[0_2px_10px_rgba(31,30,29,0.06)]">
                <div className="inline-flex items-center gap-2 text-xs font-sans-display font-semibold text-ink">
                  <span className="w-2 h-2 rounded-full bg-ink shrink-0" aria-hidden="true" />
                  <span>{t('settings.unsavedChanges')}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setForm(savedForm)}
                    className="min-h-11 px-3.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink-soft cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] disabled:opacity-50"
                  >
                    {t('settings.discardChanges')}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSavePlan}
                    className="min-h-11 px-5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? t('settings.savingPlan') : t('settings.savePlan')}</span>
                  </button>
                </div>
              </div>
            ) : hasPersonalPrefs ? (
              <div className="flex items-center justify-between gap-3 text-xs text-ink-muted">
                <span>{t('settings.allSaved')}</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleResetPlanDefaults}
                  className="inline-flex min-h-11 items-center gap-1 px-1 font-sans-display font-semibold text-ink-soft hover:text-ink cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t('settings.resetToDefaults')}</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 2. Your Study Data */}
      <section className="rounded-[16px] bg-white border border-line p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-sans-display font-semibold text-[20px] tracking-[-0.015em] text-ink">
              {t('settings.studyDataTitle')}
            </h2>
            <p className="text-[13px] text-ink-soft">{t('settings.studyDataSub')}</p>
          </div>
          {counts && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-select text-ink text-xs font-medium tabular-nums whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>{t('data.bankPreserved', { count: counts.bankQuestionsCount })}</span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-[12px] bg-canvas border border-line px-4 py-3">
            <div className="text-xs text-ink-muted">{t('data.testSessions')}</div>
            <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
              {counts?.sessionsCount ?? 0}
            </div>
          </div>
          <div className="rounded-[12px] bg-canvas border border-line px-4 py-3">
            <div className="text-xs text-ink-muted">{t('data.questionAttempts')}</div>
            <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
              {counts?.attemptsCount ?? 0}
            </div>
          </div>
          <div className="rounded-[12px] bg-canvas border border-line px-4 py-3">
            <div className="text-xs text-ink-muted">{t('data.masteryRecords')}</div>
            <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
              {counts?.evidenceCount ?? 0}
            </div>
          </div>
          <div className="rounded-[12px] bg-canvas border border-line px-4 py-3">
            <div className="text-xs text-ink-muted">{t('data.writingSubmissions')}</div>
            <div className="mt-0.5 font-serif-display font-normal text-[26px] text-ink tabular-nums">
              {counts?.writingCount ?? 0}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="min-h-11 px-4 rounded-[10px] border border-repair-text/35 bg-repair-bg hover:bg-repair-text hover:text-white text-repair-text text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 transition-[background-color,color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('data.resetProgressBtn')}</span>
          </button>
        </div>
      </section>

      {/* 3. Your Flagged Questions */}
      <section className="rounded-[16px] bg-white border border-line p-6 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Flag className="w-4 h-4 text-ink" />
            <h2 className="font-sans-display font-semibold text-[18px] text-ink">
              {t('settings.flagsTitle')}
            </h2>
          </div>
          <p className="text-[13px] text-ink-soft">{t('settings.flagsSub')}</p>
        </div>

        {flags.length === 0 ? (
          <p className="text-xs text-ink-muted">{t('settings.flagsEmpty')}</p>
        ) : (
          <div className="divide-y divide-line border-t border-b border-line">
            {flags.map((flag) => (
              <div key={flag.flagId} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="font-mono-code font-semibold text-ink break-all">
                    {flag.questionId}
                  </div>
                  <div className="text-ink-soft break-words">
                    {flag.reason}
                    {flag.notes ? ` — ${flag.notes}` : ''}
                  </div>
                  <div className="text-[11px] text-ink-muted tabular-nums">
                    {formatDate(flag.createdAt, true)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-sans-display font-semibold ${
                      flag.status === 'resolved'
                        ? 'bg-mastered-bg text-mastered-text'
                        : 'bg-shell text-ink'
                    }`}
                  >
                    {flag.status === 'resolved' ? t('settings.flagResolved') : t('settings.flagOpen')}
                  </span>
                  {flag.status === 'open' && (
                    <button
                      type="button"
                      onClick={() => setWithdrawTarget(flag)}
                      aria-label={t('settings.flagWithdrawAria', { id: flag.questionId })}
                      className="min-h-11 px-3 rounded-[8px] border border-line-strong bg-white hover:bg-shell text-[12px] font-sans-display font-semibold text-ink cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.97]"
                    >
                      {t('settings.flagWithdraw')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Replay Guided Walkthrough */}
      <section className="rounded-[16px] bg-canvas border border-line p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-[10px] bg-select text-ink flex items-center justify-center shrink-0">
            <Compass className="w-4 h-4" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <h2 className="font-sans-display font-semibold text-[15px] text-ink">
              {t('settings.tourTitle')}
            </h2>
            <p className="text-xs text-ink-soft">{t('settings.tourSub')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onReplayTour}
          className="min-h-11 px-4 rounded-[10px] border border-line-strong bg-white hover:bg-shell text-xs font-sans-display font-semibold text-ink cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] whitespace-nowrap shrink-0"
        >
          {t('settings.replayTour')}
        </button>
      </section>

      {/* 5. Account & Delete Account */}
      <section className="rounded-[16px] bg-white border border-line p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-shell text-ink flex items-center justify-center shrink-0">
              <UserRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs text-ink-muted">{t('settings.accountSignedInAs')}</div>
              <div className="font-sans-display font-semibold text-sm text-ink truncate">
                {data?.email || data?.studentId}
              </div>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-shell text-xs font-medium text-ink-soft">
            {data?.role === 'admin' ? t('learners.adminRoleTag') : t('learners.studentRoleTag')}
          </span>
        </div>

        <div className="space-y-3">
          <div className="space-y-1">
            <h2 className="font-sans-display font-semibold text-[16px] text-repair-text">
              {t('settings.deleteAccountTitle')}
            </h2>
            <p className="text-xs text-ink-soft leading-relaxed max-w-2xl">
              {t('settings.deleteAccountSub')}
            </p>
          </div>

          {data?.isLocalPinAccount && (
            <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 text-xs text-ink-soft leading-relaxed">
              {t('settings.localPinDeleteNote', { studentId: data.studentId })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="min-h-11 px-4 rounded-[10px] border border-repair-text/35 bg-repair-bg hover:bg-repair-text hover:text-white text-repair-text text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 transition-[background-color,color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('settings.deleteAccountBtn')}</span>
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={withdrawTarget !== null}
        title={t('settings.flagWithdrawTitle')}
        description={t('settings.flagWithdrawBody')}
        busy={withdrawing}
        confirmLabel={withdrawing ? t('settings.flagWithdrawing') : t('settings.flagWithdrawConfirm')}
        cancelLabel={t('home.modalCancel')}
        onConfirm={() => void handleConfirmWithdrawFlag()}
        onClose={() => setWithdrawTarget(null)}
      >
        {withdrawTarget && (
          <div className="rounded-[12px] border border-line bg-canvas p-3 text-xs space-y-0.5">
            <div className="font-mono-code font-semibold text-ink break-all">{withdrawTarget.questionId}</div>
            <div className="text-ink-soft break-words">{withdrawTarget.reason}</div>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={resetOpen}
        tone="danger"
        icon={<AlertTriangle className="w-4 h-4" />}
        title={t('data.resetConfirmTitle')}
        busy={resetting}
        confirmDisabled={resetInput.trim().toUpperCase() !== 'RESET'}
        confirmLabel={resetting ? t('data.clearing') : t('data.confirmReset')}
        cancelLabel={t('home.modalCancel')}
        onConfirm={() => void handleConfirmResetProgress()}
        onClose={() => {
          setResetOpen(false);
          setResetInput('');
        }}
      >
        <div className="space-y-2 rounded-[12px] bg-repair-bg border border-repair-text/25 p-3.5">
          <p className="text-xs text-repair-text leading-relaxed">
            {t('data.resetConfirmPrefix')} <strong className="font-mono-code">RESET</strong>{' '}
            {t('data.resetConfirmSuffix')}
          </p>
          {error && (
            <p role="alert" className="text-xs font-medium text-repair-text">
              {error}
            </p>
          )}
          <input
            type="text"
            data-autofocus
            aria-label={t('data.resetPlaceholder')}
            value={resetInput}
            onChange={(e) => setResetInput(e.target.value)}
            placeholder={t('data.resetPlaceholder')}
            className="w-full min-h-11 px-3 py-2 rounded-[10px] border border-repair-text/40 bg-white text-xs font-mono-code text-ink focus:outline-none focus:border-repair-text"
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteOpen}
        tone="danger"
        icon={<AlertTriangle className="w-4 h-4" />}
        title={t('settings.deleteConfirmTitle')}
        busy={deleting}
        confirmDisabled={deleteInput.trim().toUpperCase() !== 'DELETE'}
        confirmLabel={deleting ? t('settings.deletingAccount') : t('settings.confirmDeleteBtn')}
        cancelLabel={t('home.modalCancel')}
        onConfirm={() => void handleConfirmDeleteAccount()}
        onClose={() => {
          setDeleteOpen(false);
          setDeleteInput('');
        }}
      >
        <div className="space-y-2 rounded-[12px] bg-repair-bg border border-repair-text/25 p-3.5">
          <p className="text-xs text-repair-text leading-relaxed">
            {t('settings.deleteConfirmPrefix')} <strong className="font-mono-code">DELETE</strong>{' '}
            {t('settings.deleteConfirmSuffix')}
          </p>
          {error && (
            <p role="alert" className="text-xs font-medium text-repair-text">
              {error}
            </p>
          )}
          <input
            type="text"
            data-autofocus
            aria-label={t('settings.deletePlaceholder')}
            value={deleteInput}
            onChange={(e) => setDeleteInput(e.target.value)}
            placeholder={t('settings.deletePlaceholder')}
            className="w-full min-h-11 px-3 py-2 rounded-[10px] border border-repair-text/40 bg-white text-xs font-mono-code text-ink focus:outline-none focus:border-repair-text"
          />
        </div>
      </ConfirmDialog>
    </main>
  );
}
