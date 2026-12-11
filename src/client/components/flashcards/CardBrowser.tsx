import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Flag, Loader2, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { SECTION_TONE, isSectionCode } from '../../sectionTheme';
import type { FlashcardDeckSummary, FlashcardWithState } from '../../../shared/flashcards';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PAGE_MAIN_CLASS, PageHeader } from '../ui/PageHeader';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton, SkeletonRegion } from '../ui/Skeleton';
import { StatusBanner } from '../ui/StatusBanner';
import { Toast } from '../ui/Toast';
import { CardEditorSheet } from './CardEditorSheet';
import { CardFace } from './CardFace';
import {
  CARD_STATUS_TEXT,
  cardStatus,
  deckLabel,
  plainCardText,
  type CardStatus,
  type FlashcardDraft,
} from './flashcardUtils';
import { useRefetchOnFocus } from './useRefetchOnFocus';

type StateFilter = 'all' | 'due' | 'new' | 'learning' | 'suspended' | 'leech';

const PAGE_SIZE = 50;
const SELECT_CLASS =
  'min-h-11 max-w-[14rem] cursor-pointer truncate rounded-[10px] border border-line-strong bg-white px-3 font-sans-display text-[14px] font-medium text-ink focus:border-ink focus:outline-none';
const SECONDARY_BTN =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-tactile hover:bg-canvas whitespace-nowrap disabled:opacity-50';

function useStatusLabel() {
  const { t } = useI18n();
  return useCallback(
    (status: CardStatus) =>
      ({
        suspended: t('flash.statusSuspended'),
        leech: t('flash.statusLeech'),
        new: t('flash.statusNew'),
        learning: t('flash.statusLearning'),
        due: t('flash.statusDue'),
        review: t('flash.statusReview'),
      })[status],
    [t]
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12.5px] leading-[18px] text-ink-muted">{label}</dt>
      <dd className="mt-0.5 truncate font-sans-display text-[15px] font-medium tabular-nums text-ink">{value}</dd>
    </div>
  );
}

