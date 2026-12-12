import { useMemo, useState } from 'react';
import { AlertTriangle, Library, Search, Star, Trash2, UserRound, X } from 'lucide-react';
import type { AdminLearnerSummary, AdminLearnersResponse } from '../../api';
import { useI18n } from '../../i18n';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import {
  LEARNERS_PAGE_SIZE,
  filterAndSortLearners,
  getLearnerDisplayName,
  type LearnerRoleFilter,
  type LearnerSortKey,
} from './learnerScopeUtils';

/**
 * Sticky first column for the horizontally scrolling learners table: solid surface inherited
 * from the row (normal / hover / selected all opaque), a hairline edge and a soft shadow cue.
 */
const STICKY_COL =
  'sticky left-0 z-[1] min-w-[9.5rem] max-w-[52vw] sm:max-w-none shadow-[inset_-1px_0_0_#E8E6E1,8px_0_10px_-8px_rgba(31,30,29,0.14)]';

interface LearnersPanelProps {
  learnersData: AdminLearnersResponse;
  selectedLearnerId: string;
  currentUserId?: string | null;
  pinningPrimary: boolean;
  onSelectLearner: (uid: string) => void;
  onSetPrimary: (uid: string | null) => void;
  onDeleteLearner?: (learner: AdminLearnerSummary) => Promise<void>;
}

