import { useState } from 'react';
import { Award, Clock } from 'lucide-react';
import type { api, DashboardResponse } from '../../api';
import { useI18n } from '../../i18n';
import type { DifficultyPreset, SectionCode } from '../../../shared/contracts';
import {
  allocateFullPoolMockCaps,
  CANONICAL_POOL_MOCK_COUNTS,
  computeOfficialPaceMinutesFromCounts,
  computePoolMockBaseMinutes,
  MAX_POOL_MOCK_COUNTS,
} from '../../../shared/engine';
import { NumericInput } from '../ui/NumericInput';
import { SegmentedControl } from '../ui/SegmentedControl';
import type { PendingLaunchSpec } from './launchSpec';

function defaultCountForScope(scope: 'ALL' | SectionCode): number {
  if (scope === 'WRIT') return 1;
  if (scope === 'READ') return CANONICAL_POOL_MOCK_COUNTS.READ;
  if (scope === 'ALL') return 30;
  return 20;
}

function quickPresetsForScope(scope: 'ALL' | SectionCode): { value: number; isFull?: boolean }[] {
  if (scope === 'READ') {
    return [
      { value: 8 },
      { value: CANONICAL_POOL_MOCK_COUNTS.READ, isFull: true },
    ];
  }
  if (scope === 'MATH') {
    return [
      { value: 15 },
      { value: 20 },
      { value: CANONICAL_POOL_MOCK_COUNTS.MATH, isFull: true },
    ];
  }
  if (scope === 'THINK') {
    return [
      { value: 15 },
      { value: 20 },
      { value: CANONICAL_POOL_MOCK_COUNTS.THINK, isFull: true },
    ];
  }
  if (scope === 'ALL') {
    return [
      { value: 30 },
      { value: 60 },
      { value: MAX_POOL_MOCK_COUNTS.ALL, isFull: true },
    ];
  }
  return [];
}

interface MockSimulatorCardProps {
  data: DashboardResponse | null;
  /** Shared with the section drills: one Easy / Medium / Hard control beside the Home tabs. */
  difficulty: DifficultyPreset;
  launching: string | null;
  onRequestLaunch: (spec: PendingLaunchSpec) => void;
  onNavigate: (path: string) => void;
}

