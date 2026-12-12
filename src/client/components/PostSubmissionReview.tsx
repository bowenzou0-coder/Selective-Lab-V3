import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LanguageToggle, useI18n } from '../i18n';
import { formatDurationCompact } from '../i18n/sessionLabels';
import { SegmentedControl } from './ui/SegmentedControl';
import { ArrowLeft, Check, CheckCircle2, ChevronDown, Clock, Grid, Loader2, Repeat2, Sparkles, Zap } from 'lucide-react';
import { api, type SessionDetailResponse } from '../api';
import type {
  EvidenceCitationRef,
  MarkingResult,
  PracticeVariantsResponse,
  SessionSubmissionPayload,
  StudentQuestionView,
} from '../../shared/contracts';
import {
  evaluateNswBenchmark,
  extractBenchmarkScoresFromSession,
  type NswPerformanceBand,
} from '../../shared/nswBenchmark';
import { QuestionWorkspace } from './QuestionWorkspace';
import { WritingReviewSection } from './review/WritingReviewSection';
import {
  matchesReviewFilter,
  ObjectiveStatusChip,
  ReviewFilterTabs,
  ReviewItemPills,
  ReviewPrevNext,
  SaveToFlashcardsButton,
  type ItemStatus,
  type ReviewFilter,
} from './review/ObjectiveReviewList';
import { FlagQuestionButton, FlagQuestionModal, useQuestionFlagging } from './review/FlagQuestionModal';
import { useWritingEvaluation } from './review/useWritingEvaluation';
import { ReviewRepairButton } from './repair/ReviewRepairButton';
import type { AnnotationFilter, WritingViewMode } from './review/reviewUtils';
import { SimilarPracticeDrillView } from './review/SimilarPracticeDrillView';
import {
  isStudentQuestionEligibleForSimilar,
  readStoredSimilarDrill,
  type StoredSimilarDrillState,
} from './review/similarPracticeHelpers';

interface PostSubmissionReviewProps {
  sessionId: string;
  sessionTitle?: string;
  sessionMode?: string;
  startWithQuestions?: boolean;
  isSandbox?: boolean;
  correctSlots: number;
  totalSlots: number;
  elapsedSec: number;
  questions: StudentQuestionView[];
  reviewResults: Record<string, MarkingResult[]>;
  questionTimeSecById?: Record<string, number>;
  sessionImpact?: SessionSubmissionPayload['sessionImpact'];
  writingReview?: SessionDetailResponse['writingReview'];
  /** Optional external jump (used by the interactive sample-exam review walkthrough). */
  externalSelectedQuestionId?: string;
  /** Optional interactive tutorial observer for live filter / evidence / writing-tab clicks. */
  onReviewInteraction?: (event: 'filter' | 'evidence' | 'exemplar') => void;
  onDoneHome: () => void;
  onViewProgress: () => void;
  onViewBenchmarks?: () => void;
  /** Opens a newly created repair drill; the repair button is hidden without it. */
  onStartRepairDrill?: (sessionId: string) => void;
  /** Disable ephemeral AI similar-question generation in local tutorial sandboxes. */
  allowSimilarPractice?: boolean;
  /** Shows "Save to flashcards" on each objective question (Joy + admins only). */
  flashcardsEnabled?: boolean;
}

/** "Time traps: 3 7" style group; each number jumps to that question. */
function PaceLinks({
  icon,
  label,
  hint,
  ids,
  fallback,
  activeId,
  numberOf,
  onJump,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  ids: string[];
  /** Shown when per-question timings are missing and only the server count is known. */
  fallback: string;
  activeId: string | undefined;
  numberOf: (qid: string) => number;
  onJump: (qid: string) => void;
}) {
  const { t } = useI18n();
  if (ids.length === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-ink font-medium" title={hint}>
        {icon}
        <span>{fallback}</span>
      </span>
    );
  }
  return (
    <span role="group" aria-label={`${label}. ${hint}`} className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-1 font-medium text-ink" title={hint}>
        {icon}
        <span>{label}</span>
      </span>
      {ids.map((qid) => {
        const num = numberOf(qid);
        const current = qid === activeId;
        return (
          <button
            key={qid}
            type="button"
            onClick={() => onJump(qid)}
            aria-current={current ? 'true' : undefined}
            aria-label={t('rev.goToQuestion', { num })}
            className={`relative inline-flex h-8 min-w-8 items-center justify-center rounded-[8px] border px-2 font-sans-display text-[13px] font-semibold tabular-nums cursor-pointer transition-tactile before:absolute before:-inset-1.5 before:content-[''] ${
              current
                ? 'border-ink bg-white text-ink shadow-[inset_0_0_0_1px_var(--text-primary)]'
                : 'border-line-strong bg-white text-ink hover:bg-shell'
            }`}
          >
            {t('rev.qShort', { num })}
          </button>
        );
      })}
    </span>
  );
}

const REVIEW_NAVIGATOR_ID = 'review-navigator-panel';

