import { memo, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Trash2 } from 'lucide-react';
import {
  qcStatusToPoolStatus,
  type BankPoolStatus,
  type QuestionCompletionStatus,
  type QuestionProgressMeta,
} from '../../../../shared/bankStatus';
import type { QuestionItem, StimulusGroup } from '../../../../shared/contracts';
import { useI18n } from '../../../i18n';
import { SECTION_TONE } from '../../../sectionTheme';

/** Pale-fill badge for a learner status (inspector header). */
export function completionBadgeClasses(status: QuestionCompletionStatus): string {
  if (status === 'done') return 'bg-mastered-bg text-mastered-text';
  if (status === 'needs_repair') return 'bg-repair-bg text-repair-text';
  if (status === 'in_review') return 'bg-track text-ink';
  return 'bg-shell text-ink-soft';
}

/** Text colour for the single learner-status label in a list row. */
export function completionTextClass(status: QuestionCompletionStatus): string {
  if (status === 'done') return 'text-mastered-text';
  if (status === 'needs_repair') return 'text-repair-text';
  if (status === 'in_review') return 'text-ink-soft';
  return 'text-ink-muted';
}

interface BankQuestionListProps {
  questions: QuestionItem[];
  stimuliById: Record<string, StimulusGroup>;
  progressByQid: Record<string, QuestionProgressMeta>;
  openFlagsByQid: Record<string, number>;
  selectedQid: string;
  onSelect: (qid: string) => void;
  checkedQids: string[];
  onToggleCheck: (qid: string) => void;
  onToggleAllOnPage: () => void;
  loading: boolean;
  totalMatching: number;
  page: number;
  totalPages: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  onResetFilters: () => void;
  bulkBusy: boolean;
  onBulkStatus: (status: BankPoolStatus) => void;
  onBulkDelete: () => void;
  onClearSelection: () => void;
  onSimulateSelected: () => void;
}

