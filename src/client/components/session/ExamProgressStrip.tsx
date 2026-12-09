import { memo } from 'react';
import type { StudentQuestionView } from '../../../shared/contracts';

interface ExamProgressStripProps {
  questions: StudentQuestionView[];
  /** Section-local index of the current question. */
  currentIndex: number;
  answersByPartId: Record<string, string | null>;
  flaggedQuestionIds: string[];
  writingResponse: string;
}

/**
 * Read-only overview under the exam header: one 6px mark per question in the active section.
 * Unanswered marks sit on the track, answered ones turn grey, the current one is ink and flagged
 * ones get an ink outline. The navigator drawer carries the labelled, clickable version.
 */
export const ExamProgressStrip = memo(function ExamProgressStrip({
  questions,
  currentIndex,
  answersByPartId,
  flaggedQuestionIds,
  writingResponse,
}: ExamProgressStripProps) {
  if (questions.length < 2) return null;
  const flagged = new Set(flaggedQuestionIds);
  return (
    <div aria-hidden="true" data-testid="exam-progress-strip" className="flex gap-[3px] px-4 sm:px-5 pb-2.5">
      {questions.map((q, idx) => {
        const answered =
          q.formatType === 'WRIT_TYPED_TASK'
            ? writingResponse.trim().length > 0
            : q.parts.length > 0 && q.parts.every((p) => Boolean(answersByPartId[p.partId]));
        const isCurrent = idx === currentIndex;
        const isFlagged = flagged.has(q.questionId);
        const tone = isCurrent
          ? 'bg-ink'
          : isFlagged
            ? 'bg-white shadow-[inset_0_0_0_1.5px_var(--text-primary)]'
            : answered
              ? 'bg-seen'
              : 'bg-track';
        return <span key={q.questionId} className={`h-1.5 min-w-1 max-w-10 flex-1 rounded-full ${tone}`} />;
      })}
    </div>
  );
});
