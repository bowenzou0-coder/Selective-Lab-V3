import type { DashboardResponse } from '../../api';
import { useI18n, type MessageKey } from '../../i18n';
import { warmSessionPlayer } from '../../sessionLaunch';
import type { DifficultyPreset, SectionCode, SessionMode } from '../../../shared/contracts';
import { SectionThumbnail } from '../StudioIllustrations';
import { NumericInput } from '../ui/NumericInput';
import { SegmentedControl } from '../ui/SegmentedControl';
import type { PendingLaunchSpec } from './launchSpec';

export type DrillCountSection = 'READ' | 'MATH' | 'THINK';
export type DrillCounts = Record<DrillCountSection, number>;

export interface SectionDrill {
  code: SectionCode;
  labelKey: MessageKey;
  detailKey: MessageKey;
  mode: SessionMode;
}

export const SECTION_DRILLS: SectionDrill[] = [
  { code: 'READ', labelKey: 'section.READ', detailKey: 'home.drillREADDetail', mode: 'section_drill' },
  { code: 'MATH', labelKey: 'section.MATH', detailKey: 'home.drillMATHDetail', mode: 'section_drill' },
  { code: 'THINK', labelKey: 'section.THINK', detailKey: 'home.drillTHINKDetail', mode: 'section_drill' },
  { code: 'WRIT', labelKey: 'home.modalWritingTitle', detailKey: 'home.drillWRITDetail', mode: 'writing_sprint' },
];

export function drillCountsFrom(data: DashboardResponse | null): DrillCounts {
  const count = data?.sectionDrillQuestionCount || 10;
  return { READ: count, MATH: count, THINK: count };
}

/** Question count, live cap, and minutes for a drill; minutes scale with the learner's configured default pace. */
export function resolveDrillSize(
  drill: SectionDrill,
  drillCounts: DrillCounts,
  data: DashboardResponse | null
): { qCount: number; maxCount: number; mins: number } {
  const defaultCount = data?.sectionDrillQuestionCount ?? 10;
  const defaultMins = data?.sectionDrillTimeMinutes ?? 8;
  const liveCount = data?.poolCounts ? data.poolCounts[drill.code].live : null;
  if (drill.code === 'WRIT') {
    const qCount = liveCount === 0 ? 0 : 1;
    return { qCount, maxCount: qCount, mins: qCount === 0 ? 0 : 30 };
  }
  const maxCount = liveCount !== null ? Math.min(40, Math.max(0, liveCount)) : 40;
  const requested = drillCounts[drill.code as DrillCountSection] ?? defaultCount;
  const qCount = maxCount === 0 ? 0 : Math.min(maxCount, Math.max(1, requested));
  const mins =
    qCount === 0
      ? 0
      : Math.max(4, Math.round((defaultMins * qCount) / Math.max(1, defaultCount)));
  return { qCount, maxCount, mins };
}

type Translate = ReturnType<typeof useI18n>['t'];

export function buildDrillLaunchSpec(
  drill: SectionDrill,
  drillCounts: DrillCounts,
  data: DashboardResponse | null,
  t: Translate,
  isZh: boolean,
  difficulty: DifficultyPreset = 'medium',
  coachMode = false
): PendingLaunchSpec {
  const { qCount, mins: min } = resolveDrillSize(drill, drillCounts, data);
  const diffLabel =
    difficulty === 'easy'
      ? t('home.diffEasy')
      : difficulty === 'hard'
        ? t('home.diffHard')
        : t('home.diffMedium');
  return {
    key: `drill_${drill.code}`,
    title:
      drill.code === 'WRIT'
        ? t('home.modalWritingTitle')
        : `${t('home.modalDrillTitle', { section: t(drill.labelKey) })} (${diffLabel})`,
    questionCountLabel:
      drill.code === 'WRIT'
        ? t('home.modalWritingCount')
        : qCount === 1 && !isZh
          ? '1 question'
          : t('home.modalDrillCount', { count: qCount }),
    durationLabel: t('home.modalMinutesLabel', { min }),
    payload: {
      mode: drill.mode,
      sectionFilter: drill.code,
      ...(drill.code === 'WRIT' ? {} : { difficulty, ...(coachMode ? { coachMode: true } : {}) }),
      questionCount: drill.code === 'WRIT' ? 1 : qCount,
      customTimeLimitSec: drill.code === 'WRIT' ? undefined : min * 60,
    },
  };
}

interface DrillControlsProps {
  difficulty: DifficultyPreset;
  coachMode: boolean;
  /** Coach mode is drills-only; on the mock tab it keeps its space so the difficulty control never moves. */
  showCoach: boolean;
  onChangeDifficulty: (difficulty: DifficultyPreset) => void;
  onChangeCoachMode: (enabled: boolean) => void;
}