const Row = memo(function Row({
  q,
  title,
  selected,
  checked,
  progress,
  flags,
  onSelect,
  onToggleCheck,
}: {
  q: QuestionItem;
  title: string;
  selected: boolean;
  checked: boolean;
  progress?: QuestionProgressMeta;
  flags: number;
  onSelect: (qid: string) => void;
  onToggleCheck: (qid: string) => void;
}) {
  const { t, sectionLabel, formatLabel, poolStatusLabel, completionStatusLabel } = useI18n();
  const pool = qcStatusToPoolStatus(q.qcStatus);
  const completion = progress?.completionStatus ?? 'unseen';
  // One label per row: paused/archived items say so; live items show the learner's status.
  const statusLabel = pool === 'live' ? completionStatusLabel(completion) : poolStatusLabel(pool);
  const statusClass = pool === 'live' ? completionTextClass(completion) : 'text-ink-muted';
  const flagNote = flags > 0 ? (flags === 1 ? t('bank.flagOne') : t('bank.flagMany', { count: flags })) : '';
  return (
    <li
      className={`flex items-start gap-1 pl-1.5 pr-4 py-3 min-h-[76px] transition-colors [contain-intrinsic-size:auto_76px] [content-visibility:auto] ${
        selected ? 'bg-canvas shadow-[inset_2px_0_0_var(--text-primary)]' : 'hover:bg-canvas/70'
      }`}
    >
      <label className="flex h-11 w-11 shrink-0 -mt-2.5 -ml-1 cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          aria-label={t('bank.selectQuestionAria', { id: q.questionId })}
          checked={checked}
          onChange={() => onToggleCheck(q.questionId)}
          className="h-4 w-4 cursor-pointer accent-ink"
        />
      </label>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        aria-label={`${title}. ${sectionLabel(q.section)}, ${formatLabel(q.formatType)}. ${statusLabel}${flagNote ? `. ${flagNote}` : ''}`}
        onClick={() => onSelect(q.questionId)}
        data-press="off"
        className="min-w-0 flex-1 cursor-pointer rounded-[6px] text-left"
      >
        <span className="flex min-w-0 items-start gap-3">
          <span className={`min-w-0 flex-1 line-clamp-2 break-words text-[15px] leading-[22px] ${pool === 'live' ? 'text-ink' : 'text-ink-muted'}`}>
            {title}
          </span>
          <span className={`shrink-0 whitespace-nowrap pt-px text-[13px] font-medium leading-5 ${statusClass}`}>{statusLabel}</span>
        </span>
        <span className="mt-1 flex min-w-0 items-center gap-2 text-[13px] leading-[18px] text-ink-muted">
          <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${SECTION_TONE[q.section].fill}`} />
          <span className="shrink-0">{sectionLabel(q.section)}</span>
          <span aria-hidden className="h-3 w-px shrink-0 bg-line-strong" />
          <span className="truncate">{formatLabel(q.formatType)}</span>
        </span>
      </button>
    </li>
  );
});

export const BankQuestionList = memo(function BankQuestionList({
  questions,
  stimuliById,
  progressByQid,
  openFlagsByQid,
  selectedQid,
  onSelect,
  checkedQids,
  onToggleCheck,
  onToggleAllOnPage,
  loading,
  totalMatching,
  page,
  totalPages,
  pageSize,
  onPageChange,
  onPageSizeChange,
  onResetFilters,
  bulkBusy,
  onBulkStatus,
  onBulkDelete,
  onClearSelection,
  onSimulateSelected,
}: BankQuestionListProps) {
  const { t } = useI18n();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const checked = new Set(checkedQids);
  const allOnPageChecked = questions.length > 0 && questions.every((q) => checked.has(q.questionId));

  return (
    <section className="min-w-0 overflow-hidden rounded-[20px] border border-line bg-white" aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pl-1.5 pr-3 py-1.5 text-[13px]">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 whitespace-nowrap font-medium text-ink-soft">
          <span className="flex h-11 w-9 items-center justify-center">
            <input type="checkbox" checked={allOnPageChecked} onChange={onToggleAllOnPage} className="h-4 w-4 accent-ink" />
          </span>
          <span className="tabular-nums">
            {totalMatching === 1 ? t('bank.questionOne') : t('bank.questionMany', { count: totalMatching })}
          </span>
        </label>
        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label={t('bank.perPageAria')}
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            data-select="compact"
            className="h-11 cursor-pointer rounded-[10px] border border-line-strong bg-white pl-3 text-[13px] text-ink-soft"
          >
            {[25, 50, 100].map((n) => (
              <option key={n} value={n}>{t('bank.perPage', { count: n })}</option>
            ))}
          </select>
          <button
            type="button"
            aria-label={t('session.previous')}
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-[10px] border border-line-strong bg-white text-ink-soft hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-10 px-1 text-center tabular-nums text-ink-soft">
            {page}/{totalPages}
          </span>
          <button
            type="button"
            aria-label={t('session.next')}
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-[10px] border border-line-strong bg-white text-ink-soft hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {checkedQids.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas px-4 py-2 text-[13px]">
          <div className="flex items-center gap-2.5">
            <span className="whitespace-nowrap font-sans-display font-semibold tabular-nums text-ink">
              {t('bank.selectedCount', { count: checkedQids.length })}
            </span>
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
                onClearSelection();
              }}
              className="min-h-11 cursor-pointer whitespace-nowrap font-medium text-ink-soft underline underline-offset-4 hover:text-ink"
            >
              {t('bank.clearSelection')}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['live', 'paused', 'archived'] as BankPoolStatus[]).map((st) => (
              <button
                key={st}
                type="button"
                disabled={bulkBusy}
                onClick={() => onBulkStatus(st)}
                className="h-11 cursor-pointer whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-3 font-sans-display font-semibold text-ink transition-tactile hover:bg-shell disabled:opacity-50"
              >
                {st === 'live' ? t('bank.moveToPool') : st === 'paused' ? t('bank.pause') : t('bank.archive')}
              </button>
            ))}
            {confirmDelete ? (
              <span className="inline-flex h-11 items-center gap-1 rounded-[10px] border border-repair-text/30 bg-repair-bg px-1">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => {
                    setConfirmDelete(false);
                    onBulkDelete();
                  }}
                  className="h-9 cursor-pointer rounded-[8px] bg-repair-text px-3 font-sans-display font-semibold text-white hover:bg-[#8F2A25] disabled:opacity-50"
                >
                  {t('bank.confirmDelete', { count: checkedQids.length })}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="h-9 cursor-pointer px-2 font-medium text-ink-soft hover:text-ink">
                  {t('home.modalCancel')}
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-3 font-sans-display font-semibold text-repair-text transition-tactile hover:bg-repair-bg disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                <span>{t('bank.delete')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onSimulateSelected}
              className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-3 font-sans-display font-semibold text-ink transition-tactile hover:bg-shell"
            >
              <Play className="h-3.5 w-3.5 shrink-0" />
              <span>{t('bank.practiceSelected', { count: checkedQids.length })}</span>
            </button>
          </div>
        </div>
      )}

      {loading && questions.length === 0 ? (
        <ul aria-hidden="true" className="divide-y divide-line">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="min-h-[76px] space-y-2.5 py-3.5 pl-12 pr-4">
              <div className="h-3.5 w-4/5 animate-pulse rounded bg-shell" />
              <div className="h-3 w-2/5 animate-pulse rounded bg-shell" />
            </li>
          ))}
        </ul>
      ) : questions.length === 0 ? (
        <div className="space-y-2 p-8 text-center">
          <p className="text-[15px] font-medium text-ink">{t('bank.empty')}</p>
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-11 cursor-pointer font-sans-display text-[14px] font-semibold text-ink underline underline-offset-4"
          >
            {t('bank.resetFilters')}
          </button>
        </div>
      ) : (
        <ul className={`divide-y divide-line transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {questions.map((q) => (
            <Row
              key={q.questionId}
              q={q}
              title={
                q.stemPrefix || q.parts[0]?.promptText || (q.stimulusId ? stimuliById[q.stimulusId]?.title : '') || t('bank.untitled')
              }
              selected={q.questionId === selectedQid}
              checked={checked.has(q.questionId)}
              progress={progressByQid[q.questionId]}
              flags={openFlagsByQid[q.questionId] || 0}
              onSelect={onSelect}
              onToggleCheck={onToggleCheck}
            />
          ))}
        </ul>
      )}
    </section>
  );
});