/** Mock test simulator: fresh pool mock (default) or a fixed practice batch, with adjustable count and proportional timer. */
export function MockSimulatorCard({ data, difficulty, launching, onRequestLaunch, onNavigate }: MockSimulatorCardProps) {
  const { t, isZh, sectionLabel, sectionShortLabel } = useI18n();
  // Mock Test Simulator controls (Fresh Pool Mock is default; Official & Holdout Benchmarks live on /benchmarks)
  const [mockMode, setMockMode] = useState<'pool' | 'batch'>('pool');
  const [mockScope, setMockScope] = useState<'ALL' | SectionCode>('MATH');
  const [poolMockCount, setPoolMockCount] = useState<number>(20);
  const [selectedPaperKey, setSelectedPaperKey] = useState<string>('');
  const [paperSearch, setPaperSearch] = useState('');
  const [timerPreset, setTimerPreset] = useState<'1.0' | '0.75' | '1.25' | '1.5' | 'custom'>('1.0');
  const [customMinutes, setCustomMinutes] = useState<number>(40);

  const liveBySection: Record<SectionCode, number> = {
    READ: data?.poolCounts?.READ.live ?? 0,
    MATH: data?.poolCounts?.MATH.live ?? 0,
    THINK: data?.poolCounts?.THINK.live ?? 0,
    WRIT: data?.poolCounts?.WRIT.live ?? 0,
  };

  // Compute pool mock availability from live practice Question Bank counts
  const poolLiveForScope =
    mockScope === 'ALL'
      ? liveBySection.READ + liveBySection.MATH + liveBySection.THINK + liveBySection.WRIT
      : liveBySection[mockScope];

  const poolUnseenForScope = data?.poolCounts
    ? mockScope === 'ALL'
      ? data.poolCounts.READ.unseen +
        data.poolCounts.MATH.unseen +
        data.poolCounts.THINK.unseen +
        data.poolCounts.WRIT.unseen
      : data.poolCounts[mockScope].unseen
    : 0;

  // Practice batches only — official_calibration and benchmark_holdout papers are isolated on /benchmarks
  const customBatches = data?.customBatches ?? [];
  const benchmarkBatches = data?.benchmarkBatches ?? [];
  const allPaperOptions: {
    key: string;
    label: string;
    batchId: string;
    counts: Record<SectionCode, number>;
  }[] = customBatches.map((cb) => ({
    key: `batch:${cb.batchId}`,
    label: cb.batchLabel,
    batchId: cb.batchId,
    counts: cb.counts,
  }));

  const filteredPaperOptions = paperSearch.trim()
    ? allPaperOptions.filter((opt) =>
        opt.label.toLowerCase().includes(paperSearch.trim().toLowerCase())
      )
    : allPaperOptions;

  const selectedPaper =
    allPaperOptions.find((o) => o.key === selectedPaperKey) || allPaperOptions[0] || null;

  const batchQuestionCount = selectedPaper
    ? mockScope === 'ALL'
      ? Object.values(selectedPaper.counts).reduce((a, b) => a + b, 0)
      : selectedPaper.counts[mockScope]
    : 0;

  const canonicalFullPoolCount =
    Math.min(CANONICAL_POOL_MOCK_COUNTS.READ, liveBySection.READ) +
    Math.min(CANONICAL_POOL_MOCK_COUNTS.MATH, liveBySection.MATH) +
    Math.min(CANONICAL_POOL_MOCK_COUNTS.THINK, liveBySection.THINK) +
    Math.min(CANONICAL_POOL_MOCK_COUNTS.WRIT, liveBySection.WRIT);

  const maxPoolForScope =
    mockScope === 'WRIT'
      ? Math.min(1, liveBySection.WRIT)
      : mockScope === 'ALL'
        ? Math.min(MAX_POOL_MOCK_COUNTS.ALL, canonicalFullPoolCount)
        : Math.min(MAX_POOL_MOCK_COUNTS[mockScope], poolLiveForScope);

  const minPoolForScope = mockScope === 'ALL' ? Math.min(4, Math.max(1, maxPoolForScope)) : 1;

  const resolvedPoolCount =
    maxPoolForScope <= 0
      ? 0
      : mockScope === 'WRIT'
        ? 1
        : Math.min(maxPoolForScope, Math.max(minPoolForScope, Math.round(poolMockCount || defaultCountForScope(mockScope))));

  const mockQuestionCount = mockMode === 'pool' ? resolvedPoolCount : batchQuestionCount;

  const fullMockMix =
    mockMode === 'pool' && mockScope === 'ALL' && resolvedPoolCount > 0
      ? allocateFullPoolMockCaps(resolvedPoolCount, liveBySection)
      : null;

  const fullMockMixSummary = fullMockMix
    ? (['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[])
        .filter((sec) => fullMockMix[sec] > 0)
        .map((sec) => `${fullMockMix[sec]} ${sectionShortLabel(sec)}`)
        .join(isZh ? ' · ' : ' · ')
    : '';

  const baseOfficialMinutes =
    mockMode === 'pool'
      ? computePoolMockBaseMinutes(mockScope, resolvedPoolCount, liveBySection)
      : selectedPaper
        ? mockScope === 'ALL'
          ? computeOfficialPaceMinutesFromCounts(selectedPaper.counts)
          : computeOfficialPaceMinutesFromCounts({ [mockScope]: selectedPaper.counts[mockScope] })
        : 0;

  const scaledMinutesFor = (mult: number): number =>
    baseOfficialMinutes > 0 ? Math.max(1, Math.round(baseOfficialMinutes * mult)) : 0;

  const visiblePresets = quickPresetsForScope(mockScope).filter(
    (p) => p.value >= minPoolForScope && p.value <= maxPoolForScope
  );

  const handleScopeChange = (next: 'ALL' | SectionCode) => {
    setMockScope(next);
    const nextMax =
      next === 'WRIT'
        ? Math.min(1, liveBySection.WRIT)
        : next === 'ALL'
          ? Math.min(MAX_POOL_MOCK_COUNTS.ALL, canonicalFullPoolCount)
          : Math.min(MAX_POOL_MOCK_COUNTS[next], liveBySection[next]);
    const nextDefault = defaultCountForScope(next);
    setPoolMockCount(nextMax > 0 ? Math.min(nextMax, nextDefault) : nextDefault);
  };

  const handleLaunchMock = () => {
    if (mockMode === 'batch' && !selectedPaper) return;
    if (mockQuestionCount <= 0) return;
    const sectionFilter = mockScope === 'ALL' ? undefined : mockScope;
    const scopeLabel =
      mockScope === 'ALL' ? t('home.modalFullExam') : sectionLabel(mockScope);
    const diffLabel =
      difficulty === 'easy'
        ? t('home.diffEasy')
        : difficulty === 'hard'
          ? t('home.diffHard')
          : t('home.diffMedium');

    const title =
      mockMode === 'pool'
        ? `${t('home.modalMockTitle', {
            label: mockScope === 'ALL' ? t('home.modalFullExam') : t('home.modalSectionPractice', { section: scopeLabel }),
          })}${mockScope === 'WRIT' ? '' : ` (${diffLabel})`}`
        : `${selectedPaper!.label} — ${scopeLabel}`;

    const isOfficialFullAll =
      mockScope === 'ALL' &&
      canonicalFullPoolCount > 0 &&
      resolvedPoolCount >= canonicalFullPoolCount &&
      canonicalFullPoolCount === MAX_POOL_MOCK_COUNTS.ALL;

    const basePayload: Parameters<typeof api.createSession>[0] =
      mockMode === 'pool'
        ? {
            mode: 'section_drill',
            mockSource: 'pool',
            sectionFilter,
            ...(mockScope === 'WRIT' ? {} : { difficulty: difficulty }),
            ...(isOfficialFullAll
              ? {}
              : { questionCount: mockScope === 'WRIT' ? 1 : resolvedPoolCount }),
          }
        : {
            mode: 'section_drill',
            mockSource: 'batch',
            batchId: selectedPaper!.batchId,
            sectionFilter,
          };

    const questionCountLabel =
      mockMode === 'pool' && mockScope === 'ALL' && fullMockMixSummary
        ? `${t('home.modalDrillCount', { count: mockQuestionCount })} (${fullMockMixSummary})`
        : mockQuestionCount === 1 && !isZh
          ? '1 question'
          : t('home.modalDrillCount', { count: mockQuestionCount });

    if (timerPreset === 'custom') {
      const mins = Math.max(1, Math.min(240, Math.round(customMinutes || 40)));
      onRequestLaunch({
        key: 'mock',
        title,
        questionCountLabel,
        durationLabel: t('home.modalMinutesLabel', { min: mins }),
        payload: {
          ...basePayload,
          customTimeLimitSec: mins * 60,
        },
      });
      return;
    }

    const mult = Number(timerPreset);
    const scaledMin = scaledMinutesFor(mult);
    onRequestLaunch({
      key: 'mock',
      title,
      questionCountLabel,
      durationLabel: t('home.modalMinutesLabel', { min: scaledMin }),
      payload: {
        ...basePayload,
        timeMultiplier: mult,
      },
    });
  };

  const labelRow = 'flex h-8 items-end justify-between gap-2 mb-1.5';
  const labelText = 'text-[13px] leading-[18px] font-sans-display font-semibold text-ink-soft';

  return (
    <section
      id="mock-simulator"
      data-tour="section-mocks"
      aria-label={t('home.mockSectionTitle')}
      className="h-full rounded-[20px] bg-white border border-line px-4 sm:px-6 py-5 flex flex-col gap-5 scroll-mt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<'pool' | 'batch'>
          ariaLabel={t('home.mockSectionTitle')}
          value={mockMode}
          onChange={setMockMode}
          segmentClassName="px-3.5 min-h-11 text-[13px]"
          options={[
            { value: 'pool', label: t('home.freshPoolMock') },
            { value: 'batch', label: t('home.specificPaperBatch') },
          ]}
        />
        {benchmarkBatches.length > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('/benchmarks')}
            className="min-h-11 px-3.5 rounded-[10px] border border-line-strong bg-white hover:bg-shell text-[13px] font-sans-display font-semibold cursor-pointer transition-tactile text-ink inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Award className="w-3.5 h-3.5 shrink-0" />
            <span>{t('home.goBenchmarks')}</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-3 items-start">
        <div className="min-w-0">
          <div className={labelRow}>
            <label htmlFor="mock-scope-select" className={labelText}>
              {t('home.testScope')}
            </label>
          </div>
          <select
            id="mock-scope-select"
            value={mockScope}
            onChange={(e) => handleScopeChange(e.target.value as 'ALL' | SectionCode)}
            className="w-full h-11 px-3 rounded-[10px] border border-line-strong bg-white text-[14px] text-ink focus:outline-none focus:border-ink"
          >
            <option value="READ">{t('home.scopeREAD')}</option>
            <option value="MATH">{t('home.scopeMATH')}</option>
            <option value="THINK">{t('home.scopeTHINK')}</option>
            <option value="WRIT">{t('home.scopeWRIT')}</option>
            <option value="ALL">{t('home.scopeALL')}</option>
          </select>
        </div>

        {mockMode === 'pool' ? (
          <div className="min-w-0">
            <div className={labelRow}>
              <label htmlFor="pool-mock-count" className={labelText}>
                {t('home.questionsToPull')}
              </label>
              {mockScope !== 'WRIT' && visiblePresets.length > 0 && (
                <div className="flex items-center gap-1">
                  {visiblePresets.map((preset) => {
                    const active = resolvedPoolCount === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setPoolMockCount(preset.value)}
                        className={`relative h-7 px-2.5 rounded-full text-[12px] font-sans-display font-semibold tabular-nums cursor-pointer transition-tactile border after:absolute after:-inset-y-2 after:inset-x-0 after:content-[''] ${
                          active
                            ? 'bg-ink border-ink text-white'
                            : 'bg-white border-line-strong text-ink-soft hover:border-ink hover:text-ink'
                        }`}
                      >
                        {preset.isFull
                          ? t('home.presetFull', { count: preset.value })
                          : `${preset.value}${t('home.questionsUnitShort')}`}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {mockScope === 'WRIT' ? (
              <div className="flex h-11 w-full items-center px-3 rounded-[10px] bg-shell text-[14px] text-ink-soft">
                {t('home.writingPromptCount')}
              </div>
            ) : (
              <NumericInput
                id="pool-mock-count"
                value={resolvedPoolCount}
                min={minPoolForScope}
                max={Math.max(minPoolForScope, maxPoolForScope)}
                disabled={maxPoolForScope <= 0}
                integer
                stepper
                showRange
                label={t('home.questionsToPull')}
                className="h-11"
                onCommit={setPoolMockCount}
              />
            )}
          </div>
        ) : (
          <div className="min-w-0">
            <div className={labelRow}>
              <label htmlFor="mock-batch-select" className={labelText}>
                {t('home.paperOrBatch', { count: allPaperOptions.length })}
              </label>
            </div>
            {allPaperOptions.length > 8 && (
              <input
                type="search"
                value={paperSearch}
                onChange={(e) => setPaperSearch(e.target.value)}
                placeholder={t('home.searchPapers')}
                aria-label={t('home.searchPapers')}
                className="w-full mb-1.5 px-3 h-11 rounded-[10px] border border-line-strong bg-white text-[14px] text-ink"
              />
            )}
            <select
              id="mock-batch-select"
              disabled={filteredPaperOptions.length === 0}
              value={selectedPaper?.key || ''}
              onChange={(e) => setSelectedPaperKey(e.target.value)}
              className="w-full h-11 px-3 rounded-[10px] border border-line-strong bg-white text-[14px] text-ink focus:outline-none focus:border-ink disabled:bg-shell"
            >
              {filteredPaperOptions.length === 0 ? (
                <option value="">{t('home.noPracticeBatches')}</option>
              ) : (
                filteredPaperOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))
              )}
            </select>
          </div>
        )}

        <div className="min-w-0">
          <div className={labelRow}>
            <label htmlFor="mock-timer-select" className={labelText}>
              {t('home.timerSetting')}
            </label>
          </div>
          <div className="flex gap-2">
            <select
              id="mock-timer-select"
              value={timerPreset}
              onChange={(e) => setTimerPreset(e.target.value as typeof timerPreset)}
              className="flex-1 min-w-0 h-11 px-3 rounded-[10px] border border-line-strong bg-white text-[14px] text-ink focus:outline-none focus:border-ink"
            >
              <option value="1.0">
                {baseOfficialMinutes > 0
                  ? t('home.timerWithMins', { label: t('home.timer10'), min: scaledMinutesFor(1.0) })
                  : t('home.timer10')}
              </option>
              <option value="0.75">
                {baseOfficialMinutes > 0
                  ? t('home.timerWithMins', { label: t('home.timer075'), min: scaledMinutesFor(0.75) })
                  : t('home.timer075')}
              </option>
              <option value="1.25">
                {baseOfficialMinutes > 0
                  ? t('home.timerWithMins', { label: t('home.timer125'), min: scaledMinutesFor(1.25) })
                  : t('home.timer125')}
              </option>
              <option value="1.5">
                {baseOfficialMinutes > 0
                  ? t('home.timerWithMins', { label: t('home.timer15'), min: scaledMinutesFor(1.5) })
                  : t('home.timer15')}
              </option>
              <option value="custom">{t('home.timerCustom')}</option>
            </select>
            {timerPreset === 'custom' && (
              <NumericInput
                value={customMinutes}
                min={1}
                max={240}
                integer
                suffix={t('home.minutesUnitShort')}
                label={t('home.timerCustom')}
                className="!w-[96px] h-11"
                onCommit={setCustomMinutes}
              />
            )}
          </div>
        </div>
      </div>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-2 text-[13px] leading-[18px] text-ink-soft min-w-0 flex-1">
          <Clock className="w-3.5 h-3.5 text-ink-muted shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <div>
              {mockMode === 'pool'
                ? t('home.poolHint', { unseen: poolUnseenForScope, live: poolLiveForScope })
                : batchQuestionCount === 1
                  ? t('home.batchCountHintOne')
                  : t('home.batchCountHintMany', { count: batchQuestionCount })}
            </div>
            {mockMode === 'pool' && mockScope === 'ALL' && fullMockMixSummary && (
              <div className="text-[12px] text-ink-muted tabular-nums">
                {t('home.mockMixPreview', { mix: fullMockMixSummary })}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          disabled={launching !== null || mockQuestionCount === 0}
          onClick={handleLaunchMock}
          className="h-11 px-5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold transition-tactile disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          {launching === 'mock'
            ? t('home.startingMock')
            : mockMode === 'pool'
              ? t('home.startNMock', { count: mockQuestionCount })
              : t('home.startMockTest')}
        </button>
      </div>
    </section>
  );
}
