import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, RefreshCw, Sparkles } from 'lucide-react';
import type { PracticeVariantsResponse } from '../../../shared/contracts';
import { LanguageToggle, useI18n } from '../../i18n';
import { QuestionWorkspace } from '../QuestionWorkspace';
import { isTypingTarget } from '../session/examShortcuts';
import {
  gradePracticeVariant,
  scorePracticeVariants,
  variantToStudentQuestionView,
  writeStoredSimilarDrill,
  type StoredSimilarDrillState,
} from './similarPracticeHelpers';

interface SimilarPracticeDrillViewProps {
  initialState: StoredSimilarDrillState;
  seedQuestionNumber: number;
  generatingMore: boolean;
  generateMoreError: string;
  onGenerateMore: (avoidPrompts: string[]) => Promise<PracticeVariantsResponse | null>;
  onBackToReview: () => void;
}

/** Untimed similar-question drill in the exam layout (pinned action bar). Nothing is saved to the server. */
export function SimilarPracticeDrillView({
  initialState,
  seedQuestionNumber,
  generatingMore,
  generateMoreError,
  onGenerateMore,
  onBackToReview,
}: SimilarPracticeDrillViewProps) {
  const { t, skillName } = useI18n();
  const [drill, setDrill] = useState<PracticeVariantsResponse>(initialState.drill);
  const [currentIndex, setCurrentIndex] = useState(
    Math.min(initialState.currentIndex, Math.max(0, initialState.drill.items.length - 1))
  );
  const [answersByPartId, setAnswersByPartId] = useState<Record<string, string | null>>(
    initialState.answersByPartId
  );
  const [eliminatedByPartId, setEliminatedByPartId] = useState<Record<string, string[]>>(
    initialState.eliminatedByPartId
  );
  const [checkedVariantIds, setCheckedVariantIds] = useState<string[]>(
    initialState.checkedVariantIds
  );
  const [finished, setFinished] = useState(initialState.finished);
  const [previousPrompts, setPreviousPrompts] = useState<string[]>(initialState.previousPrompts);

  const items = drill.items;
  const activeItem = items[currentIndex] || items[0];

  const studentViews = useMemo(
    () => items.map((item) => variantToStudentQuestionView(item)),
    [items]
  );
  const activeQuestionView = studentViews[currentIndex] || studentViews[0];

  // Persist ephemeral drill state in sessionStorage so accidental Safari reloads don't burn another call.
  useEffect(() => {
    writeStoredSimilarDrill({
      sessionId: initialState.sessionId,
      seedQuestionId: initialState.seedQuestionId,
      drill,
      currentIndex,
      answersByPartId,
      eliminatedByPartId,
      checkedVariantIds,
      finished,
      previousPrompts,
    });
  }, [
    initialState.sessionId,
    initialState.seedQuestionId,
    drill,
    currentIndex,
    answersByPartId,
    eliminatedByPartId,
    checkedVariantIds,
    finished,
    previousPrompts,
  ]);

  const isActiveRevealed = Boolean(
    activeItem && (finished || checkedVariantIds.includes(activeItem.variantId))
  );

  const activeReviewResults = useMemo(() => {
    if (!activeItem || !isActiveRevealed) return undefined;
    return [gradePracticeVariant(activeItem, answersByPartId[activeItem.partId])];
  }, [activeItem, isActiveRevealed, answersByPartId]);

  const scoreSummary = useMemo(
    () => scorePracticeVariants(items, answersByPartId),
    [items, answersByPartId]
  );

  const handleSelectAnswer = useCallback(
    (partId: string, key: string | null) => {
      if (isActiveRevealed) return;
      setAnswersByPartId((prev) => ({ ...prev, [partId]: key }));
    },
    [isActiveRevealed]
  );

  const handleToggleEliminate = useCallback(
    (partId: string, key: string) => {
      if (isActiveRevealed) return;
      setEliminatedByPartId((prev) => {
        const list = prev[partId] || [];
        const next = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
        return { ...prev, [partId]: next };
      });
    },
    [isActiveRevealed]
  );

  const handleCheckCurrent = useCallback(() => {
    if (!activeItem || isActiveRevealed) return;
    if (!answersByPartId[activeItem.partId]) return;
    setCheckedVariantIds((prev) =>
      prev.includes(activeItem.variantId) ? prev : [...prev, activeItem.variantId]
    );
  }, [activeItem, isActiveRevealed, answersByPartId]);

  const handleFinishPractice = useCallback(() => {
    setFinished(true);
    setCheckedVariantIds(items.map((it) => it.variantId));
  }, [items]);

  const handleRequestMore = useCallback(async () => {
    const nextAvoid = Array.from(
      new Set([...previousPrompts, ...items.map((it) => it.promptText.slice(0, 120))])
    ).slice(-10);
    const nextDrill = await onGenerateMore(nextAvoid);
    if (!nextDrill) return;
    setPreviousPrompts(nextAvoid);
    setDrill(nextDrill);
    setCurrentIndex(0);
    setAnswersByPartId({});
    setEliminatedByPartId({});
    setCheckedVariantIds([]);
    setFinished(false);
  }, [previousPrompts, items, onGenerateMore]);

  // Keyboard shortcuts matching the exam player (A-E / 1-5, Left/Right)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (!activeItem) return;
      if (e.key === 'ArrowLeft') {
        if (currentIndex > 0) {
          e.preventDefault();
          setCurrentIndex((i) => Math.max(0, i - 1));
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        if (currentIndex < items.length - 1) {
          e.preventDefault();
          setCurrentIndex((i) => Math.min(items.length - 1, i + 1));
        }
        return;
      }
      if (isActiveRevealed) return;
      const upper = e.key.toUpperCase();
      const optionKeys = activeItem.options.map((o) => o.key);
      let chosenKey: string | null = null;
      if (optionKeys.includes(upper)) {
        chosenKey = upper;
      } else if (/^[1-5]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < optionKeys.length) chosenKey = optionKeys[idx];
      }
      if (chosenKey) {
        e.preventDefault();
        setAnswersByPartId((prev) => ({
          ...prev,
          [activeItem.partId]: prev[activeItem.partId] === chosenKey ? null : chosenKey,
        }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeItem, currentIndex, items.length, isActiveRevealed]);

  if (!activeItem || !activeQuestionView) return null;

  const hasPickedCurrent = Boolean(answersByPartId[activeItem.partId]);
  const isLastItem = currentIndex >= items.length - 1;

  const footerNav = (
    <div className="flex items-center justify-between gap-3">
      <button
        type="button"
        disabled={currentIndex <= 0}
        onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
        className="px-4 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-sm font-sans-display font-medium text-ink inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition-tactile"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t('session.previous')}</span>
      </button>

      <div className="flex items-center gap-2">
        {!isActiveRevealed && (
          <button
            type="button"
            disabled={!hasPickedCurrent}
            onClick={handleCheckCurrent}
            className="px-4 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-stone text-ink text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-tactile"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{t('session.coachCheckBtn')}</span>
          </button>
        )}

        {!isLastItem ? (
          <button
            type="button"
            onClick={() => setCurrentIndex((i) => Math.min(items.length - 1, i + 1))}
            className="px-5 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-tactile"
          >
            <span>{t('session.next')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        ) : !finished ? (
          <button
            type="button"
            onClick={handleFinishPractice}
            className="px-5 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold cursor-pointer transition-tactile"
          >
            {t('similar.finishPractice')}
          </button>
        ) : (
          <button
            type="button"
            onClick={onBackToReview}
            className="px-5 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-tactile"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('similar.backToReview')}</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh min-[860px]:h-dvh min-[860px]:overflow-hidden flex flex-col bg-canvas text-ink">
      {/* Single-row exam-mirror top rail (no timer) */}
      <header className="shrink-0 sticky top-0 z-30 border-b border-line bg-shell">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 min-h-[48px] py-1.5 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
          {/* Left: Back to review + skill context + temporary badge */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBackToReview}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink cursor-pointer shrink-0 transition-tactile whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t('similar.backToReview')}</span>
            </button>

            <span className="font-sans-display font-semibold text-sm text-ink truncate">
              {t('similar.titleFromQuestion', { num: seedQuestionNumber })}
            </span>

            <span className="hidden lg:inline-flex items-center px-2.5 py-0.5 rounded-full bg-white border border-line text-[11px] font-medium text-ink-soft truncate max-w-[220px]">
              {skillName(drill.skillId)}
            </span>

            <span
              title={t('similar.temporaryTooltip')}
              className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-mastered-bg text-mastered-text text-[11px] font-medium whitespace-nowrap shrink-0"
            >
              {t('similar.temporaryBadge')}
            </span>
          </div>

          {/* Center: 1..5 question pills */}
          <div className="flex items-center justify-center gap-1.5" role="navigation" aria-label={t('similar.itemNavAria')}>
            {items.map((it, idx) => {
              const isCurrent = idx === currentIndex;
              const picked = answersByPartId[it.partId] ?? null;
              const revealed = finished || checkedVariantIds.includes(it.variantId);
              const isRight = revealed && picked === it.correctAnswerKey;
              const isWrong = revealed && picked !== it.correctAnswerKey;

              return (
                <button
                  key={it.variantId}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  aria-current={isCurrent ? 'step' : undefined}
                  aria-label={t('similar.itemPillAria', { num: idx + 1 })}
                  className={`w-8 h-8 inline-flex items-center justify-center rounded-[8px] border text-xs font-sans-display font-semibold tabular-nums cursor-pointer transition-tactile ${
                    isCurrent
                      ? 'border-ink bg-ink text-white'
                      : isRight
                        ? 'border-line-strong bg-mastered-bg text-mastered-text'
                        : isWrong
                          ? 'border-repair-text/40 bg-repair-bg text-repair-text'
                          : picked
                            ? 'border-line-strong bg-white text-ink'
                            : 'border-line-strong bg-white text-ink-soft hover:text-ink'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          {/* Right: Progress + Language + Finish / 5 more */}
          <div className="flex items-center justify-start md:justify-end gap-2 flex-nowrap">
            <span className="text-xs font-medium text-ink-soft tabular-nums whitespace-nowrap">
              {finished
                ? `${scoreSummary.correct} / ${scoreSummary.total}`
                : t('session.qOfTotal', { current: currentIndex + 1, total: items.length })}
            </span>

            <LanguageToggle compact />

            {!finished ? (
              <button
                type="button"
                onClick={handleFinishPractice}
                className="px-3.5 py-1.5 rounded-[8px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold cursor-pointer whitespace-nowrap transition-tactile"
              >
                {t('similar.finishPractice')}
              </button>
            ) : (
              <button
                type="button"
                disabled={generatingMore}
                onClick={() => void handleRequestMore()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] border border-line-strong bg-white hover:bg-stone text-ink text-xs font-sans-display font-semibold cursor-pointer whitespace-nowrap disabled:opacity-55 transition-tactile"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${generatingMore ? 'animate-spin' : ''}`} />
                <span>{generatingMore ? t('similar.generating') : t('similar.fiveMore')}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Compact finished score strip */}
      {finished && (
        <div className="shrink-0 border-b border-line bg-white px-4 sm:px-6 py-2">
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 font-sans-display font-semibold text-ink">
                <Sparkles className="w-3.5 h-3.5 text-mastered-text" />
                <span>
                  {t('similar.finishedScore', {
                    correct: scoreSummary.correct,
                    total: scoreSummary.total,
                    pct: scoreSummary.accuracyPct,
                  })}
                </span>
              </span>
              <span className="text-ink-soft">{t('similar.finishedHint')}</span>
            </div>

            {typeof drill.remainingToday === 'number' && (
              <span className="text-[11px] text-ink-muted tabular-nums">
                {t('similar.remainingToday', { count: drill.remainingToday })}
              </span>
            )}
          </div>
        </div>
      )}

      {generateMoreError && (
        <div role="alert" className="shrink-0 border-b border-repair-text/20 bg-repair-bg px-4 sm:px-6 py-2 text-xs text-repair-text font-medium">
          <div className="max-w-[1440px] mx-auto">{generateMoreError}</div>
        </div>
      )}

      {/* Open-book split QuestionWorkspace + pinned bottom action bar */}
      <QuestionWorkspace
        mode={isActiveRevealed ? 'review' : 'exam'}
        frozen={isActiveRevealed}
        question={activeQuestionView}
        answersByPartId={answersByPartId}
        eliminatedByPartId={eliminatedByPartId}
        onSelectAnswer={handleSelectAnswer}
        onToggleEliminate={handleToggleEliminate}
        reviewResults={activeReviewResults}
        footerNav={footerNav}
      />
    </div>
  );
}