export function PostSubmissionReview({
  sessionId,
  sessionTitle,
  sessionMode,
  isSandbox,
  startWithQuestions,
  correctSlots,
  totalSlots,
  elapsedSec,
  questions,
  reviewResults,
  questionTimeSecById,
  sessionImpact,
  writingReview: initialWritingReview,
  externalSelectedQuestionId,
  onReviewInteraction,
  onDoneHome,
  onViewProgress,
  onViewBenchmarks,
  onStartRepairDrill,
  allowSimilarPractice = true,
  flashcardsEnabled = false,
}: PostSubmissionReviewProps) {
  const { t, isZh, sectionShortLabel } = useI18n();
  const [writingReview, setWritingReview] = useState(initialWritingReview || []);

  const isWritingOnly =
    questions.length > 0 && questions.every((q) => q.formatType === 'WRIT_TYPED_TASK');
  const hasBreakdownView =
    !externalSelectedQuestionId && !(isWritingOnly && questions.length <= 1);

  const [view, setView] = useState<'breakdown' | 'question'>(hasBreakdownView && !startWithQuestions ? 'breakdown' : 'question');
  const [navOpen, setNavOpen] = useState(false);
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [writingViewMode, setWritingViewMode] = useState<WritingViewMode>('critique');
  const [annotationFilter, setAnnotationFilter] = useState<AnnotationFilter>('all');
  const [showInlineMarkers, setShowInlineMarkers] = useState(true);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [selectedExemplarAnnId, setSelectedExemplarAnnId] = useState<string | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>(
    questions[0]?.questionId || ''
  );
  const [activeEvidenceRef, setActiveEvidenceRef] = useState<EvidenceCitationRef | null>(null);
  const [activeSimilarDrill, setActiveSimilarDrill] = useState<StoredSimilarDrillState | null>(null);
  const [generatingSimilarForQid, setGeneratingSimilarForQid] = useState<string | null>(null);
  const [similarError, setSimilarError] = useState('');

  const flagging = useQuestionFlagging(sessionId);

  useEffect(() => {
    if (initialWritingReview) {
      setWritingReview(initialWritingReview);
    }
  }, [initialWritingReview]);

  useEffect(() => {
    if (externalSelectedQuestionId) {
      setFilter('all');
      setSelectedQuestionId(externalSelectedQuestionId);
      setActiveEvidenceRef(null);
      setNavOpen(false);
      setView('question');
    }
  }, [externalSelectedQuestionId]);

  const benchmark = sessionMode === 'benchmark_exam' && !isSandbox;
  const { evaluatingId, evalError, evaluateWriting } = useWritingEvaluation({
    benchmark,
    sessionId,
    writingReview,
    setWritingReview,
    onEvaluated: () => {
      setSelectedAnnotationId(null);
      setSelectedExemplarAnnId(null);
    },
  });

  const accuracy = totalSlots > 0 ? Math.round((correctSlots / totalSlots) * 100) : 0;

  const itemStatusMap = useMemo(() => {
    const map = new Map<string, ItemStatus>();
    for (const q of questions) {
      if (q.formatType === 'WRIT_TYPED_TASK') {
        map.set(q.questionId, { isCorrect: true, hasIncorrect: false, hasUnanswered: false });
        continue;
      }
      const res = reviewResults[q.questionId] || [];
      const hasUnanswered = res.some((r) => r.selectedAnswer === null);
      const hasIncorrect = res.some((r) => !r.isCorrect);
      map.set(q.questionId, {
        isCorrect: res.length > 0 && !hasIncorrect,
        hasIncorrect,
        hasUnanswered,
      });
    }
    return map;
  }, [questions, reviewResults]);

  const counts = useMemo(() => {
    let incorrect = 0;
    let unanswered = 0;
    for (const st of itemStatusMap.values()) {
      if (st.hasIncorrect) incorrect++;
      if (st.hasUnanswered) unanswered++;
    }
    return { all: questions.length, incorrect, unanswered };
  }, [questions.length, itemStatusMap]);

  const filteredQuestions = useMemo(
    () => questions.filter((q) => matchesReviewFilter(itemStatusMap.get(q.questionId), filter)),
    [questions, filter, itemStatusMap]
  );

  const questionNumberById = useMemo(() => {
    const map = new Map<string, number>();
    questions.forEach((q, idx) => map.set(q.questionId, idx + 1));
    return map;
  }, [questions]);

  const sessionBenchmark = useMemo(
    () =>
      extractBenchmarkScoresFromSession({
        questions,
        reviewResults,
        writingReview,
        sessionTitle,
      }),
    [questions, reviewResults, writingReview, sessionTitle]
  );

  const showSessionBenchmark =
    (benchmark || (sessionBenchmark.hasObjectiveMultiSection && questions.length >= 20)) &&
    (sessionBenchmark.writingEvaluated || (benchmark && writingReview[0]?.responseText?.trim() === ''));

  const readOnlyBenchmarkEval = useMemo(() => {
    if (!showSessionBenchmark) return null;
    return evaluateNswBenchmark({
      read: sessionBenchmark.read,
      math: sessionBenchmark.math,
      think: sessionBenchmark.think,
      writ: sessionBenchmark.writ,
      difficulty: sessionBenchmark.suggestedDifficulty,
      weighting: 'official_2025_equal',
      genderFilter: 'all',
    });
  }, [showSessionBenchmark, sessionBenchmark]);

  const bandShortLabel = (band: NswPerformanceBand): string => {
    if (band === 'top_10') return t('bench.bandTop10');
    if (band === 'next_15') return t('bench.bandNext15');
    if (band === 'next_25') return t('bench.bandNext25');
    return t('bench.bandLowest50');
  };

  const activeIndex = useMemo(
    () => Math.max(0, filteredQuestions.findIndex((q) => q.questionId === selectedQuestionId)),
    [filteredQuestions, selectedQuestionId]
  );
  const activeQuestion = filteredQuestions[activeIndex] || filteredQuestions[0] || null;

  const activeAnswersByPartId = useMemo(() => {
    const out: Record<string, string | null> = {};
    if (!activeQuestion) return out;
    const res = reviewResults[activeQuestion.questionId] || [];
    for (const r of res) {
      out[r.partId] = r.selectedAnswer;
    }
    return out;
  }, [activeQuestion, reviewResults]);

  const handleSelectQuestion = useCallback((qid: string) => {
    setSelectedQuestionId(qid);
    setActiveEvidenceRef(null);
    setSimilarError('');
    setNavOpen(false);
  }, []);

  const openQuestionFromBreakdown = useCallback(
    (qid: string, nextFilter?: ReviewFilter) => {
      if (nextFilter) {
        setFilter(nextFilter);
      } else {
        const status = itemStatusMap.get(qid);
        if (!matchesReviewFilter(status, filter)) setFilter('all');
      }
      handleSelectQuestion(qid);
      setView('question');
    },
    [filter, handleSelectQuestion, itemStatusMap]
  );

  const jumpToQuestion = (qid: string) => {
    openQuestionFromBreakdown(qid);
  };

  const handleOpenSimilarPractice = useCallback(async () => {
    if (!activeQuestion || !allowSimilarPractice || generatingSimilarForQid) return;
    setSimilarError('');

    const cached = readStoredSimilarDrill(sessionId, activeQuestion.questionId);
    if (cached && !cached.finished) {
      setActiveSimilarDrill(cached);
      return;
    }

    const avoidPrompts = cached
      ? Array.from(
          new Set([
            ...cached.previousPrompts,
            ...cached.drill.items.map((it) => it.promptText.slice(0, 120)),
          ])
        ).slice(-10)
      : undefined;

    setGeneratingSimilarForQid(activeQuestion.questionId);
    try {
      const drill = await api.generatePracticeVariants(sessionId, {
        questionId: activeQuestion.questionId,
        count: 5,
        ...(avoidPrompts && avoidPrompts.length > 0 ? { avoidPrompts } : {}),
      });
      setActiveSimilarDrill({
        sessionId,
        seedQuestionId: activeQuestion.questionId,
        drill,
        currentIndex: 0,
        answersByPartId: {},
        eliminatedByPartId: {},
        checkedVariantIds: [],
        finished: false,
        previousPrompts: avoidPrompts ?? [],
      });
    } catch (err) {
      setSimilarError(err instanceof Error ? err.message : t('similar.generateError'));
    } finally {
      setGeneratingSimilarForQid(null);
    }
  }, [activeQuestion, allowSimilarPractice, generatingSimilarForQid, sessionId, t]);

  const handleGenerateMoreSimilar = useCallback(
    async (avoidPrompts: string[]): Promise<PracticeVariantsResponse | null> => {
      if (!activeSimilarDrill || generatingSimilarForQid) return null;
      setSimilarError('');
      setGeneratingSimilarForQid(activeSimilarDrill.seedQuestionId);
      try {
        return await api.generatePracticeVariants(sessionId, {
          questionId: activeSimilarDrill.seedQuestionId,
          count: 5,
          avoidPrompts,
        });
      } catch (err) {
        setSimilarError(err instanceof Error ? err.message : t('similar.generateError'));
        return null;
      } finally {
        setGeneratingSimilarForQid(null);
      }
    },
    [activeSimilarDrill, generatingSimilarForQid, sessionId, t]
  );

  const handleFilterChange = (next: ReviewFilter) => {
    setFilter(next);
    setActiveEvidenceRef(null);
    onReviewInteraction?.('filter');
    const nextList = questions.filter((q) => matchesReviewFilter(itemStatusMap.get(q.questionId), next));
    if (nextList.length > 0 && !nextList.some((q) => q.questionId === selectedQuestionId)) {
      setSelectedQuestionId(nextList[0].questionId);
    }
  };

  const isActiveWriting = activeQuestion?.formatType === 'WRIT_TYPED_TASK';
  const activeWritingReview = useMemo(
    () =>
      isActiveWriting && activeQuestion
        ? writingReview.find((w) => w.questionId === activeQuestion.questionId) || writingReview[0] || null
        : null,
    [isActiveWriting, activeQuestion, writingReview]
  );

  const activeStatus = activeQuestion ? itemStatusMap.get(activeQuestion.questionId) : undefined;
  const activeDwellSec = activeQuestion ? questionTimeSecById?.[activeQuestion.questionId] : undefined;
  const activeTargetSec = useMemo(() => {
    if (!activeQuestion || activeQuestion.formatType === 'WRIT_TYPED_TASK') return 0;
    return activeQuestion.parts.reduce((sum, p) => sum + (p.targetTimeSec || 60), 0);
  }, [activeQuestion]);
  // Which questions were time traps (slow and still wrong) or rushed misses (fast and wrong).
  // Mirrors the server rule behind sessionImpact so the strip's links match its counts.
  const paceFlagById = useMemo(() => {
    const map = new Map<string, 'time_trap' | 'rushed'>();
    if (!questionTimeSecById) return map;
    for (const q of questions) {
      if (q.formatType === 'WRIT_TYPED_TASK') continue;
      const dwell = questionTimeSecById[q.questionId];
      if (typeof dwell !== 'number' || !Number.isFinite(dwell) || dwell <= 0) continue;
      const res = reviewResults[q.questionId] || [];
      const allCorrect = res.length > 0 && res.every((r) => r.isCorrect);
      if (allCorrect) continue;
      const target = q.parts.reduce((sum, p) => sum + (p.targetTimeSec || 60), 0);
      if (dwell >= Math.max(90, target * 1.8)) map.set(q.questionId, 'time_trap');
      else if (dwell <= 15 && res.some((r) => r.selectedAnswer !== null)) map.set(q.questionId, 'rushed');
    }
    return map;
  }, [questions, questionTimeSecById, reviewResults]);
  const timeTrapIds = useMemo(
    () => questions.filter((q) => paceFlagById.get(q.questionId) === 'time_trap').map((q) => q.questionId),
    [questions, paceFlagById]
  );
  const rushedIds = useMemo(
    () => questions.filter((q) => paceFlagById.get(q.questionId) === 'rushed').map((q) => q.questionId),
    [questions, paceFlagById]
  );
  const activePaceFlag = activeQuestion ? paceFlagById.get(activeQuestion.questionId) ?? null : null;

  const showImpactStrip = Boolean(
    sessionImpact &&
      !isWritingOnly &&
      (sessionImpact.repairsCleared > 0 ||
        sessionImpact.timeTrapCount > 0 ||
        sessionImpact.rushedMissCount > 0)
  );
  const writingFooterNav =
    filteredQuestions.length > 1 || activeQuestion ? (
      <ReviewPrevNext
        items={filteredQuestions}
        activeIndex={activeIndex}
        onSelect={handleSelectQuestion}
        className="pt-4 mt-6 border-t border-line flex flex-wrap items-center justify-between gap-2 sm:gap-3"
        centerActions={
          activeQuestion ? (
            <FlagQuestionButton flagging={flagging} questionId={activeQuestion.questionId} />
          ) : undefined
        }
      />
    ) : null;

  const canPractiseSimilar =
    allowSimilarPractice && isStudentQuestionEligibleForSimilar(activeQuestion);
  const isGeneratingCurrentSimilar = Boolean(
    activeQuestion && generatingSimilarForQid === activeQuestion.questionId
  );
  const hasCachedUnfinishedSimilar = useMemo(() => {
    if (!canPractiseSimilar || !activeQuestion) return false;
    const cached = readStoredSimilarDrill(sessionId, activeQuestion.questionId);
    return Boolean(cached && !cached.finished);
  }, [canPractiseSimilar, activeQuestion, sessionId, activeSimilarDrill]);

  if (activeSimilarDrill) {
    return (
      <SimilarPracticeDrillView
        initialState={activeSimilarDrill}
        seedQuestionNumber={questionNumberById.get(activeSimilarDrill.seedQuestionId) ?? 1}
        generatingMore={generatingSimilarForQid === activeSimilarDrill.seedQuestionId}
        generateMoreError={similarError}
        onGenerateMore={handleGenerateMoreSimilar}
        onBackToReview={() => {
          setSimilarError('');
          setActiveSimilarDrill(null);
        }}
      />
    );
  }

  const firstQuestionId = questions[0]?.questionId;
  const firstIncorrectId = useMemo(
    () => questions.find((q) => itemStatusMap.get(q.questionId)?.hasIncorrect)?.questionId,
    [questions, itemStatusMap]
  );

  if (view === 'breakdown' && hasBreakdownView) {
    return (
      <div className="min-h-dvh flex flex-col bg-canvas text-ink">
        {/* Breakdown Top Rail */}
        <header className="shrink-0 sticky top-0 z-30 border-b border-line bg-white px-4 sm:px-5 min-h-[60px] py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="font-sans-display font-semibold text-[16px] leading-6 text-ink truncate">
              {sessionTitle || t('rev.breakdownHeading')}
            </h1>
            {totalSlots > 0 && (
              <span className="hidden sm:inline-flex items-baseline gap-2 text-[14px] text-ink-muted tabular-nums whitespace-nowrap">
                <span className="font-sans-display font-semibold text-ink">
                  {correctSlots}/{totalSlots}
                </span>
                <span>{accuracy}%</span>
                <span>{formatDurationCompact(elapsedSec, t, true)}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <LanguageToggle compact />
            {benchmark && onViewBenchmarks && (
              <button
                type="button"
                onClick={onViewBenchmarks}
                className="h-11 px-4 inline-flex items-center rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-semibold text-ink cursor-pointer transition-tactile whitespace-nowrap"
              >
                {t('rev.openBenchmarkReport')}
              </button>
            )}
            <button
              type="button"
              onClick={onViewProgress}
              className="h-11 px-4 inline-flex items-center rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-semibold text-ink cursor-pointer transition-tactile whitespace-nowrap"
            >
              {t('rev.viewProgress')}
            </button>
            <button
              type="button"
              onClick={onDoneHome}
              className="h-11 px-4 inline-flex items-center rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold cursor-pointer transition-tactile whitespace-nowrap"
            >
              {t('rev.backToStudio')}
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 sm:px-5 py-6">
          <div className="mx-auto max-w-[1360px] space-y-5">
            {/* Score & Primary Actions */}
            <section className="rounded-[20px] border border-line bg-white p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <div className="font-serif-display font-normal text-[40px] leading-[44px] tracking-[-0.015em] text-ink tabular-nums">
                    {totalSlots > 0 ? `${correctSlots}/${totalSlots}` : t('rev.writingSubmitted')}
                  </div>
                  {totalSlots > 0 && (
                    <span className="font-sans-display font-semibold text-[20px] leading-[26px] text-ink tabular-nums">
                      {accuracy}%
                    </span>
                  )}
                  <span className="text-[15px] text-ink-muted tabular-nums">
                    {formatDurationCompact(elapsedSec, t, true)}
                  </span>
                </div>
                {sessionTitle && (
                  <p className="text-[14px] text-ink-soft">{sessionTitle}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {firstQuestionId && (
                  <button
                    type="button"
                    onClick={() => openQuestionFromBreakdown(firstQuestionId, 'all')}
                    className="h-11 px-5 inline-flex items-center rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold cursor-pointer transition-tactile whitespace-nowrap"
                  >
                    {t('rev.reviewQuestions')}
                  </button>
                )}
                {firstIncorrectId && counts.incorrect > 0 && (
                  <button
                    type="button"
                    onClick={() => openQuestionFromBreakdown(firstIncorrectId, 'incorrect')}
                    className="h-11 px-4 inline-flex items-center rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-semibold text-ink cursor-pointer transition-tactile whitespace-nowrap"
                  >
                    {t('rev.reviewMistakes', { count: counts.incorrect })}
                  </button>
                )}
                {onStartRepairDrill && (
                  <ReviewRepairButton
                    sessionMode={sessionMode}
                    questions={questions}
                    reviewResults={reviewResults}
                    onLaunched={onStartRepairDrill}
                  />
                )}
              </div>
            </section>

            {benchmark && !showSessionBenchmark && (
              <section role="status" className="rounded-[16px] border border-line bg-white p-5 flex flex-wrap items-center gap-3">
                {evalError && writingReview[0] ? (
                  <>
                    <span>{t('bm.markFailed')}</span>
                    <button className="min-h-11 px-4 bg-ink text-white rounded-[10px] cursor-pointer" onClick={() => evaluateWriting(writingReview[0].submissionId)}>{t('bm.retryMark')}</button>
                  </>
                ) : writingReview[0] ? <><Loader2 className="size-4 animate-spin" />{t('bm.marking')}</> : t('bm.missing')}
              </section>
            )}
            {/* Estimated NSW Selective Standing */}
            {showSessionBenchmark && readOnlyBenchmarkEval && (
              <section className="rounded-[20px] border border-line bg-white p-5 sm:p-6 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h2 className="font-sans-display font-semibold text-[16px] text-ink">
                      {t('bm.reviewStripTitle')}
                    </h2>
                    <p className="text-[13px] text-ink-muted">
                      {sessionBenchmark.writingEvaluated
                        ? t('bench.seededFromSession')
                        : t('bm.blank')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 tabular-nums">
                    <span className="whitespace-nowrap font-sans-display text-[26px] font-semibold text-ink">
                      {readOnlyBenchmarkEval.scaledScore120.toFixed(1)} <span className="text-base font-medium text-ink-soft">/ 120</span>
                    </span>
                    <span className="text-[15px] text-ink-soft">
                      {t('bench.stateRankShort', {
                        rank: readOnlyBenchmarkEval.estimatedStateRank.toLocaleString(),
                        pct: readOnlyBenchmarkEval.estimatedPercentile,
                      })}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 border-t border-line pt-4 text-sm tabular-nums sm:grid-cols-4">
                  {(['READ', 'MATH', 'THINK', 'WRIT'] as const).map((sec) => {
                    const ev = readOnlyBenchmarkEval.sections[sec];
                    return (
                      <span
                        key={sec}
                        className="text-ink-soft"
                      >
                        <span className="block font-sans-display text-base font-semibold text-ink">{sectionShortLabel(sec)} {ev.score}/{ev.maxScore}</span>
                        {bandShortLabel(ev.band)}
                      </span>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Session Momentum & Pace Impact */}
            {showImpactStrip && sessionImpact && (
              <section className="rounded-[20px] border border-line bg-white p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-[13px] tabular-nums">
                  <span className="inline-flex items-center gap-1.5 font-sans-display font-semibold text-[15px] text-ink">
                    <Sparkles className="w-4 h-4 text-ink-soft" />
                    <span>{t('rev.impactTitle')}</span>
                  </span>
                  {sessionImpact.repairsCleared > 0 && (
                    <span className="inline-flex items-center gap-1 text-mastered-text font-medium">
                      <Check className="w-3.5 h-3.5" aria-hidden />
                      {t('rev.repairsCleared', { count: sessionImpact.repairsCleared })}
                    </span>
                  )}
                  {(timeTrapIds.length > 0 || sessionImpact.timeTrapCount > 0) && (
                    <PaceLinks
                      icon={<Clock className="w-3.5 h-3.5" aria-hidden />}
                      label={t('rev.timeTrapsLabel')}
                      hint={t('rev.timeTrapHint')}
                      ids={timeTrapIds}
                      fallback={t('rev.timeTrapCount', { count: sessionImpact.timeTrapCount })}
                      activeId={undefined}
                      numberOf={(qid) => questionNumberById.get(qid) ?? 1}
                      onJump={jumpToQuestion}
                    />
                  )}
                  {(rushedIds.length > 0 || sessionImpact.rushedMissCount > 0) && (
                    <PaceLinks
                      icon={<Zap className="w-3.5 h-3.5" aria-hidden />}
                      label={t('rev.rushedLabel')}
                      hint={t('rev.rushedHint')}
                      ids={rushedIds}
                      fallback={t('rev.rushedMissCount', { count: sessionImpact.rushedMissCount })}
                      activeId={undefined}
                      numberOf={(qid) => questionNumberById.get(qid) ?? 1}
                      onJump={jumpToQuestion}
                    />
                  )}
                </div>
              </section>
            )}

            {/* Wrapped Rows-of-30 Question Map */}
            {questions.length > 0 && (
              <section className="rounded-[20px] border border-line bg-white p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h2 className="font-sans-display font-semibold text-[16px] text-ink">
                      {t('rev.questionsMapTitle')}
                    </h2>
                    <p className="text-[13px] text-ink-muted">{t('rev.questionsMapHint')}</p>
                  </div>
                  {!isWritingOnly && (
                    <ReviewFilterTabs filter={filter} counts={counts} onChange={handleFilterChange} />
                  )}
                </div>

                {filteredQuestions.length === 0 ? (
                  <div className="py-6 text-center space-y-3">
                    <p className="text-[14px] text-ink-soft">{t('rev.noFilteredItems', { filter })}</p>
                    <button
                      type="button"
                      onClick={() => handleFilterChange('all')}
                      className="h-11 px-4 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-semibold text-ink cursor-pointer transition-tactile"
                    >
                      {t('rev.showAllItems')}
                    </button>
                  </div>
                ) : (
                  <ReviewItemPills
                    items={filteredQuestions}
                    questionNumberById={questionNumberById}
                    itemStatusMap={itemStatusMap}
                    activeQuestionId={undefined}
                    onSelect={(qid) => openQuestionFromBreakdown(qid)}
                  />
                )}
              </section>
            )}
          </div>
        </main>
      </div>
    );
  }

  const showNavigatorToggle =
    filteredQuestions.length > 0 && !(isWritingOnly && filteredQuestions.length <= 1);

  const objectiveFooterActions = activeQuestion ? (
    <>
      {canPractiseSimilar && (
        <button
          type="button"
          disabled={Boolean(generatingSimilarForQid)}
          onClick={() => void handleOpenSimilarPractice()}
          className="inline-flex h-11 items-center gap-1.5 px-3 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[13px] font-sans-display font-semibold text-ink cursor-pointer whitespace-nowrap disabled:opacity-55 transition-tactile"
        >
          {isGeneratingCurrentSimilar ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden />
          ) : (
            <Repeat2 className="w-3.5 h-3.5 shrink-0" aria-hidden />
          )}
          <span>
            {isGeneratingCurrentSimilar
              ? t('similar.generating')
              : hasCachedUnfinishedSimilar
                ? t('similar.resumeBtn')
                : t('similar.practiseFiveBtn')}
          </span>
        </button>
      )}
      {flashcardsEnabled && !isActiveWriting && (
        <SaveToFlashcardsButton
          question={activeQuestion}
          results={reviewResults[activeQuestion.questionId] || []}
        />
      )}
      <FlagQuestionButton flagging={flagging} questionId={activeQuestion.questionId} />
    </>
  ) : undefined;

  return (
    <div className="min-h-dvh min-[860px]:h-dvh min-[860px]:overflow-hidden flex flex-col bg-canvas text-ink">
      {/* Quiet Review Top Rail — aligned in height and structure with Exam Browser */}
      <header data-tour="review-header" className="shrink-0 sticky top-0 z-30 border-b border-line bg-white">
        <div className="px-4 sm:px-5 min-h-[60px] py-2 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 gap-y-2">
          {/* Left: Breakdown button + Question X of Y + status/dwell (or Writing mode tabs) */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 min-w-0">
            {hasBreakdownView && (
              <button
                type="button"
                onClick={() => {
                  setNavOpen(false);
                  setView('breakdown');
                }}
                className="inline-flex h-11 items-center gap-1.5 px-3 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-medium text-ink cursor-pointer whitespace-nowrap transition-tactile shrink-0"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>{t('rev.breakdownBtn')}</span>
              </button>
            )}

            {activeQuestion && (!isActiveWriting || questions.length > 1) && (
              <span className="font-sans-display font-semibold text-[14px] text-ink tabular-nums whitespace-nowrap">
                {t('session.qOfTotal', {
                  current: questionNumberById.get(activeQuestion.questionId) ?? 1,
                  total: questions.length,
                })}
              </span>
            )}

            {activeQuestion && isActiveWriting ? (
              <div data-tour="review-writing-tabs">
                <SegmentedControl<WritingViewMode>
                  ariaLabel={t('rev.writingMetricsTitle')}
                  className="bg-canvas border-line"
                  segmentClassName="px-3 min-h-11"
                  value={writingViewMode}
                  onChange={(nextMode) => {
                    setWritingViewMode(nextMode);
                    if (nextMode === 'exemplar') onReviewInteraction?.('exemplar');
                  }}
                  options={[
                    { value: 'critique', label: t('rev.tabCritique') },
                    { value: 'exemplar', label: t('rev.tabExemplar') },
                    { value: 'prompt', label: t('rev.tabPrompt') },
                  ]}
                />
              </div>
            ) : activeQuestion ? (
              <>
                {activeStatus && <ObjectiveStatusChip status={activeStatus} />}
                {typeof activeDwellSec === 'number' && activeDwellSec > 0 && (
                  <span data-tour="review-dwell" className="inline-flex items-center gap-2 whitespace-nowrap">
                    {activePaceFlag && (
                      <span
                        title={activePaceFlag === 'time_trap' ? t('rev.timeTrapHint') : t('rev.rushedHint')}
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-ink bg-white px-2.5 text-[13px] font-sans-display font-semibold text-ink"
                      >
                        {activePaceFlag === 'time_trap' ? (
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden />
                        ) : (
                          <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden />
                        )}
                        {activePaceFlag === 'time_trap' ? t('rev.timeTrapBadge') : t('rev.rushedBadge')}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 text-[13px] font-medium tabular-nums ${
                        activePaceFlag ? 'text-ink' : 'text-ink-muted'
                      }`}
                    >
                      {!activePaceFlag && <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden />}
                      {t('rev.questionDwell', {
                        spent: formatDurationCompact(activeDwellSec, t),
                        target: formatDurationCompact(activeTargetSec || 60, t),
                      })}
                    </span>
                  </span>
                )}
              </>
            ) : null}
          </div>

          {/* Right: Filter tabs, Navigator toggle, Language, Back to studio */}
          <div className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-2 ml-auto">
            {!isWritingOnly && (
              <div data-tour="review-filters">
                <ReviewFilterTabs filter={filter} counts={counts} onChange={handleFilterChange} />
              </div>
            )}

            {showNavigatorToggle && (
              <button
                type="button"
                onClick={() => setNavOpen((v) => !v)}
                aria-expanded={navOpen}
                aria-controls={REVIEW_NAVIGATOR_ID}
                aria-label={t('session.navigator')}
                className={`inline-flex h-11 min-w-11 items-center justify-center gap-1.5 px-3 rounded-[10px] border text-[14px] font-sans-display font-medium cursor-pointer whitespace-nowrap transition-tactile ${
                  navOpen
                    ? 'border-ink bg-canvas text-ink'
                    : 'border-line-strong bg-white hover:bg-canvas text-ink'
                }`}
              >
                <Grid className="w-4 h-4" />
                <span className="hidden xl:inline">{t('session.navigator')}</span>
                <ChevronDown
                  className={`w-4 h-4 opacity-70 transition-transform ${navOpen ? 'rotate-180' : ''}`}
                />
              </button>
            )}

            <span className="hidden sm:inline-flex">
              <LanguageToggle compact />
            </span>

            <button
              type="button"
              onClick={onDoneHome}
              className="h-11 px-4 inline-flex items-center rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold cursor-pointer transition-tactile whitespace-nowrap"
            >
              {t('rev.backToStudio')}
            </button>
          </div>
        </div>

        {/* Thin 6px progress overview (mirrors Exam Browser's ExamProgressStrip) */}
        {showNavigatorToggle && (
          <ReviewItemPills
            strip
            questionNumberById={questionNumberById}
            onSelect={handleSelectQuestion}
            items={filteredQuestions}
            itemStatusMap={itemStatusMap}
            activeQuestionId={activeQuestion?.questionId}
          />
        )}

        {/* Collapsible rows-of-30 Navigator drawer (aligned with Test's SessionNavigatorDrawer) */}
        {navOpen && showNavigatorToggle && (
          <div
            id={REVIEW_NAVIGATOR_ID}
            role="region"
            aria-label={t('session.navigator')}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              e.stopPropagation();
              setNavOpen(false);
              document.querySelector<HTMLElement>(`[aria-controls="${REVIEW_NAVIGATOR_ID}"]`)?.focus();
            }}
            className="border-t border-line bg-canvas px-4 sm:px-5 py-4"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] text-ink-soft">
                <span className="font-medium tabular-nums">
                  {totalSlots > 0 ? `${correctSlots}/${totalSlots} (${accuracy}%)` : t('rev.writingSubmitted')}
                </span>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded-[4px] bg-mastered-bg ring-1 ring-mastered-text/40" /> {t('ws.correct')}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded-[4px] bg-repair-bg ring-1 ring-repair-text/40" /> {isZh ? '错题' : 'Incorrect'}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded-[4px] bg-track" /> {t('ws.unanswered')}
                  </span>
                </div>
              </div>
              <ReviewItemPills
                items={filteredQuestions}
                questionNumberById={questionNumberById}
                itemStatusMap={itemStatusMap}
                activeQuestionId={activeQuestion?.questionId}
                onSelect={handleSelectQuestion}
              />
            </div>
          </div>
        )}

        {/* On-demand inline flag form or similar-practice error (0px when idle) */}
        {activeQuestion && (similarError || flagging.flaggingQid === activeQuestion.questionId) && (
          <div className="border-t border-line bg-canvas px-4 sm:px-5 py-2">
            {similarError && (
              <div
                role="alert"
                className="px-3 py-2 rounded-[10px] bg-repair-bg text-repair-text text-[13px] font-medium"
              >
                {similarError}
              </div>
            )}
            <FlagQuestionModal flagging={flagging} questionId={activeQuestion.questionId} />
          </div>
        )}
      </header>

      {/* Main Review Workspace */}
      {filteredQuestions.length === 0 ? (
        <main className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-md text-center space-y-4 p-8 rounded-[20px] bg-white border border-line">
            <CheckCircle2 className="w-8 h-8 text-mastered-text mx-auto" />
            <h2 className="font-sans-display font-semibold text-[17px] text-ink">
              {t('rev.noFilteredItems', { filter })}
            </h2>
            <button
              type="button"
              onClick={() => handleFilterChange('all')}
              className="h-11 px-5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold cursor-pointer transition-tactile"
            >
              {t('rev.showAllItems')}
            </button>
          </div>
        </main>
      ) : activeQuestion ? (
        <div className="flex-1 min-h-0 flex flex-col">
          {isActiveWriting ? (
            <WritingReviewSection
              question={activeQuestion}
              benchmark={benchmark}
              writingReview={activeWritingReview}
              viewMode={writingViewMode}
              annotationFilter={annotationFilter}
              onAnnotationFilterChange={setAnnotationFilter}
              showInlineMarkers={showInlineMarkers}
              onShowInlineMarkersChange={setShowInlineMarkers}
              selectedAnnotationId={selectedAnnotationId}
              onSelectAnnotation={setSelectedAnnotationId}
              selectedExemplarAnnId={selectedExemplarAnnId}
              onSelectExemplarAnn={setSelectedExemplarAnnId}
              evaluatingId={evaluatingId}
              evalError={evalError}
              onEvaluate={evaluateWriting}
              footerNav={writingFooterNav}
            />
          ) : (
            <QuestionWorkspace
              mode="review"
              question={activeQuestion}
              answersByPartId={activeAnswersByPartId}
              reviewResults={reviewResults[activeQuestion.questionId] || []}
              activeEvidenceRef={activeEvidenceRef}
              onSelectEvidenceRef={(ref) => {
                setActiveEvidenceRef(ref);
                if (ref) onReviewInteraction?.('evidence');
              }}
              footerNav={
                <ReviewPrevNext
                  items={filteredQuestions}
                  activeIndex={activeIndex}
                  onSelect={handleSelectQuestion}
                  className="flex flex-wrap items-center justify-between gap-2 sm:gap-3"
                  centerActions={objectiveFooterActions}
                />
              }
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
