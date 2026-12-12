import { memo } from 'react';
import type { StudentQuestionView } from '../../../shared/contracts';
import { Flag } from 'lucide-react';
import { useI18n } from '../../i18n';

interface QuestionNavigatorProps {
  questions: StudentQuestionView[];
  currentIndex: number;
  answersByPartId: Record<string, string | null>;
  flaggedQuestionIds: string[];
  writingResponse: string;
  answeredSlots: number;
  totalSlots: number;
  onGoIndex: (index: number) => void;
}

/** Collapsible grid of question numbers with answered/flagged state. */
export const QuestionNavigator = memo(function QuestionNavigator({
  questions,
  currentIndex,
  answersByPartId,
  flaggedQuestionIds,
  writingResponse,
  answeredSlots,
  totalSlots,
  onGoIndex,
}: QuestionNavigatorProps) {
  const { t } = useI18n();
  const flagged = new Set(flaggedQuestionIds);
  return (
    <div className="border-t border-line bg-canvas px-4 sm:px-5 py-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] text-ink-soft">
          <span className="font-medium tabular-nums">
            {t('session.slotsAnsweredSummary', { answered: answeredSlots, total: totalSlots, questions: questions.length })}
          </span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-[4px] bg-ink" /> {t('session.legendCurrent')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-[4px] bg-seen" /> {t('session.legendAnswered')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-[4px] border-[1.5px] border-ink bg-white" /> {t('session.legendFlagged')}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap max-w-[1320px] -mx-1">
          {questions.map((q, idx) => {
            const isCurrent = idx === currentIndex;
            const isFlagged = flagged.has(q.questionId);
            const answered =
              q.formatType === 'WRIT_TYPED_TASK'
                ? writingResponse.trim().length > 0
                : q.parts.every((p) => Boolean(answersByPartId[p.partId]));
            return (
              <button
                key={q.questionId}
                type="button"
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`${t('session.qOfTotal', { current: idx + 1, total: questions.length })}${
                  answered ? `, ${t('session.legendAnswered')}` : ''
                }${isFlagged ? `, ${t('session.flagged')}` : ''}`}
                onClick={() => onGoIndex(idx)}
                className="group shrink-0 size-11 inline-flex items-center justify-center cursor-pointer"
              >
                <span
                  className={`relative inline-flex h-[34px] w-[34px] items-center justify-center rounded-[8px] font-sans-display text-[13px] font-semibold tabular-nums transition-tactile ${
                    isCurrent
                      ? 'bg-ink text-white'
                      : isFlagged
                        ? 'border-[1.5px] border-ink bg-white text-ink group-hover:bg-canvas'
                        : answered
                          ? 'border border-seen bg-seen/35 text-ink group-hover:bg-seen/50'
                          : 'border border-line-strong bg-white text-ink-soft group-hover:bg-canvas group-hover:text-ink'
                  }`}
                >
                  {idx + 1}
                  {isCurrent && isFlagged && (
                    <Flag aria-hidden="true" className="absolute right-0.5 top-0.5 h-2.5 w-2.5" fill="currentColor" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
