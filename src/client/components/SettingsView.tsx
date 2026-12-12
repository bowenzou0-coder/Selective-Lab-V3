import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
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
import { PAGE_MAIN_CLASS, PageHeader } from './ui/PageHeader';
import { SECTION_ORDER, SECTION_TONE } from '../sectionTheme';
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

const SETTINGS_CARD = 'rounded-[20px] border border-line bg-white p-5 sm:p-6';
const SETTINGS_H2 = 'font-sans-display font-semibold text-[20px] leading-[26px] tracking-[-0.015em] text-ink';
const SETTINGS_LABEL = 'block text-sm font-sans-display font-semibold text-ink';
const SETTINGS_SECONDARY_BTN =
  'min-h-11 px-3.5 rounded-[10px] border border-line-strong hover:bg-shell text-ink text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,scale] duration-150 ease-out disabled:opacity-50';
const SETTINGS_DANGER_BTN =
  'min-h-11 px-4 rounded-[10px] border border-repair-text/35 bg-repair-bg hover:bg-repair-text hover:text-white text-repair-text text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,color,scale] duration-150 ease-out';

type SettingsPanel = 'practice' | 'flags' | 'account';
const FLAGS_PER_PAGE = 6;

export function SettingsView({ onAccountDeleted, onReplayTour }: SettingsViewProps) {
  const { t, sectionShortLabel, formatDate } = useI18n();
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
  const [panel, setPanel] = useState<SettingsPanel>('practice');
  const [flagPage, setFlagPage] = useState(0);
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
        // Recalibration saves only the automatic plan. Keep any unsaved drill edits.
        const { autoCalibrate } = res.effectiveConfig;
        setForm(prev => ({ ...prev, autoCalibrate }));
        setSavedForm(prev => ({ ...prev, autoCalibrate }));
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

  const auto = form.autoCalibrate.enabled;
  const plan = auto ? todayPlan : null;
  const mix = plan?.dailyQuestionLimitBySection ?? form.dailyQuestionLimitBySection;
  const total = SECTION_ORDER.reduce((sum, sec) => sum + (mix[sec] ?? 0), 0);
  const dirty = JSON.stringify(form) !== JSON.stringify(savedForm);
  const pages = Math.ceil(flags.length / FLAGS_PER_PAGE);
  const page = Math.max(0, Math.min(flagPage, pages - 1));
  const counts = data?.progressCounts;

  return (
    <main className={`${PAGE_MAIN_CLASS} space-y-5`}>
      <PageHeader title={t('settings.title')}>
        <SegmentedControl<SettingsPanel>
          ariaLabel={t('settings.title')}
          value={panel}
          onChange={setPanel}
          className="bg-shell border-line w-full sm:w-auto"
          segmentClassName="min-h-11 px-2 sm:px-4 flex-1"
          options={[
            { value: 'practice', label: t('settings.practiceTab') + (dirty ? ' •' : '') },
            { value: 'flags', label: t('settings.flagsTab', { count: flags.length }) },
            { value: 'account', label: t('settings.accountTab') },
          ]}
        />
      </PageHeader>

      <Toast message={notice} onDismiss={() => setNotice('')} dismissLabel={t('admin.dismissNotice')} />
      {error && (
        <StatusBanner onDismiss={() => setError('')} dismissLabel={t('admin.dismissError')}>
          {error}
        </StatusBanner>
      )}

      {loading && !data ? (
        <SkeletonRegion label={t('settings.loading')} className={`${SETTINGS_CARD} space-y-6`}>
          <Skeleton className="h-9 w-52" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-2/3" />
        </SkeletonRegion>
      ) : panel === 'practice' ? (
        <section className="grid lg:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)] rounded-[20px] border border-line bg-white">
          <div className="min-w-0 p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h2 className={SETTINGS_H2}>{t('settings.dailyTitle')}</h2>
                <span className="inline-flex items-center gap-1 text-sm text-ink-soft">
                  {isLocked ? <Lock size={14} /> : <span aria-hidden="true">·</span>}
                  {isLocked ? t('settings.lockedBadge') : hasPersonalPrefs ? t('settings.personalBadge') : t('settings.defaultBadge')}
                </span>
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
              <div className="rounded-[12px] bg-canvas border border-line px-4 py-3 text-[13px] text-ink-soft flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-ink shrink-0" />
                <span>{t('settings.lockedNote')}</span>
              </div>
            )}

            {auto ? (
              <div className="space-y-4">
                <p className="text-sm text-ink-soft">{t('cfg.autoDesc')}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="settings-min-q" className={SETTINGS_LABEL}>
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
                  <div className="space-y-1.5">
                    <label htmlFor="settings-max-q" className={SETTINGS_LABEL}>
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
                  <div className="col-span-2 sm:col-span-1 sm:space-y-1.5">
                    <span className="hidden sm:block text-sm font-sans-display font-semibold">{t('cfg.writingScheduling')}</span>
                    <label className="flex min-h-11 items-center gap-2.5 text-sm text-ink cursor-pointer has-[:disabled]:cursor-not-allowed">
                      <input
                        type="checkbox"
                        disabled={isLocked}
                        checked={form.autoCalibrate.includeWriting}
                        onChange={(e) => updateAuto({ includeWriting: e.target.checked })}
                        className="accent-ink w-4 h-4 shrink-0"
                      />
                      <span>{t('cfg.includeWriting')}</span>
                    </label>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-ink-soft">{t('cfg.manualDesc')}</p>
                  <span className="px-2.5 py-1 rounded-full bg-shell text-[12px] font-medium text-ink tabular-nums">
                    {t('cfg.questionsPerDay', { count: total })}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {SECTION_ORDER.map((sec) => (
                    <div key={sec} className="space-y-1.5">
                      <label htmlFor={`settings-manual-${sec}`} className={SETTINGS_LABEL}>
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
                  <div className="space-y-1.5">
                    <label htmlFor="settings-goal-min" className={SETTINGS_LABEL}>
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

            {/* Section drill defaults */}
            <div className="pt-4 border-t border-line space-y-3">
              <div className="space-y-0.5">
                <h3 className="font-sans-display font-semibold text-[16px] leading-[22px] text-ink">
                  {t('settings.drillSectionTitle')}
                </h3>
                <p className="text-sm text-ink-soft">{t('settings.drillSectionSub')}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="settings-drill-count" className={SETTINGS_LABEL}>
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
                <div className="space-y-1.5">
                  <label htmlFor="settings-drill-min" className={SETTINGS_LABEL}>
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
          </div>
          <aside className="order-last lg:order-none border-t lg:border-t-0 lg:border-l border-line p-4 sm:p-6 space-y-3 lg:space-y-4">
            <div className="space-y-1">
              <h2 className={SETTINGS_H2}>{auto ? t('settings.todayMix') : t('settings.manualMix')}</h2>
              <p className="text-sm text-ink-soft tabular-nums">
                {t('cfg.decidedMixTitle', { total, minutes: plan?.dailyGoalMinutes ?? form.dailyGoalMinutes })}
              </p>
            </div>
            <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-track">
              {SECTION_ORDER.map(sec => mix[sec] > 0 && (
                <span key={sec} className={SECTION_TONE[sec].fill} style={{ flex: mix[sec] }} />
              ))}
            </div>
            <dl className="grid grid-cols-2 gap-x-5 lg:block lg:divide-y divide-line">
              {SECTION_ORDER.map(sec => (
                <div key={sec} className="flex items-center justify-between py-2 text-[15px]">
                  <dt className="flex items-center gap-2.5">
                    <span className={`size-2.5 rounded-full ${SECTION_TONE[sec].fill}`} />
                    {sectionShortLabel(sec)}
                  </dt>
                  <dd className="tabular-nums font-semibold">{mix[sec] ?? 0}</dd>
                </div>
              ))}
            </dl>
            {plan?.rationale && <p className="text-sm text-ink-soft">{plan.rationale}</p>}
            {auto && (
              <button type="button" disabled={recalibrating || saving} onClick={handleRecalibrate}
                className={SETTINGS_SECONDARY_BTN}>
                <RefreshCw className={`size-4 ${recalibrating ? 'animate-spin' : ''}`} />
                {recalibrating ? t('cfg.recalibratingBtn') : t('cfg.recalibrateBtn')}
              </button>
            )}
          </aside>

          {!isLocked && (dirty ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 sm:px-6 py-3 lg:col-span-2">
              <span className="text-[13px] font-sans-display font-semibold text-ink">
                {t('settings.unsavedChanges')}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setForm(savedForm)}
                  className={`${SETTINGS_SECONDARY_BTN} bg-white text-ink-soft`}
                >
                  {t('settings.discardChanges')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSavePlan}
                  className="min-h-11 px-5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,scale] duration-150 ease-out disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? t('settings.savingPlan') : t('settings.savePlan')}</span>
                </button>
              </div>
            </div>
          ) : hasPersonalPrefs ? (
            <div className="flex items-center justify-between gap-3 text-sm text-ink-soft border-t border-line px-4 sm:px-6 py-2 lg:col-span-2">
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
          ) : null)}
        </section>
      ) : panel === 'flags' ? (
        <section className={`${SETTINGS_CARD} space-y-3`}>
          <div className="space-y-1">
            <h2 className={SETTINGS_H2}>{t('settings.flagsTitle')}</h2>
            <p className="text-sm text-ink-soft">{t('settings.flagsSub')}</p>
          </div>
          {flags.length === 0 ? (
            <p className="text-[13px] text-ink-muted">{t('settings.flagsEmpty')}</p>
          ) : (
            <div className="divide-y divide-line border-t border-line">
              {flags.slice(page * FLAGS_PER_PAGE, (page + 1) * FLAGS_PER_PAGE).map((flag) => (
                <div key={flag.flagId} className="py-3 flex flex-wrap items-center justify-between gap-3 text-[13px]">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="font-mono-code text-[12px] font-semibold text-ink break-all">{flag.questionId}</div>
                    <div className="text-ink-soft break-words">
                      {flag.reason}
                      {flag.notes ? ` (${flag.notes})` : ''}
                    </div>
                    <div className="text-[13px] text-ink-muted tabular-nums">{formatDate(flag.createdAt, true)}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[12px] font-sans-display font-semibold ${
                        flag.status === 'resolved' ? 'bg-mastered-bg text-mastered-text' : 'bg-shell text-ink'
                      }`}
                    >
                      {flag.status === 'resolved' ? t('settings.flagResolved') : t('settings.flagOpen')}
                    </span>
                    {flag.status === 'open' && (
                      <button
                        type="button"
                        onClick={() => setWithdrawTarget(flag)}
                        aria-label={t('settings.flagWithdrawAria', { id: flag.questionId })}
                        className={`${SETTINGS_SECONDARY_BTN} bg-white`}
                      >
                        {t('settings.flagWithdraw')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {pages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-line text-sm">
              <span>{t('learners.paginationPage', { page: page + 1, totalPages: pages })}</span>
              <div className="flex gap-2">
                <button className={SETTINGS_SECONDARY_BTN} disabled={!page} onClick={() => setFlagPage(page - 1)}>{t('session.previous')}</button>
                <button className={SETTINGS_SECONDARY_BTN} disabled={page + 1 === pages} onClick={() => setFlagPage(page + 1)}>{t('session.next')}</button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          {/* Study data */}
          <section className={`${SETTINGS_CARD} space-y-4`}>
            <div className="space-y-1">
              <h2 className={SETTINGS_H2}>{t('settings.studyDataTitle')}</h2>
              <p className="text-sm text-ink-soft">{t('settings.studyDataSub')}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-5 lg:block lg:divide-y divide-line">
              {[
                [t('data.testSessions'), counts?.sessionsCount ?? 0],
                [t('data.questionAttempts'), counts?.attemptsCount ?? 0],
                [t('data.masteryRecords'), counts?.evidenceCount ?? 0],
                [t('data.writingSubmissions'), counts?.writingCount ?? 0],
              ].map(([label, value]) => (
                <div key={String(label)} className="flex justify-between items-center gap-3 py-2.5">
                  <dt className="text-[15px] leading-5 text-ink">{label}</dt>
                  <dd className="font-semibold text-[16px] text-ink tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {counts ? (
                <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-muted tabular-nums">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('data.bankPreserved', { count: counts.bankQuestionsCount })}</span>
                </span>
              ) : <span />}
              <button type="button" onClick={() => setResetOpen(true)} className={SETTINGS_DANGER_BTN}>
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('data.resetProgressBtn')}</span>
              </button>
            </div>
          </section>

          {/* Account, walkthrough and deletion */}
          <section className={`${SETTINGS_CARD} divide-y divide-line py-1 sm:py-1`}>
            <div className="flex items-center justify-between gap-3 py-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-shell text-ink flex items-center justify-center shrink-0">
                  <UserRound className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] text-ink-muted">{t('settings.accountSignedInAs')}</div>
                  <div className="font-sans-display font-semibold text-[14px] text-ink truncate">
                    {data?.email || data?.studentId}
                  </div>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-shell text-[12px] font-medium text-ink-soft shrink-0">
                {data?.role === 'admin' ? t('learners.adminRoleTag') : t('learners.studentRoleTag')}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 py-4">
              <div className="space-y-0.5 min-w-0">
                <h2 className="font-sans-display font-semibold text-[16px] leading-[22px] text-ink">{t('settings.tourTitle')}</h2>
                <p className="text-sm text-ink-soft">{t('settings.tourSub')}</p>
              </div>
              <button type="button" onClick={onReplayTour} className={`${SETTINGS_SECONDARY_BTN} bg-white whitespace-nowrap shrink-0`}>
                <Compass className="w-3.5 h-3.5" />
                <span>{t('settings.replayTour')}</span>
              </button>
            </div>

            <div className="space-y-3 py-4">
              <div className="space-y-0.5">
                <h2 className="font-sans-display font-semibold text-[16px] leading-[22px] text-repair-text">
                  {t('settings.deleteAccountTitle')}
                </h2>
                <p className="text-sm text-ink-soft">{t('settings.deleteAccountSub')}</p>
              </div>
              {data?.isLocalPinAccount && (
                <p className="flex justify-between items-center gap-3 py-2.5 text-sm leading-5 text-ink-soft">
                  {t('settings.localPinDeleteNote', { studentId: data.studentId })}
                </p>
              )}
              <button type="button" onClick={() => setDeleteOpen(true)} className={SETTINGS_DANGER_BTN}>
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('settings.deleteAccountBtn')}</span>
              </button>
            </div>
          </section>
        </div>
      )}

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
          <div className="rounded-[12px] border border-line bg-canvas p-3 text-sm space-y-0.5">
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
          <p className="text-sm text-repair-text leading-relaxed">
            {t('data.resetConfirmPrefix')} <strong className="font-mono-code">RESET</strong>{' '}
            {t('data.resetConfirmSuffix')}
          </p>
          {error && (
            <p role="alert" className="text-sm font-medium text-repair-text">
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
            className="w-full min-h-11 px-3 py-2 rounded-[10px] border border-repair-text/40 bg-white text-sm font-mono-code text-ink focus:outline-none focus:border-repair-text"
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
          <p className="text-sm text-repair-text leading-relaxed">
            {t('settings.deleteConfirmPrefix')} <strong className="font-mono-code">DELETE</strong>{' '}
            {t('settings.deleteConfirmSuffix')}
          </p>
          {error && (
            <p role="alert" className="text-sm font-medium text-repair-text">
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
            className="w-full min-h-11 px-3 py-2 rounded-[10px] border border-repair-text/40 bg-white text-sm font-mono-code text-ink focus:outline-none focus:border-repair-text"
          />
        </div>
      </ConfirmDialog>
    </main>
  );
}
