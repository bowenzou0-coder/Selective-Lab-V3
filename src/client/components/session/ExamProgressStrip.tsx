import { memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { StudentQuestionView } from '../../../shared/contracts';
import { useI18n } from '../../i18n';

/** Keep the current mark in view on narrow screens without scrolling the question pane. */
export function ProgressStrip({ current, children, testId }: {
  current: string | undefined;
  children: ReactNode;
  testId: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = strip.current;
    const active = row?.querySelector<HTMLElement>('[aria-current]');
    if (!row || !active) return;
    if (active.offsetLeft < row.scrollLeft || active.offsetLeft + active.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
    }
  }, [current]);
  return (
    <div ref={strip} data-testid={testId} className="relative -mt-2 flex overflow-x-auto px-4 sm:px-5 [scrollbar-width:none]">
      {children}
    </div>
  );
}

export function QuestionMarkButton({ number, status, current, tone, onSelect }: {
  number: number;
  status: string;
  current: boolean;
  tone: string;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const label = t('rev.goToQuestion', { num: number });
  return (
    <button
      type="button"
      title={label}
      aria-label={`${label}, ${status}`}
      aria-current={current ? 'step' : undefined}
      onClick={onSelect}
      className="group flex size-11 shrink-0 cursor-pointer items-center rounded-lg px-0.5 focus-visible:outline-offset-[-3px]"
    >
      <span className={`h-1.5 w-full rounded-full transition-transform group-hover:scale-y-150 group-focus-visible:scale-y-150 ${current ? 'bg-ink' : tone}`} />
    </button>
  );
}

export const ExamProgressStrip = memo(function ExamProgressStrip({
  questions, currentIndex, answersByPartId, flaggedQuestionIds, writingResponse, sectionStart, onGoIndex,
}: {
  questions: StudentQuestionView[];
  currentIndex: number;
  answersByPartId: Record<string, string | null>;
  flaggedQuestionIds: string[];
  writingResponse: string;
  sectionStart: number;
  onGoIndex: (index: number) => void;
}) {
  const { t } = useI18n();
  if (questions.length < 2) return null;
  const flagged = new Set(flaggedQuestionIds);
  return (
    <ProgressStrip current={questions[currentIndex]?.questionId} testId="exam-progress-strip">
      {questions.map((q, idx) => {
        const answered = q.formatType === 'WRIT_TYPED_TASK'
          ? writingResponse.trim().length > 0
          : q.parts.length > 0 && q.parts.every((p) => Boolean(answersByPartId[p.partId]));
        const isFlagged = flagged.has(q.questionId);
        const status = answered ? t('session.legendAnswered') : t('ws.unanswered');
        return (
          <QuestionMarkButton
            key={q.questionId}
            number={idx + 1}
            status={isFlagged ? `${status}, ${t('session.legendFlagged')}` : status}
            current={idx === currentIndex}
            tone={isFlagged ? 'bg-white shadow-[inset_0_0_0_1.5px_var(--text-primary)]' : answered ? 'bg-seen' : 'bg-line-strong'}
            onSelect={() => onGoIndex(sectionStart + idx)}
          />
        );
      })}
    </ProgressStrip>
  );
});