export function LearnersPanel({
  learnersData,
  selectedLearnerId,
  currentUserId,
  pinningPrimary,
  onSelectLearner,
  onSetPrimary,
  onDeleteLearner,
}: LearnersPanelProps) {
  const { t, formatDate } = useI18n();
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<LearnerRoleFilter>('all');
  const [sortBy, setSortBy] = useState<LearnerSortKey>('default');
  const [page, setPage] = useState(1);
  const [pendingDelete, setPendingDelete] = useState<AdminLearnerSummary | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleting, setDeleting] = useState(false);

  const learners = learnersData.learners;
  const studentCount = useMemo(
    () => learners.filter((l) => l.role !== 'admin').length,
    [learners]
  );
  const adminCount = learners.length - studentCount;

  const filteredLearners = useMemo(
    () => filterAndSortLearners(learners, { query, role: roleFilter, sort: sortBy }),
    [learners, query, roleFilter, sortBy]
  );

  const totalPages = Math.max(1, Math.ceil(filteredLearners.length / LEARNERS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * LEARNERS_PAGE_SIZE;
  const visibleLearners = filteredLearners.slice(pageStart, pageStart + LEARNERS_PAGE_SIZE);
  const hasActiveFilters = query.trim().length > 0 || roleFilter !== 'all' || sortBy !== 'default';

  const viewingLearner =
    selectedLearnerId && selectedLearnerId !== 'none'
      ? learners.find((l) => l.uid === selectedLearnerId) ?? null
      : null;
  const primaryLearner = learnersData.primaryMonitoredStudentId
    ? learners.find((l) => l.uid === learnersData.primaryMonitoredStudentId) ?? null
    : null;
  const isCatalogMode = selectedLearnerId === 'none';

  const handleQueryChange = (next: string) => {
    setQuery(next);
    setPage(1);
  };
  const handleRoleChange = (next: LearnerRoleFilter) => {
    setRoleFilter(next);
    setPage(1);
  };
  const handleSortChange = (next: LearnerSortKey) => {
    setSortBy(next);
    setPage(1);
  };
  const handleClearFilters = () => {
    setQuery('');
    setRoleFilter('all');
    setSortBy('default');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-[20px] bg-white border border-line p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="font-sans-display font-semibold text-[18px] text-ink">
              {t('learners.panelTitle')}
            </h2>
            <p className="text-sm text-ink-soft leading-relaxed">
              {t('learners.panelDesc')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
            <span className="px-3 py-1.5 rounded-[10px] bg-canvas border border-line text-ink-soft">
              {t('learners.currentlyViewingLabel')}:{' '}
              <strong className="text-ink">
                {viewingLearner ? getLearnerDisplayName(viewingLearner) : t('admin.noLearnerCatalogPill')}
              </strong>
            </span>
            <span className="px-3 py-1.5 rounded-[10px] bg-select/70 border border-line text-ink">
              {t('learners.primaryLearnerLabel')}:{' '}
              <strong>
                {primaryLearner ? getLearnerDisplayName(primaryLearner) : t('learners.nonePinnedLabel')}
              </strong>
            </span>
          </div>
        </div>

        {studentCount === 0 && (
          <div className="px-4 py-3 rounded-[12px] bg-canvas border border-line text-sm text-ink-soft leading-relaxed">
            {t('learners.noStudentsYetHint')}
          </div>
        )}

        {learners.length >= 2 && (
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder={t('learners.searchPlaceholder')}
                aria-label={t('learners.searchPlaceholder')}
                className="min-h-11 w-full rounded-[10px] border border-line-strong bg-canvas py-2 pl-9 pr-11 text-xs text-ink placeholder:text-ink-muted focus:border-ink focus:bg-white focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => handleQueryChange('')}
                  aria-label={t('learners.clearFiltersBtn')}
                  className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-[10px] text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                ariaLabel={t('learners.colRole')}
                className="bg-canvas border-line-strong"
                segmentClassName="px-2.5 min-h-11"
                value={roleFilter}
                onChange={handleRoleChange}
                options={[
                  { value: 'all', label: t('learners.filterAll', { count: learners.length }) },
                  { value: 'student', label: t('learners.filterStudents', { count: studentCount }) },
                  { value: 'admin', label: t('learners.filterAdmins', { count: adminCount }) },
                ]}
              />

              <select
                value={sortBy}
                onChange={(e) => handleSortChange(e.target.value as LearnerSortKey)}
                aria-label={t('learners.sortAria')}
                className="min-h-11 rounded-[10px] border border-line-strong bg-white px-3 py-1.5 text-xs font-sans-display font-medium text-ink focus:border-ink focus:outline-none cursor-pointer"
              >
                <option value="default">{t('learners.sortDefault')}</option>
                <option value="unseen_asc">{t('learners.sortUnseenAsc')}</option>
                <option value="sessions_desc">{t('learners.sortSessionsDesc')}</option>
                <option value="recent_desc">{t('learners.sortRecentDesc')}</option>
                <option value="name_asc">{t('learners.sortNameAsc')}</option>
              </select>
            </div>
          </div>
        )}

        <div className="scroll-x rounded-[14px] border border-line bg-white">
          <table className="w-full border-separate border-spacing-0 text-left text-xs tabular-nums">
            <thead>
              <tr className="bg-canvas text-ink-muted [&>th]:border-b [&>th]:border-shell">
                <th className={`${STICKY_COL} bg-canvas px-3.5 py-2.5 font-sans-display font-semibold`}>{t('learners.colAccount')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold">{t('learners.colUnseen')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold">{t('learners.colDone')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold whitespace-nowrap">{t('learners.colInReview')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold whitespace-nowrap">{t('learners.colRepair')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold">{t('learners.colRunway')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold">{t('learners.colSessions')}</th>
                <th className="px-2.5 py-2.5 text-right font-sans-display font-semibold">{t('learners.colAttempts')}</th>
                <th className="px-2.5 py-2.5 font-sans-display font-semibold whitespace-nowrap">{t('learners.colLastActive')}</th>
                <th className="px-3.5 py-2.5 text-right font-sans-display font-semibold">{t('learners.colAction')}</th>
              </tr>
            </thead>
            <tbody>
              {visibleLearners.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center">
                    <div className="space-y-3">
                      <p className="text-[13px] text-ink-muted">{t('learners.noFilterMatches')}</p>
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={handleClearFilters}
                          className="inline-flex min-h-11 items-center px-3 py-1.5 rounded-[8px] border border-line-strong bg-white text-xs font-sans-display font-semibold text-ink hover:bg-shell cursor-pointer transition-tactile"
                        >
                          {t('learners.clearFiltersBtn')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                visibleLearners.map((l) => {
                  const isViewing = l.uid === selectedLearnerId;
                  const isPrimary = l.uid === learnersData.primaryMonitoredStudentId;
                  const isYou = Boolean(currentUserId && l.uid === currentUserId);
                  return (
                    <tr
                      key={l.uid}
                      className={`transition-colors duration-150 [&>td]:border-b [&>td]:border-shell last:[&>td]:border-b-0 ${
                        isViewing ? 'bg-canvas' : 'bg-white hover:bg-canvas'
                      }`}
                    >
                      <td className={`${STICKY_COL} bg-inherit px-3.5 py-3`}>
                        <div className="flex flex-wrap items-center gap-1.5 font-sans-display font-semibold text-ink">
                          <UserRound className="w-3.5 h-3.5 text-ink-soft shrink-0" />
                          <span>{getLearnerDisplayName(l)}</span>
                          <span
                            className={`inline-flex px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                              l.role === 'admin'
                                ? 'bg-shell text-ink-soft'
                                : 'bg-mastered-bg text-mastered-text'
                            }`}
                          >
                            {l.role === 'admin'
                              ? t('learners.adminRoleTag')
                              : t('learners.studentRoleTag')}
                          </span>
                          {isYou && (
                            <span className="rounded-full bg-stone px-1.5 py-0.5 text-[10px] font-medium text-ink-soft">
                              {t('admin.youTag')}
                            </span>
                          )}
                          {isPrimary && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-ink px-1.5 py-0.5 text-[10px] text-white">
                              <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                              <span>{t('learners.primaryTag')}</span>
                            </span>
                          )}
                        </div>
                        {l.email && (
                          <div className="text-[11px] text-ink-muted mt-0.5 pl-5 truncate max-w-[38vw] sm:max-w-[210px]">{l.email}</div>
                        )}
                      </td>
                      <td className="px-2.5 py-3 text-right whitespace-nowrap font-medium text-ink">
                        {l.unseenLiveCount} ({l.unseenLivePercent}%)
                      </td>
                      <td className="px-2.5 py-3 text-right whitespace-nowrap text-mastered-text font-semibold">
                        {l.doneLiveCount}
                      </td>
                      <td className="px-2.5 py-3 text-right whitespace-nowrap text-ink-soft">
                        {l.inReviewLiveCount}
                      </td>
                      <td className={`px-2.5 py-3 text-right whitespace-nowrap font-medium ${l.needsRepairLiveCount > 0 ? 'text-repair-text' : 'text-ink-muted'}`}>
                        {l.needsRepairLiveCount}
                      </td>
                      <td className="px-2.5 py-3 text-right whitespace-nowrap text-ink-soft">
                        {l.estimatedRunwayDays}{t('time.dayUnit')}
                      </td>
                      <td className="px-2.5 py-3 text-right whitespace-nowrap text-ink font-medium">
                        {l.sessionsCount}
                      </td>
                      <td className="px-2.5 py-3 text-right whitespace-nowrap text-ink-soft">
                        {l.attemptsCount}
                      </td>
                      <td className="px-2.5 py-3 whitespace-nowrap text-ink-muted">
                        {l.lastActiveAtIso ? formatDate(l.lastActiveAtIso) : t('learners.neverActive')}
                      </td>
                      <td className="px-3.5 py-1 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end">
                          <button
                            type="button"
                            disabled={isViewing}
                            onClick={() => onSelectLearner(l.uid)}
                            className="group inline-flex min-h-11 min-w-11 items-center justify-center rounded-[8px] cursor-pointer transition-tactile disabled:cursor-default"
                          >
                            <span className={`px-2.5 py-1.5 rounded-[8px] border text-[11px] font-sans-display font-semibold ${
                              isViewing
                                ? 'border-ink bg-ink text-white'
                                : 'border-line-strong bg-white text-ink group-hover:bg-shell'
                            }`}>
                              {isViewing ? t('learners.focusedTag') : t('learners.focusBtn')}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={pinningPrimary}
                            onClick={() => onSetPrimary(isPrimary ? null : l.uid)}
                            title={isPrimary ? t('learners.unpinnedPrimaryBtn') : t('learners.setPrimaryBtn')}
                            aria-label={isPrimary ? t('learners.unpinnedPrimaryBtn') : t('learners.setPrimaryBtn')}
                            aria-pressed={isPrimary}
                            className="group grid size-11 place-items-center rounded-[8px] cursor-pointer transition-tactile disabled:opacity-50"
                          >
                            <span className={`grid size-7 place-items-center rounded-[8px] border ${
                              isPrimary
                                ? 'border-ink/35 bg-select text-ink group-hover:bg-stone'
                                : 'border-line-strong bg-white text-ink-muted group-hover:text-ink group-hover:bg-shell'
                            }`}>
                              <Star className={`w-3.5 h-3.5 ${isPrimary ? 'fill-current' : ''}`} aria-hidden="true" />
                            </span>
                          </button>
                          {onDeleteLearner && !isYou && (
                            <button
                              type="button"
                              onClick={() => {
                                setPendingDelete(l);
                                setDeleteConfirmInput('');
                              }}
                              title={`${t('learners.deleteBtn')} ${getLearnerDisplayName(l)}`}
                              aria-label={`${t('learners.deleteBtn')} ${getLearnerDisplayName(l)}`}
                              className="group grid size-11 place-items-center rounded-[8px] cursor-pointer transition-tactile"
                            >
                              <span className="grid size-7 place-items-center rounded-[8px] border border-repair-text/25 bg-white group-hover:bg-repair-bg text-repair-text">
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredLearners.length > LEARNERS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-soft tabular-nums">
            <span>
              {t('learners.paginationShowing', {
                start: pageStart + 1,
                end: Math.min(pageStart + visibleLearners.length, filteredLearners.length),
                total: filteredLearners.length,
              })}
            </span>
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-11 px-3 py-1.5 rounded-[8px] border border-line-strong bg-white font-sans-display font-semibold text-ink hover:bg-shell cursor-pointer transition-tactile disabled:opacity-45 disabled:cursor-default"
              >
                {t('learners.paginationPrev')}
              </button>
              <span className="px-1 font-medium">
                {t('learners.paginationPage', { page: safePage, totalPages })}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-11 px-3 py-1.5 rounded-[8px] border border-line-strong bg-white font-sans-display font-semibold text-ink hover:bg-shell cursor-pointer transition-tactile disabled:opacity-45 disabled:cursor-default"
              >
                {t('learners.paginationNext')}
              </button>
            </div>
          </div>
        )}

        {/* Explicit Catalog-Only Toggle Row */}
        <div
          className={`p-4 rounded-[14px] border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isCatalogMode
              ? 'bg-select/60 border-ink/40'
              : 'bg-canvas border-line'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <Library className="w-4 h-4 text-ink shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="font-sans-display font-semibold text-xs text-ink">
                {t('learners.catalogCardTitle')}
              </div>
              <p className="text-sm text-ink-soft leading-relaxed">
                {t('learners.catalogCardDesc')}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isCatalogMode}
            onClick={() => onSelectLearner('none')}
            className={`min-h-11 px-3.5 py-2 rounded-[10px] border text-xs font-sans-display font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-tactile disabled:cursor-default ${
              isCatalogMode
                ? 'border-ink bg-ink text-white'
                : 'border-line-strong bg-white text-ink hover:bg-shell'
            }`}
          >
            {isCatalogMode ? t('learners.catalogActiveBtn') : t('learners.switchCatalogBtn')}
          </button>
        </div>
      </section>

      {/* Admin Delete Learner Confirmation Modal */}
      <ConfirmDialog
        open={pendingDelete !== null}
        tone="danger"
        icon={<AlertTriangle className="w-4 h-4" />}
        title={pendingDelete ? t('learners.deleteModalTitle', { name: getLearnerDisplayName(pendingDelete) }) : ''}
        description={pendingDelete?.email}
        busy={deleting}
        confirmDisabled={deleteConfirmInput.trim().toUpperCase() !== 'DELETE'}
        confirmLabel={deleting ? t('settings.deletingAccount') : t('learners.deleteConfirmBtn')}
        cancelLabel={t('home.modalCancel')}
        onClose={() => {
          setPendingDelete(null);
          setDeleteConfirmInput('');
        }}
        onConfirm={async () => {
          if (!onDeleteLearner || !pendingDelete) return;
          setDeleting(true);
          try {
            await onDeleteLearner(pendingDelete);
            setPendingDelete(null);
            setDeleteConfirmInput('');
          } catch {
            // AdminView surfaces the error banner; keep the dialog open for a retry.
          } finally {
            setDeleting(false);
          }
        }}
      >
        {pendingDelete && (
          <p className="text-sm text-ink-soft leading-relaxed">
            {t('learners.deleteModalBody', {
              sessions: pendingDelete.sessionsCount,
              attempts: pendingDelete.attemptsCount,
            })}
          </p>
        )}

        <div className="space-y-2 rounded-[12px] bg-repair-bg border border-repair-text/25 p-3.5">
          <p className="text-xs text-repair-text">
            {t('settings.deleteConfirmPrefix')}{' '}
            <strong className="font-mono-code">DELETE</strong>{' '}
            {t('data.resetConfirmSuffix')}
          </p>
          <input
            type="text"
            data-autofocus
            aria-label={t('settings.deletePlaceholder')}
            value={deleteConfirmInput}
            onChange={(e) => setDeleteConfirmInput(e.target.value)}
            placeholder={t('settings.deletePlaceholder')}
            className="min-h-11 w-full px-3 py-2 rounded-[10px] border border-repair-text/40 bg-white text-xs font-mono-code text-ink focus:outline-none"
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
