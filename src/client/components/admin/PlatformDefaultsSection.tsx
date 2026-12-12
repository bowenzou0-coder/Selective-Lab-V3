import type { Dispatch, SetStateAction } from 'react';
import { Save, Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n';
import { SegmentedControl } from '../ui/SegmentedControl';
import {
  DAILY_PLAN_LIMITS,
  DEFAULT_AUTO_CALIBRATE,
  DEFAULT_BENCHMARK_POLICY,
  DEFAULT_POOL_POLICY,
  type LearningConfig,
  type SectionCode,
} from '../../../shared/contracts';
import { NumericInput } from '../ui/NumericInput';

interface PlatformDefaultsSectionProps {
  config: LearningConfig;
  setConfig: Dispatch<SetStateAction<LearningConfig>>;
  globalDirty: boolean;
  notes: string;
  onChangeNotes: (notes: string) => void;
  savingGlobal: boolean;
  onSave: () => void;
  onDiscard: () => void;
}

/** Platform-wide daily plan defaults, pool policy, and the save bar. */
export function PlatformDefaultsSection({
  config,
  setConfig,
  globalDirty,
  notes,
  onChangeNotes,
  savingGlobal,
  onSave,
  onDiscard,
}: PlatformDefaultsSectionProps) {
  const { t, sectionShortLabel } = useI18n();

  const autoCal = config.autoCalibrate ?? DEFAULT_AUTO_CALIBRATE;
  const poolPolicy = config.poolPolicy ?? DEFAULT_POOL_POLICY;
  const benchmarkPolicy = config.benchmarkPolicy ?? DEFAULT_BENCHMARK_POLICY;

  const updateGlobalAuto = (patch: Partial<typeof autoCal>) => {
    setConfig((prev) => {
      const merged = { ...(prev.autoCalibrate ?? DEFAULT_AUTO_CALIBRATE), ...patch };
      if (merged.minDailyQuestions > merged.maxDailyQuestions) {
        merged.maxDailyQuestions = merged.minDailyQuestions;
      }
      return { ...prev, autoCalibrate: merged };
    });
  };

  const updateGlobalDailyLimit = (section: SectionCode, value: number) => {
    setConfig((prev) => ({
      ...prev,
      sessionDefaults: {
        ...prev.sessionDefaults,
        dailyQuestionLimitBySection: {
          ...prev.sessionDefaults.dailyQuestionLimitBySection,
          [section]: value,
        },
      },
    }));
  };

  const globalManualTotal =
    (config.sessionDefaults.dailyQuestionLimitBySection.READ || 0) +
    (config.sessionDefaults.dailyQuestionLimitBySection.MATH || 0) +
    (config.sessionDefaults.dailyQuestionLimitBySection.THINK || 0) +
    (config.sessionDefaults.dailyQuestionLimitBySection.WRIT || 0);

  return (
    <div className="space-y-5 pt-2 border-t border-line">
      <div className="space-y-1">
        <h2 className="font-sans-display font-semibold text-[18px] text-ink">
          {t('admin.platformDefaultsTitle')}
        </h2>
        <p className="text-sm text-ink-soft">{t('admin.platformDefaultsSub')}</p>
      </div>

      {/* Platform Default Daily Plan & Drills */}
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-ink" />
            <h3 className="font-sans-display font-semibold text-[15px] text-ink">
              {t('cfg.title')}
            </h3>
            <span className="px-2.5 py-0.5 rounded-full bg-shell text-[11px] font-medium text-ink-soft">
              {t('cfg.sharedRulesBadge')}
            </span>
          </div>
          <SegmentedControl
            ariaLabel={t('cfg.title')}
            className="bg-canvas border-line-strong"
            segmentClassName="px-3 min-h-11"
            value={autoCal.enabled ? 'auto' : 'manual'}
            onChange={(mode) => updateGlobalAuto({ enabled: mode === 'auto' })}
            options={[
              { value: 'auto', label: t('cfg.modeAuto') },
              { value: 'manual', label: t('cfg.modeManual') },
            ]}
          />
        </div>

        {autoCal.enabled ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1">
              <label htmlFor="ac-min-q" className="block text-xs font-medium text-ink-soft">
                {t('cfg.minDailyQ')}
              </label>
              <NumericInput
                id="ac-min-q"
                showRange
                stepper
                label={t('cfg.minDailyQ')}
                value={autoCal.minDailyQuestions}
                min={DAILY_PLAN_LIMITS.minDailyQuestionsMin}
                max={DAILY_PLAN_LIMITS.minDailyQuestionsMax}
                onCommit={(v) => updateGlobalAuto({ minDailyQuestions: v })}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="ac-max-q" className="block text-xs font-medium text-ink-soft">
                {t('cfg.maxDailyQ')}
              </label>
              <NumericInput
                id="ac-max-q"
                showRange
                stepper
                label={t('cfg.maxDailyQ')}
                value={autoCal.maxDailyQuestions}
                min={autoCal.minDailyQuestions}
                max={DAILY_PLAN_LIMITS.maxDailyQuestionsMax}
                onCommit={(v) => updateGlobalAuto({ maxDailyQuestions: v })}
              />
            </div>
            <div className="flex flex-col justify-end pb-1">
              <label className="inline-flex items-center gap-2 text-sm text-ink-soft cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCal.includeWriting}
                  onChange={(e) => updateGlobalAuto({ includeWriting: e.target.checked })}
                  className="accent-ink"
                />
                <span>{t('cfg.includeWriting')}</span>
              </label>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-ink-soft">{t('cfg.manualDesc')}</p>
              <span className="px-2.5 py-0.5 rounded-full bg-shell text-xs font-medium text-ink tabular-nums">
                {t('cfg.questionsPerDay', { count: globalManualTotal })}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => (
                <div key={sec} className="space-y-1">
                  <label htmlFor={`manual-${sec}`} className="block text-xs font-medium text-ink-soft">
                    {t('cfg.sectionPerDay', { section: sectionShortLabel(sec) })}
                  </label>
                  <NumericInput
                    id={`manual-${sec}`}
                    showRange
                    stepper
                    label={t('cfg.sectionPerDay', { section: sectionShortLabel(sec) })}
                    value={config.sessionDefaults.dailyQuestionLimitBySection[sec]}
                    min={0}
                    max={sec === 'WRIT' ? DAILY_PLAN_LIMITS.manualWritingMax : DAILY_PLAN_LIMITS.manualSectionMax}
                    onCommit={(v) => updateGlobalDailyLimit(sec, v)}
                  />
                </div>
              ))}
              <div className="space-y-1">
                <label htmlFor="manual-goal-min" className="block text-xs font-medium text-ink-soft">
                  {t('cfg.dailyGoalMin')}
                </label>
                <NumericInput
                  id="manual-goal-min"
                  showRange
                  stepper
                  label={t('cfg.dailyGoalMin')}
                  value={config.sessionDefaults.dailyGoalMinutes}
                  min={DAILY_PLAN_LIMITS.dailyGoalMinutesMin}
                  max={DAILY_PLAN_LIMITS.dailyGoalMinutesMax}
                  onCommit={(v) =>
                    setConfig((prev) => ({
                      ...prev,
                      sessionDefaults: { ...prev.sessionDefaults, dailyGoalMinutes: v },
                    }))
                  }
                />
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-3 border-t border-line">
          <div className="space-y-1">
            <label htmlFor="drill-count" className="block text-xs font-medium text-ink-soft">
              {t('cfg.drillCountLabel')}
            </label>
            <NumericInput
              id="drill-count"
              showRange
              stepper
              label={t('cfg.drillCountLabel')}
              value={config.sessionDefaults.sectionDrillQuestionCount}
              min={3}
              max={40}
              onCommit={(v) =>
                setConfig((prev) => ({
                  ...prev,
                  sessionDefaults: { ...prev.sessionDefaults, sectionDrillQuestionCount: v },
                }))
              }
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="drill-minutes" className="block text-xs font-medium text-ink-soft">
              {t('cfg.drillMinutesLabel')}
            </label>
            <NumericInput
              id="drill-minutes"
              showRange
              stepper
              label={t('cfg.drillMinutesLabel')}
              value={config.sessionDefaults.sectionDrillTimeMinutes}
              min={3}
              max={60}
              onCommit={(v) =>
                setConfig((prev) => ({
                  ...prev,
                  sessionDefaults: { ...prev.sessionDefaults, sectionDrillTimeMinutes: v },
                }))
              }
            />
          </div>
        </div>
      </section>

      {/* Completed Questions & Spaced Repetition Policy (Admin-Only) */}
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-4">
        <div className="space-y-0.5">
          <h3 className="font-sans-display font-semibold text-[15px] text-ink">
            {t('cfg.poolPolicyTitle')}
          </h3>
          <p className="text-sm text-ink-soft">{t('cfg.poolPolicyDesc')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() =>
              setConfig((prev) => ({ ...prev, poolPolicy: { autoRetireMastered: false } }))
            }
            className={`p-4 rounded-[12px] border text-left space-y-1 cursor-pointer transition-tactile ${
              !poolPolicy.autoRetireMastered
                ? 'bg-select border-ink text-ink'
                : 'bg-canvas border-line text-ink-soft'
            }`}
          >
            <div className="font-sans-display font-semibold text-sm text-ink">
              {t('cfg.keepMasteredTitle')}
            </div>
            <p className="text-sm text-ink-soft">{t('cfg.keepMasteredDesc')}</p>
          </button>

          <button
            type="button"
            onClick={() =>
              setConfig((prev) => ({ ...prev, poolPolicy: { autoRetireMastered: true } }))
            }
            className={`p-4 rounded-[12px] border text-left space-y-1 cursor-pointer transition-tactile ${
              poolPolicy.autoRetireMastered
                ? 'bg-select border-ink text-ink'
                : 'bg-canvas border-line text-ink-soft'
            }`}
          >
            <div className="font-sans-display font-semibold text-sm text-ink">
              {t('cfg.retireMasteredTitle')}
            </div>
            <p className="text-sm text-ink-soft">{t('cfg.retireMasteredDesc')}</p>
          </button>
        </div>

        <div className="pt-4 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 max-w-xl">
            <label htmlFor="cfg-bm-threshold" className="block font-sans-display font-semibold text-sm text-ink">
              {t('cfg.benchmarkLockThresholdTitle')}
            </label>
            <p className="text-sm text-ink-soft">{t('cfg.benchmarkLockThresholdDesc')}</p>
          </div>
          <div className="w-full sm:w-44 shrink-0">
            <NumericInput
              id="cfg-bm-threshold"
              showRange
              stepper
              label={t('cfg.benchmarkLockThresholdTitle')}
              value={benchmarkPolicy.requiredCorrectPracticeAnswers}
              min={0}
              max={500}
              step={10}
              onCommit={(v) =>
                setConfig((prev) => ({
                  ...prev,
                  benchmarkPolicy: { requiredCorrectPracticeAnswers: v },
                }))
              }
            />
          </div>
        </div>
      </section>

      {/* Save Platform Defaults Bar (only appears when platform defaults have unsaved changes) */}
      {globalDirty && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-white border border-ink/25 px-5 py-3.5 shadow-[0_2px_10px_rgba(31,30,29,0.06)]">
          <div className="inline-flex items-center gap-2 text-xs font-sans-display font-semibold text-ink shrink-0">
            <span className="w-2 h-2 rounded-full bg-ink shrink-0" aria-hidden="true" />
            <span>{t('settings.unsavedChanges')}</span>
          </div>
          <input
            type="text"
            value={notes}
            onChange={(e) => onChangeNotes(e.target.value)}
            placeholder={t('cfg.changeNotePlaceholder')}
            className="flex-1 min-w-[200px] px-3 py-2 rounded-[10px] border border-line-strong bg-canvas text-xs text-ink"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={savingGlobal}
              onClick={onDiscard}
              className="px-3.5 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink-soft cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] disabled:opacity-50"
            >
              {t('settings.discardChanges')}
            </button>
            <button
              type="button"
              disabled={savingGlobal}
              onClick={onSave}
              className="px-5 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingGlobal ? t('cfg.saving') : t('cfg.saveSettings')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
