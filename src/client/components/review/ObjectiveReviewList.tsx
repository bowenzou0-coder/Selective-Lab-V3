import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Layers, Minus, X, XCircle } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { MarkingResult, StudentQuestionView } from '../../../shared/contracts';
import { buildSelectiveFlashcardDraft, type FlashcardDraft } from '../flashcards/flashcardUtils';
import { Toast } from '../ui/Toast';

const CardEditorSheet = lazy(() =>
  import('../flashcards/CardEditorSheet').then((m) => ({ default: m.CardEditorSheet }))
);

export type ReviewFilter = 'all' | 'incorrect' | 'unanswered';
export type ItemStatus = { isCorrect: boolean; hasIncorrect: boolean; hasUnanswered: boolean };

export function matchesReviewFilter(status: ItemStatus | undefined, filter: ReviewFilter): boolean {
  if (!status) return true;
  if (filter === 'incorrect') return status.hasIncorrect;
  if (filter === 'unanswered') return status.hasUnanswered;
  return true;
}

/**
 * Up to ~90 item pills; memoized so typing in the flag form or toggling essay markers
 * does not re-render the whole strip.
 */
export const ReviewItemPills = memo(function ReviewItemPills({
  items,
  questionNumberById,
  itemStatusMap,
  activeQuestionId,
  onSelect,
}: {
  items: StudentQuestionView[];
  questionNumberById: Map<string, number>;
  itemStatusMap: Map<string, ItemStatus>;
  activeQuestionId: string | undefined;
  onSelect: (questionId: string) => void;
}) {
  const { t, isZh } = useI18n();
  const stripRef = useRef<HTMLDivElement>(null);

  // Keep the current pill in view when the selection moves (keyboard, Next, filters).
  useEffect(() => {
    const active = stripRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeQuestionId, items]);

  return (
    <div ref={stripRef} className="flex flex-nowrap items-center overflow-x-auto overscroll-x-contain [scrollbar-width:thin] -mx-1 px-1">
      {items.map((q) => {
        const globalNum = questionNumberById.get(q.questionId) ?? 1;
        const st = itemStatusMap.get(q.questionId);
        const isSelected = activeQuestionId === q.questionId;
        const outcome = st?.hasUnanswered ? 'unanswered' : st?.hasIncorrect ? 'incorrect' : 'correct';
        const outcomeLabel =
          outcome === 'unanswered' ? t('ws.unanswered') : outcome === 'incorrect' ? (isZh ? '错题' : 'Incorrect') : t('ws.correct');
        const Mark = outcome === 'correct' ? Check : outcome === 'incorrect' ? X : Minus;
        return (
          <button
            key={q.questionId}
            type="button"
            onClick={() => onSelect(q.questionId)}
            aria-current={isSelected ? 'true' : undefined}
            aria-label={`${globalNum}, ${outcomeLabel}`}
            className="group shrink-0 size-11 inline-flex items-center justify-center cursor-pointer"
          >
            <span
              className={`relative inline-flex h-[30px] w-[30px] items-center justify-center rounded-[8px] font-sans-display text-[13px] font-semibold tabular-nums transition-tactile ${
                outcome === 'unanswered'
                  ? 'bg-track text-ink-soft'
                  : outcome === 'incorrect'
                    ? 'bg-repair-bg text-repair-text'
                    : 'bg-mastered-bg text-mastered-text'
              } ${isSelected ? 'shadow-[0_0_0_2px_var(--text-primary)]' : 'group-hover:shadow-[0_0_0_1px_var(--border-strong)]'}`}
            >
              {globalNum}
              <span
                aria-hidden="true"
                className={`absolute -right-1 -top-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full ring-[1.5px] ring-white ${
                  outcome === 'unanswered' ? 'bg-ink-muted' : outcome === 'incorrect' ? 'bg-repair-text' : 'bg-mastered-text'
                } text-white`}
              >
                <Mark className="h-2.5 w-2.5" strokeWidth={3} />
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
});

/** All / Incorrect / Unanswered segmented filter in the review top rail. */
export function ReviewFilterTabs({
  filter,
  counts,
  onChange,
}: {
  filter: ReviewFilter;
  counts: { all: number; incorrect: number; unanswered: number };
  onChange: (next: ReviewFilter) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="group" className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto p-0.5 bg-shell rounded-[10px] border border-line">
      {(
        [
          ['all', t('rev.filterAll', { count: counts.all })],
          ['incorrect', t('rev.filterIncorrect', { count: counts.incorrect })],
          ['unanswered', t('rev.filterUnanswered', { count: counts.unanswered })],
        ] as [ReviewFilter, string][]
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          aria-pressed={filter === id}
          className={`min-h-11 px-3 rounded-[8px] text-[13px] font-sans-display font-semibold tabular-nums cursor-pointer whitespace-nowrap transition-tactile ${
            filter === id
              ? 'bg-white text-ink shadow-[0_0_0_1px_var(--border-hairline),0_1px_2px_rgba(31,30,29,0.06)]'
              : 'text-ink-soft hover:text-ink'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Correct / Unanswered / Incorrect chip for the active objective item. */
export function ObjectiveStatusChip({ status }: { status: ItemStatus }) {
  const { t, isZh } = useI18n();
  return (
    <span
      className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[13px] font-semibold ${
        status.isCorrect
          ? 'bg-mastered-bg text-mastered-text'
          : status.hasUnanswered
            ? 'bg-track text-ink'
            : 'bg-repair-bg text-repair-text'
      }`}
    >
      {status.isCorrect ? (
        <>
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{t('ws.correct')}</span>
        </>
      ) : status.hasUnanswered ? (
        <>
          <XCircle className="w-3.5 h-3.5" />
          <span>{t('ws.unanswered')}</span>
        </>
      ) : (
        <>
          <XCircle className="w-3.5 h-3.5" />
          <span>{isZh ? '错题' : 'Incorrect'}</span>
        </>
      )}
    </span>
  );
}

/** Previous / next item buttons under the review workspace. */
export function ReviewPrevNext({
  items,
  activeIndex,
  onSelect,
  className,
}: {
  items: StudentQuestionView[];
  activeIndex: number;
  onSelect: (questionId: string) => void;
  className: string;
}) {
  const { t } = useI18n();
  return (
    <div className={className}>
      <button
        type="button"
        disabled={activeIndex <= 0}
        onClick={() => onSelect(items[activeIndex - 1].questionId)}
        className="h-11 px-4 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-medium text-ink inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap transition-tactile"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{t('rev.previousItem')}</span>
      </button>
      <button
        type="button"
        disabled={activeIndex >= items.length - 1}
        onClick={() => onSelect(items[activeIndex + 1].questionId)}
        className="h-11 px-5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[14px] font-sans-display font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap transition-tactile"
      >
        <span>{t('rev.nextItem')}</span>
        <ArrowRight className="w-4 h-4" />
      </button>
    </div>
  );
}

/**
 * Quiet "Save to flashcards" action beside Flag on a reviewed objective question (Joy + admins).
 * Opens the card editor prefilled with the prompt, the correct option and the worked explanation.
 */
export function SaveToFlashcardsButton({
  question,
  results,
}: {
  question: StudentQuestionView;
  results: MarkingResult[];
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // Snapshot the prefill when opened so re-renders of the review never reset the open form.
  const [draft, setDraft] = useState<FlashcardDraft | null>(null);
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [toast, setToast] = useState('');
  const saved = savedIds.has(question.questionId);

  return (
    <>
      {saved ? (
        <span className="inline-flex h-11 items-center gap-1.5 px-2 text-[13px] font-medium text-mastered-text">
          <Check className="h-4 w-4" aria-hidden="true" />
          {t('flash.savedToFlashcards')}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft(buildSelectiveFlashcardDraft(question, results));
            setOpen(true);
          }}
          className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 text-[13px] font-medium text-ink-soft transition-tactile hover:text-ink"
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          {t('flash.saveToFlashcards')}
        </button>
      )}
      {draft && (
        <Suspense fallback={null}>
          <CardEditorSheet
            open={open}
            onClose={() => setOpen(false)}
            draft={draft}
            onSaved={() => {
              const savedId = draft.sourceQuestionId;
              if (savedId) setSavedIds((prev) => new Set(prev).add(savedId));
              setToast(t('flash.savedToFlashcards'));
            }}
          />
        </Suspense>
      )}
      <Toast message={toast} onDismiss={() => setToast('')} />
    </>
  );
}
