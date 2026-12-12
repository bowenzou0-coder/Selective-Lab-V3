import { memo, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import type { StudentQuestionView } from '../../../shared/contracts';
import { useI18n } from '../../i18n';

/** Fit whole rows of touch targets. Very long papers use ranges instead of a scrolling header. */
export function ProgressStrip({ children, testId }: {
  children: ReactElement<{ number: number; current: boolean }>[];
  testId: string;
}) {
  const { t } = useI18n();
  const strip = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const row = strip.current!;
    const measure = () => setColumns(Math.max(1, Math.floor(row.clientWidth / 44)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const rows = columns >= 24 ? 4 : columns >= 15 ? 3 : 2;
  const size = columns * rows;
  const active = children.findIndex(child => child.props.current);
  const [choice, setChoice] = useState<{ active: number; start: number; size: number }>();
  // Once a question is selected, follow it even if the learner later returns to the old question.
  if (choice && (choice.active !== active || choice.size !== size || choice.start >= children.length)) {
    setChoice(undefined);
  }
  const start = choice?.start ?? Math.floor(Math.max(0, active) / size) * size;
  const page = children.slice(start, start + size);
  const perRow = Math.ceil(page.length / Math.ceil(page.length / columns)) || 1;
  return (
    <div className="px-4 sm:px-5 pb-1">
      <div ref={strip} data-testid={testId}>
        {children.length > size && (
          <label className="flex items-center justify-between gap-2 text-sm font-medium">
            {t('session.questionRange')}
            <select value={start} className="h-11 rounded-lg border border-edge bg-white px-3 tabular-nums cursor-pointer"
              onChange={e => setChoice({ active, start: Number(e.target.value), size })}>
              {Array.from({ length: Math.ceil(children.length / size) }, (_, index) => {
                const from = index * size;
                const to = Math.min(from + size, children.length) - 1;
                return <option key={from} value={from}>{children[from].props.number}–{children[to].props.number}</option>;
              })}
            </select>
          </label>
        )}
        <div className="grid" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))` }}>
          {page}
        </div>
      </div>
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
      className={`flex h-11 flex-col justify-center gap-1 cursor-pointer items-center rounded-lg px-1 text-[13px] leading-4 tabular-nums focus-visible:outline-offset-[-3px] ${current ? 'bg-shell font-bold' : 'hover:bg-canvas font-medium'}`}
    >
      <span>{number}</span>
      <span className={`h-1.5 w-full rounded-full ${current ? 'bg-ink' : tone}`} />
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
    <ProgressStrip testId="exam-progress-strip">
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