/** Difficulty (shared by drills and mocks) and drill coach mode, beside the Home tabs. */
export function DrillControls({ difficulty, coachMode, showCoach, onChangeDifficulty, onChangeCoachMode }: DrillControlsProps) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-x-4 pb-2.5">
      <label
        aria-hidden={!showCoach}
        className={`order-2 lg:order-1 inline-flex min-h-11 items-center gap-2 text-[14px] text-ink-soft cursor-pointer select-none whitespace-nowrap ${showCoach ? '' : 'invisible'}`}
      >
        <input
          type="checkbox"
          checked={coachMode}
          onChange={(e) => onChangeCoachMode(e.target.checked)}
          tabIndex={showCoach ? undefined : -1}
          className="h-4 w-4 accent-ink"
        />
        <span className="sm:hidden">{t('coach.toggleShort')}</span>
        <span className="hidden sm:inline">{t('coach.toggleLabel')}</span>
      </label>
      <SegmentedControl<DifficultyPreset>
        ariaLabel={t('home.difficultyLabel')}
        className="order-1 lg:order-2 bg-shell border-line"
        segmentClassName="px-3.5 min-h-11 text-[13px]"
        value={difficulty}
        onChange={onChangeDifficulty}
        options={[
          { value: 'easy', label: t('home.diffEasy') },
          { value: 'medium', label: t('home.diffMedium') },
          { value: 'hard', label: t('home.diffHard') },
        ]}
      />
    </div>
  );
}

interface PracticeDrillsListProps {
  data: DashboardResponse | null;
  drillCounts: DrillCounts;
  launching: string | null;
  onChangeCount: (section: DrillCountSection, count: number) => void;
  onRequestDrill: (drill: SectionDrill) => void;
}

/** One white list of section drills: spectrum tile, name and line, quantity, minutes, Start. */
export function PracticeDrillsList({ data, drillCounts, launching, onChangeCount, onRequestDrill }: PracticeDrillsListProps) {
  const { t } = useI18n();
  return (
    <section
      id="practice-drills"
      data-tour="section-drills"
      aria-label={t('home.drillsTitle')}
      className="@container h-full scroll-mt-6 rounded-[20px] bg-white border border-line px-4 sm:px-6"
    >
      <ul className="divide-y divide-line">
        {SECTION_DRILLS.map((drill) => {
          const { qCount, maxCount, mins } = resolveDrillSize(drill, drillCounts, data);
          const drillLabel = t(drill.labelKey);
          return (
            <li key={drill.code} className="py-4 flex flex-col @[620px]:flex-row @[620px]:items-center justify-between gap-3">
              <div className="flex items-center gap-4 min-w-0">
                <SectionThumbnail kind={drill.code} />
                <div className="min-w-0">
                  <div className="font-sans-display font-semibold text-[17px] leading-[22px] text-ink">{drillLabel}</div>
                  <p className="mt-0.5 text-[14px] text-ink-soft">{t(drill.detailKey)}</p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 shrink-0">
                {drill.code !== 'WRIT' ? (
                  <NumericInput
                    id={`drill-count-${drill.code}`}
                    value={qCount}
                    min={maxCount === 0 ? 0 : 1}
                    max={maxCount}
                    disabled={maxCount === 0}
                    integer
                    stepper
                    compact
                    suffix={t('home.questionsUnitShort')}
                    label={`${drillLabel} ${t('home.modalQuestions')}`}
                    className="!w-[132px] shrink-0 @[620px]:!w-[148px]"
                    onCommit={(next) => onChangeCount(drill.code as DrillCountSection, next)}
                  />
                ) : (
                  <span className="inline-flex h-11 w-[132px] @[620px]:w-[148px] shrink-0 items-center justify-center rounded-[10px] bg-shell text-[14px] text-ink-soft whitespace-nowrap">
                    {t('home.oneTask')}
                  </span>
                )}
                <span className="w-[56px] text-right text-[14px] text-ink-soft tabular-nums whitespace-nowrap">
                  {t('home.minShort', { min: mins })}
                </span>
                <button
                  type="button"
                  disabled={launching !== null || qCount === 0}
                  onPointerEnter={warmSessionPlayer}
                  onFocus={warmSessionPlayer}
                  onClick={() => onRequestDrill(drill)}
                  className="min-h-11 px-4 rounded-[10px] border border-line-strong bg-white hover:bg-shell text-[14px] font-sans-display font-semibold text-ink transition-tactile cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {launching === `drill_${drill.code}` ? t('home.preparing') : t('home.startDrill')}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