export function CardBrowser({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { t, formatDate } = useI18n();
  const statusLabel = useStatusLabel();
  const [decks, setDecks] = useState<FlashcardDeckSummary[]>([]);
  const [items, setItems] = useState<FlashcardWithState[] | null>(null);
  const [total, setTotal] = useState(0);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [deckFilter, setDeckFilter] = useState('');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [revealed, setRevealed] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FlashcardWithState | null>(null);
  const [confirm, setConfirm] = useState<'delete' | 'reset' | null>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const requestRef = useRef(0);

  // Debounce typing so each keystroke is not a request.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchPage = useCallback(
    (pageNum: number) =>
      api.listFlashcards({
        deckId: deckFilter || undefined,
        search: search || undefined,
        tag: tagFilter || undefined,
        state: stateFilter === 'all' ? undefined : stateFilter,
        page: pageNum,
        pageSize: PAGE_SIZE,
      }),
    [deckFilter, search, tagFilter, stateFilter]
  );

  /** Reloads every page already shown, so a silent refresh never shortens the list. */
  const reload = useCallback(
    async (pages = 1) => {
      const requestId = ++requestRef.current;
      try {
        const [deckRes, listRes] = await Promise.all([
          api.getFlashcardDecks(),
          api.listFlashcards({
            deckId: deckFilter || undefined,
            search: search || undefined,
            tag: tagFilter || undefined,
            state: stateFilter === 'all' ? undefined : stateFilter,
            page: 1,
            pageSize: PAGE_SIZE * pages,
          }),
        ]);
        if (requestId !== requestRef.current) return;
        setDecks(deckRes.decks);
        setItems(listRes.items);
        setTotal(listRes.total);
        setAllTags(listRes.allTags);
        setPage(pages);
        setLoadError('');
      } catch (err) {
        if (requestId !== requestRef.current) return;
        setLoadError(err instanceof Error && err.message ? err.message : t('flash.loadError'));
      }
    },
    [deckFilter, search, tagFilter, stateFilter, t]
  );

  useEffect(() => {
    setItems(null);
    void reload(1);
    // Filters changed (reload's identity follows them): start again from the first page.
  }, [reload]);

  const pageRef = useRef(page);
  pageRef.current = page;
  useRefetchOnFocus(() => void reload(pageRef.current));

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await fetchPage(page + 1);
      setItems((prev) => {
        const seen = new Set(prev?.map((i) => i.card.cardId));
        return [...(prev ?? []), ...res.items.filter((i) => !seen.has(i.card.cardId))];
      });
      setTotal(res.total);
      setPage(page + 1);
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('flash.loadError'));
    } finally {
      setLoadingMore(false);
    }
  };

  const selected = useMemo(
    () => items?.find((i) => i.card.cardId === selectedId) ?? items?.[0] ?? null,
    [items, selectedId]
  );
  const nowMs = Date.now();

  const select = (cardId: string) => {
    setSelectedId(cardId);
    setRevealed(true);
    // Stacked layout: bring the inspector into view under the list.
    const el = inspectorRef.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight) {
      el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  };

  const upsertLocal = (item: FlashcardWithState) =>
    setItems((prev) => {
      if (!prev) return [item];
      const idx = prev.findIndex((i) => i.card.cardId === item.card.cardId);
      if (idx < 0) return [item, ...prev];
      const next = [...prev];
      next[idx] = item;
      return next;
    });

  const runAction = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setActionError('');
    try {
      await work();
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('flash.actionError'));
    } finally {
      setBusy(null);
    }
  };

  const toggleSuspend = (item: FlashcardWithState) =>
    runAction('suspend', async () => {
      const { item: next } = await api.updateFlashcard(item.card.cardId, { suspended: !item.card.suspended });
      upsertLocal(next);
      setToast(next.card.suspended ? t('flash.toastSuspended') : t('flash.toastUnsuspended'));
    });

  const resetProgress = (item: FlashcardWithState) =>
    runAction('reset', async () => {
      const { item: next } = await api.updateFlashcard(item.card.cardId, { resetProgress: true });
      upsertLocal(next);
      setConfirm(null);
      setToast(t('flash.toastReset'));
    });

  const deleteCard = (item: FlashcardWithState) =>
    runAction('delete', async () => {
      await api.deleteFlashcard(item.card.cardId);
      setItems((prev) => prev?.filter((i) => i.card.cardId !== item.card.cardId) ?? prev);
      setTotal((n) => Math.max(0, n - 1));
      setSelectedId('');
      setConfirm(null);
      setToast(t('flash.toastDeleted'));
    });

  const openEditor = (item: FlashcardWithState | null) => {
    setEditingItem(item);
    setEditorOpen(true);
  };

  const filtersActive = Boolean(search || deckFilter || tagFilter || stateFilter !== 'all');
  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setDeckFilter('');
    setTagFilter('');
    setStateFilter('all');
  };

  const selectedStatus = selected ? cardStatus(selected, nowMs) : null;
  // Adding while a deck filter is on files the card into that deck (memoized so the open form never resets).
  const newCardDraft = useMemo<FlashcardDraft | null>(
    () => (deckFilter ? { deckId: deckFilter, cardType: 'basic', front: '', back: '', extra: '', tags: [] } : null),
    [deckFilter]
  );

  return (
    <main className={`${PAGE_MAIN_CLASS} space-y-5`}>
      <div>
        <button
          type="button"
          onClick={() => onNavigate('/flashcards')}
          className="-ml-2.5 mb-1 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 font-sans-display text-[14px] font-semibold text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t('flash.backToDecks')}
        </button>
        <PageHeader
          title={t('flash.browserTitle')}
          subtitle={items ? t(total === 1 ? 'flash.browserCountOne' : 'flash.browserCountMany', { count: total }) : undefined}
        >
          <button
            type="button"
            onClick={() => openEditor(null)}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] bg-ink px-5 font-sans-display text-[14px] font-semibold text-white transition-tactile hover:bg-ink-hover whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('flash.addCard')}
          </button>
        </PageHeader>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[200px] flex-1 basis-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t('flash.searchPlaceholder')}
            aria-label={t('flash.searchPlaceholder')}
            className="min-h-11 w-full rounded-[10px] border border-line-strong bg-white py-2 pl-9 pr-11 text-[14px] text-ink placeholder:text-ink-muted focus:border-ink focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label={t('flash.clearSearch')}
              className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-[10px] text-ink-muted hover:text-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <select value={deckFilter} onChange={(e) => setDeckFilter(e.target.value)} aria-label={t('flash.filterDeck')} className={SELECT_CLASS}>
          <option value="">{t('flash.allDecks')}</option>
          {decks.map((d) => (
            <option key={d.deckId} value={d.deckId}>
              {d.name.replace(/::/g, ' / ')}
            </option>
          ))}
        </select>
        <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} aria-label={t('flash.filterTag')} className={SELECT_CLASS}>
          <option value="">{t('flash.allTags')}</option>
          {allTags.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>
        <SegmentedControl<StateFilter>
          ariaLabel={t('flash.filterState')}
          className="bg-shell border-line"
          segmentClassName="px-3 min-h-11 text-[14px]"
          value={stateFilter}
          onChange={setStateFilter}
          options={[
            { value: 'all', label: t('flash.filterAll') },
            { value: 'due', label: t('flash.statusDue') },
            { value: 'new', label: t('flash.statusNew') },
            { value: 'learning', label: t('flash.statusLearning') },
            { value: 'suspended', label: t('flash.statusSuspended') },
            { value: 'leech', label: t('flash.filterLeeches') },
          ]}
        />
      </div>

      {loadError && (
        <StatusBanner size="md">
          <span>{loadError}</span>{' '}
          <button type="button" onClick={() => void reload(1)} className="min-h-11 cursor-pointer font-semibold underline underline-offset-2">
            {t('flash.retry')}
          </button>
        </StatusBanner>
      )}
      {actionError && (
        <StatusBanner size="sm" onDismiss={() => setActionError('')} dismissLabel={t('common.dismiss')}>
          {actionError}
        </StatusBanner>
      )}

      <div className="@container">
        <div className="grid grid-cols-1 items-start gap-5 @[760px]:grid-cols-[minmax(300px,0.9fr)_minmax(380px,1.1fr)]">
          {/* List */}
          <section aria-label={t('flash.cardListAria')} className="min-w-0 overflow-hidden rounded-[20px] border border-line bg-white">
            {items === null ? (
              <SkeletonRegion label={t('flash.loading')} className="divide-y divide-line">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="space-y-2 px-4 py-3.5">
                    <Skeleton className="h-4 w-4/5 rounded-[6px]" />
                    <Skeleton className="h-3 w-1/3 rounded-[6px]" />
                  </div>
                ))}
              </SkeletonRegion>
            ) : items.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-[15px] text-ink-soft">{filtersActive ? t('flash.noMatches') : t('flash.noCards')}</p>
                {filtersActive && (
                  <button type="button" onClick={resetFilters} className={`${SECONDARY_BTN} mt-4`}>
                    {t('flash.clearFilters')}
                  </button>
                )}
              </div>
            ) : (
              <>
                <ul className="divide-y divide-line">
                  {items.map((item) => {
                    const status = cardStatus(item, nowMs);
                    const isSelected = selected?.card.cardId === item.card.cardId;
                    const tone = isSectionCode(item.deckSection) ? SECTION_TONE[item.deckSection] : null;
                    const snippet = plainCardText(item.card.front);
                    return (
                      <li key={item.card.cardId}>
                        <button
                          type="button"
                          data-press="off"
                          aria-current={isSelected ? 'true' : undefined}
                          onClick={() => select(item.card.cardId)}
                          className={`block w-full cursor-pointer px-4 py-3 text-left transition-colors ${
                            isSelected ? 'bg-canvas shadow-[inset_2px_0_0_var(--text-primary)]' : 'hover:bg-canvas/70'
                          }`}
                        >
                          <span className="flex min-w-0 items-start gap-3">
                            <span className={`line-clamp-2 min-w-0 flex-1 break-words text-[15px] leading-[22px] ${item.card.suspended ? 'text-ink-muted' : 'text-ink'}`}>
                              {snippet || ' '}
                            </span>
                            <span className={`shrink-0 whitespace-nowrap pt-px text-[13px] font-medium leading-5 ${CARD_STATUS_TEXT[status]}`}>
                              {statusLabel(status)}
                            </span>
                          </span>
                          <span className="mt-1 flex min-w-0 items-center gap-2 text-[13px] leading-[18px] text-ink-muted">
                            <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${tone ? tone.fill : 'bg-seen'}`} />
                            <span className="truncate">{deckLabel(item.deckName)}</span>
                            {item.state.state !== 'new' && !item.card.suspended && (
                              <>
                                <span aria-hidden="true" className="h-3 w-px shrink-0 bg-line-strong" />
                                <span className="shrink-0 tabular-nums">{formatDate(item.state.dueAtIso)}</span>
                              </>
                            )}
                            {item.card.flagColor !== 'none' && (
                              <Flag className="h-3 w-3 shrink-0 fill-current text-ink-soft" aria-label={t('flash.flagged')} role="img" />
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {items.length < total && (
                  <div className="border-t border-line p-3 text-center">
                    <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className={SECONDARY_BTN}>
                      {loadingMore && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                      {t('flash.loadMore', { count: total - items.length })}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Inspector */}
          <section
            ref={inspectorRef}
            aria-label={t('flash.inspectorAria')}
            className="min-w-0 scroll-mt-4 @[760px]:sticky @[760px]:top-4 @[760px]:max-h-[calc(100dvh-2rem)] @[760px]:overflow-y-auto @[760px]:overscroll-contain @[760px]:rounded-[20px]"
          >
            {selected && selectedStatus ? (
              <div className="space-y-4">
                <div className="rounded-[20px] border border-line bg-white p-5 sm:p-6">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <span className={`text-[13px] font-semibold ${CARD_STATUS_TEXT[selectedStatus]}`}>{statusLabel(selectedStatus)}</span>
                    <button
                      type="button"
                      onClick={() => setRevealed((r) => !r)}
                      aria-pressed={revealed}
                      className="min-h-11 cursor-pointer rounded-[10px] px-3 font-sans-display text-[13px] font-semibold text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
                    >
                      {revealed ? t('flash.hideAnswer') : t('flash.showAnswer')}
                    </button>
                  </div>
                  <CardFace card={selected.card} revealed={revealed} compact />
                </div>

                <div className="flex flex-wrap gap-2">
                  {selected.canEdit !== false && (
                    <button type="button" onClick={() => openEditor(selected)} className={SECONDARY_BTN}>
                      {t('flash.editCard')}
                    </button>
                  )}
                  <button type="button" onClick={() => void toggleSuspend(selected)} disabled={busy !== null} className={SECONDARY_BTN}>
                    {busy === 'suspend' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {selected.card.suspended ? t('flash.unsuspendCard') : t('flash.suspendCard')}
                  </button>
                  <button type="button" onClick={() => setConfirm('reset')} disabled={busy !== null} className={SECONDARY_BTN}>
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    {t('flash.resetProgress')}
                  </button>
                  {selected.canEdit !== false && (
                    <button
                      type="button"
                      onClick={() => setConfirm('delete')}
                      disabled={busy !== null}
                      className={`${SECONDARY_BTN} !text-repair-text`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      {t('flash.deleteCard')}
                    </button>
                  )}
                </div>

                <dl className="grid grid-cols-2 gap-x-5 gap-y-4 rounded-[20px] border border-line bg-white p-5 sm:grid-cols-3">
                  <Meta label={t('flash.metaDeck')} value={selected.deckName.replace(/::/g, ' / ')} />
                  <Meta label={t('flash.metaDue')} value={selected.state.state === 'new' ? t('flash.statusNew') : formatDate(selected.state.dueAtIso, true)} />
                  <Meta label={t('flash.metaReviews')} value={String(selected.state.reps)} />
                  <Meta label={t('flash.metaLapses')} value={String(selected.state.lapses)} />
                  <Meta
                    label={t('flash.metaStability')}
                    value={selected.state.stability > 0 ? t('flash.daysValue', { count: Math.round(selected.state.stability * 10) / 10 }) : '–'}
                  />
                  <Meta label={t('flash.metaDifficulty')} value={selected.state.difficulty > 0 ? selected.state.difficulty.toFixed(1) : '–'} />
                  {selected.card.tags.length > 0 && (
                    <div className="col-span-full min-w-0">
                      <dt className="text-[12.5px] leading-[18px] text-ink-muted">{t('flash.metaTags')}</dt>
                      <dd className="mt-1.5 flex flex-wrap gap-1.5">
                        {selected.card.tags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => setTagFilter(tag)}
                            className="relative inline-flex h-7 cursor-pointer items-center rounded-full bg-shell px-2.5 text-[13px] text-ink-soft transition-tactile before:absolute before:-inset-2 before:content-[''] hover:bg-stone hover:text-ink"
                          >
                            {tag}
                          </button>
                        ))}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            ) : items && items.length > 0 ? null : (
              <div className="hidden rounded-[20px] border border-dashed border-line-strong px-6 py-12 text-center text-[14px] text-ink-muted @[760px]:block">
                {t('flash.inspectorEmpty')}
              </div>
            )}
          </section>
        </div>
      </div>

      <CardEditorSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editingItem}
        draft={editingItem ? null : newCardDraft}
        decks={decks}
        onSaved={(item, mode) => {
          upsertLocal(item);
          if (mode === 'created') {
            setTotal((n) => n + 1);
            setSelectedId(item.card.cardId);
          }
          setToast(mode === 'created' ? t('flash.toastCardAdded') : t('flash.toastCardSaved'));
        }}
      />

      <ConfirmDialog
        open={confirm === 'delete'}
        onClose={() => busy === null && setConfirm(null)}
        onConfirm={() => selected && void deleteCard(selected)}
        tone="danger"
        icon={<Trash2 className="h-4 w-4" />}
        title={t('flash.deleteCardTitle')}
        description={t('flash.deleteCardBody')}
        confirmLabel={t('flash.deleteCard')}
        cancelLabel={t('flash.cancel')}
        busy={busy === 'delete'}
      />
      <ConfirmDialog
        open={confirm === 'reset'}
        onClose={() => busy === null && setConfirm(null)}
        onConfirm={() => selected && void resetProgress(selected)}
        title={t('flash.resetTitle')}
        description={t('flash.resetBody')}
        confirmLabel={t('flash.resetProgress')}
        cancelLabel={t('flash.cancel')}
        busy={busy === 'reset'}
      />

      <Toast message={toast} onDismiss={() => setToast('')} />
    </main>
  );
}
