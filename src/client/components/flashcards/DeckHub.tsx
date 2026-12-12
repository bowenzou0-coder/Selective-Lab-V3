import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Check, Layers, Loader2, MoreHorizontal, Play, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { SECTION_TONE, isSectionCode } from '../../sectionTheme';
import {
  DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT,
  MAX_FLASHCARDS_DAILY_NEW_LIMIT,
  type FlashcardDeckSummary,
  type FlashcardSection,
  type FlashcardStatsResponse,
  type FlashcardWithState,
} from '../../../shared/flashcards';
import { Collapsible, DisclosureChevron } from '../ui/Collapsible';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { NumericInput } from '../ui/NumericInput';
import { PAGE_MAIN_CLASS, PageHeader } from '../ui/PageHeader';
import { Popover } from '../ui/Popover';
import { Skeleton, SkeletonRegion } from '../ui/Skeleton';
import { StatusBanner } from '../ui/StatusBanner';
import { Toast } from '../ui/Toast';
import { CardEditorSheet } from './CardEditorSheet';
import { FlashcardStatsPanel } from './FlashcardStatsPanel';
import {
  buildDeckTree,
  deckLabel,
  deckTreeTotals,
  estimateSessionMinutes,
  type DeckTreeRow,
  type FlashcardDraft,
} from './flashcardUtils';
import { useRefetchOnFocus } from './useRefetchOnFocus';

const COUNT_GRID = 'grid grid-cols-[minmax(0,1fr)_34px_62px_34px] sm:grid-cols-[minmax(0,1fr)_72px_88px_72px] items-center';
/** Indent per nesting level: tighter on phones so names keep their room. */
const ROW_INDENT = 'pl-[calc(16px+var(--depth)*14px)] sm:pl-[calc(20px+var(--depth)*24px)]';
const SECONDARY_BTN =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-tactile hover:bg-canvas whitespace-nowrap';
const PRIMARY_BTN =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] bg-ink px-5 font-sans-display text-[14px] font-semibold text-white transition-tactile hover:bg-ink-hover whitespace-nowrap disabled:opacity-60';
const MENU_ITEM =
  'flex min-h-11 w-full cursor-pointer items-center rounded-[8px] px-3 text-left font-sans-display text-[14px] font-medium text-ink transition-tactile hover:bg-canvas';

function Count({ value, className }: { value: number; className: string }) {
  return (
    <span
      className={`text-right font-sans-display text-[15px] tabular-nums ${
        value > 0 ? `font-semibold ${className}` : 'font-normal text-ink-muted/70'
      }`}
    >
      {value}
    </span>
  );
}

interface DeckSettingsState {
  deck: FlashcardDeckSummary;
  name: string;
  newPerDay: string;
  reviewPerDay: string;
  retention: string;
}

const TODAY_SECTION_ORDER: readonly FlashcardSection[] = ['MATH', 'THINK', 'READ', 'WRIT', 'GENERAL'];

export function DeckHub({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { t, sectionShortLabel } = useI18n();
  const [decks, setDecks] = useState<FlashcardDeckSummary[] | null>(null);
  const [dailyNewLimit, setDailyNewLimit] = useState<number>(DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT);
  const [savingDailyLimit, setSavingDailyLimit] = useState(false);
  const [todayQueue, setTodayQueue] = useState<{
    new: number;
    learning: number;
    due: number;
    total: number;
    bySection?: Partial<Record<FlashcardSection, number>>;
  } | null>(null);
  const [stats, setStats] = useState<FlashcardStatsResponse | null>(null);
  const [decksOpen, setDecksOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDraft, setEditorDraft] = useState<FlashcardDraft | null>(null);
  const [settings, setSettings] = useState<DeckSettingsState | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FlashcardDeckSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [openingDeck, setOpeningDeck] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [deckRes, statsRes] = await Promise.all([api.getFlashcardDecks(), api.getFlashcardStats()]);
      setDecks(deckRes.decks);
      if (typeof deckRes.dailyNewLimit === 'number') setDailyNewLimit(deckRes.dailyNewLimit);
      setTodayQueue(deckRes.todayQueue ?? null);
      setStats(statsRes);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error && err.message ? err.message : t('flash.loadError'));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);
  useRefetchOnFocus(() => void load());

  const rows = useMemo(() => (decks ? buildDeckTree(decks) : []), [decks]);
  const totals = useMemo(() => deckTreeTotals(rows), [rows]);
  const todayCounts = todayQueue ?? {
    new: totals.new,
    learning: totals.learning,
    due: totals.due,
    total: totals.new + totals.learning + totals.due,
  };
  const studyable = todayCounts.total;
  const todaySections = useMemo(() => {
    const map = todayQueue?.bySection;
    if (!map) return [];
    return TODAY_SECTION_ORDER.map((section) => ({
      section,
      count: map[section] ?? 0,
    })).filter((entry) => entry.count > 0);
  }, [todayQueue]);
  const leafDeckCount = useMemo(() => rows.filter((r) => !r.hasChildren).length || rows.length, [rows]);
  const estMinutes = estimateSessionMinutes(studyable);

  const openEditor = (draft: FlashcardDraft | null) => {
    setEditorDraft(draft);
    setEditorOpen(true);
  };

  const handleDailyNewLimitChange = async (next: number) => {
    if (next === dailyNewLimit || savingDailyLimit) return;
    const prev = dailyNewLimit;
    setDailyNewLimit(next);
    setSavingDailyLimit(true);
    setActionError('');
    try {
      const res = await api.updateFlashcardPreferences({ dailyNewLimit: next });
      setDailyNewLimit(res.dailyNewLimit);
      setTodayQueue(res.todayQueue);
      setToast(t('flash.dailyNewLimitSaved', { count: res.dailyNewLimit }));
    } catch (err) {
      setDailyNewLimit(prev);
      setActionError(err instanceof Error && err.message ? err.message : t('flash.loadError'));
    } finally {
      setSavingDailyLimit(false);
    }
  };

  const handleSaved = (_item: FlashcardWithState, mode: 'created' | 'updated') => {
    setToast(mode === 'created' ? t('flash.toastCardAdded') : t('flash.toastCardSaved'));
    void load();
  };

  const openRow = async (row: DeckTreeRow) => {
    if (row.deck) {
      onNavigate(`/flashcards/study/${encodeURIComponent(row.deck.deckId)}`);
      return;
    }
    // A parent that only exists as a name prefix: create it so its subdecks can be studied together.
    setOpeningDeck(row.name);
    try {
      const { deck } = await api.saveFlashcardDeck({ name: row.name, section: row.section });
      onNavigate(`/flashcards/study/${encodeURIComponent(deck.deckId)}`);
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('flash.actionError'));
      setOpeningDeck(null);
    }
  };

  const openSettings = (deck: FlashcardDeckSummary) =>
    setSettings({
      deck,
      name: deck.name,
      newPerDay: String(deck.config.newPerDay),
      reviewPerDay: String(deck.config.reviewPerDay),
      retention: String(Math.round(deck.config.desiredRetention * 100)),
    });

  const saveSettings = async () => {
    if (!settings || !decks) return;
    const name = settings.name.trim().replace(/\s*::\s*/g, '::');
    if (!name) return;
    const num = (value: string, fallback: number) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };
    setSettingsBusy(true);
    try {
      const oldName = settings.deck.name;
      await api.updateFlashcardDeck(settings.deck.deckId, {
        name,
        config: {
          newPerDay: num(settings.newPerDay, settings.deck.config.newPerDay),
          reviewPerDay: num(settings.reviewPerDay, settings.deck.config.reviewPerDay),
          desiredRetention: num(settings.retention, settings.deck.config.desiredRetention * 100) / 100,
        },
      });
      // Renaming a parent carries its subdecks along so the tree stays intact.
      if (name !== oldName) {
        const children = decks.filter((d) => d.name.startsWith(`${oldName}::`));
        for (const child of children) {
          await api.updateFlashcardDeck(child.deckId, { name: `${name}${child.name.slice(oldName.length)}` });
        }
      }
      setSettings(null);
      setToast(t('flash.toastDeckSaved'));
      await load();
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('flash.actionError'));
    } finally {
      setSettingsBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const res = await api.deleteFlashcardDeck(deleteTarget.deckId);
      setDecks((prev) => prev?.filter((d) => d.deckId !== deleteTarget.deckId) ?? prev);
      setDeleteTarget(null);
      setToast(t('flash.toastDeckDeleted', { count: res.deletedCards }));
      void load();
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('flash.actionError'));
    } finally {
      setDeleteBusy(false);
    }
  };

  const loading = decks === null && !loadError;
  const empty = decks !== null && decks.length === 0;

  return (
    <main className={`${PAGE_MAIN_CLASS} space-y-6`}>
      <PageHeader
        title={t('flash.title')}
        subtitle={
          decks === null
            ? undefined
            : studyable > 0
              ? t(studyable === 1 ? 'flash.hubSubtitleOne' : 'flash.hubSubtitleMany', { count: studyable })
              : empty
                ? t('flash.hubSubtitleEmpty')
                : t('flash.hubSubtitleCaughtUp')
        }
      >
        {!empty && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" onClick={() => onNavigate('/flashcards/browse')} className={SECONDARY_BTN}>
              <Search className="h-4 w-4" aria-hidden="true" />
              {t('flash.browse')}
            </button>
            <button type="button" onClick={() => openEditor(null)} className={SECONDARY_BTN}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('flash.addCard')}
            </button>
          </div>
        )}
      </PageHeader>

      {loadError && (
        <StatusBanner size="md">
          <span>{loadError}</span>{' '}
          <button type="button" onClick={() => void load()} className="min-h-11 cursor-pointer font-semibold underline underline-offset-2">
            {t('flash.retry')}
          </button>
        </StatusBanner>
      )}
      {actionError && (
        <StatusBanner size="sm" onDismiss={() => setActionError('')} dismissLabel={t('common.dismiss')}>
          {actionError}
        </StatusBanner>
      )}

      {loading && (
        <SkeletonRegion label={t('flash.loading')} className="space-y-6">
          <div className="space-y-3 rounded-[20px] border border-line bg-white p-5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 w-full rounded-[10px]" />
            ))}
          </div>
          <Skeleton className="h-[260px] w-full rounded-[20px]" />
        </SkeletonRegion>
      )}

      {empty && (
        <section className="flex flex-col items-center rounded-[20px] border border-line bg-white px-6 py-14 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-shell text-ink" aria-hidden="true">
            <Layers className="h-5 w-5" strokeWidth={1.7} />
          </span>
          <h2 className="mt-4 font-sans-display text-[20px] font-semibold leading-[26px] text-ink">{t('flash.emptyTitle')}</h2>
          <p className="mt-2 max-w-[44ch] text-[15px] leading-[23px] text-ink-soft">{t('flash.emptyBody')}</p>
          <button type="button" onClick={() => openEditor(null)} className={`${PRIMARY_BTN} mt-6`}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('flash.addFirstCard')}
          </button>
        </section>
      )}

      {decks && decks.length > 0 && (
        <section className="rounded-[20px] border border-line bg-white p-6 sm:p-7">
          {studyable > 0 ? (
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex items-baseline gap-x-2.5">
                    <span className="font-serif-display text-[40px] leading-[44px] tabular-nums text-ink">
                      {studyable}
                    </span>
                    <span className="font-sans-display text-[20px] font-semibold leading-[26px] text-ink">
                      {t(studyable === 1 ? 'flash.todayCardOne' : 'flash.todayCardMany')}
                    </span>
                  </div>
                  {todaySections.length > 0 && (
                    <ul className="flex flex-wrap items-center gap-2" aria-label={t('flash.colDeck')}>
                      {todaySections.map(({ section, count }) => {
                        const tone = isSectionCode(section) ? SECTION_TONE[section] : null;
                        const label = isSectionCode(section) ? sectionShortLabel(section) : t('flash.allDecks');
                        return (
                          <li
                            key={section}
                            className="inline-flex items-center gap-1.5 rounded-[8px] border border-line bg-canvas px-2.5 py-1 font-sans-display text-[13px] font-medium text-ink"
                          >
                            <span
                              aria-hidden="true"
                              className={`h-2 w-2 shrink-0 rounded-full ${tone ? tone.fill : 'bg-seen'}`}
                            />
                            <span className="tabular-nums font-semibold">{count}</span>
                            <span className="text-ink-soft">{label}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] leading-[20px] text-ink-soft">
                  {todayCounts.due > 0 && (
                    <span className="font-medium tabular-nums text-mastered-text">
                      {todayCounts.due} {t('flash.countDue').toLowerCase()}
                    </span>
                  )}
                  {todayCounts.learning > 0 && (
                    <span className="font-medium tabular-nums text-reading-text">
                      {todayCounts.learning} {t('flash.countLearning').toLowerCase()}
                    </span>
                  )}
                  {todayCounts.new > 0 && (
                    <span className="font-medium tabular-nums text-thinking-text">
                      {todayCounts.new} {t('flash.countNew').toLowerCase()}
                    </span>
                  )}
                  <span className="text-ink-muted">{t('flash.todayMinutes', { min: estMinutes })}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/flashcards/study')}
                className="inline-flex min-h-[52px] shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-[12px] bg-ink px-7 font-sans-display text-[16px] font-semibold text-white transition-tactile hover:bg-ink-hover"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                {stats && stats.todayReviewed > 0 ? t('flash.continueSession') : t('flash.studyDue')}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-mastered-bg text-mastered-text" aria-hidden="true">
                <Check className="h-5 w-5" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <h2 className="font-sans-display text-[20px] font-semibold leading-[26px] text-ink">
                  {t('flash.todayAllDone')}
                </h2>
                <p className="mt-0.5 text-[14px] leading-[20px] text-ink-soft">{t('flash.todayDoneBody')}</p>
              </div>
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <label
              htmlFor="flash-daily-new-limit"
              className="font-sans-display text-[14px] font-medium text-ink-soft"
            >
              {t('flash.dailyNewLimitLabel')}
            </label>
            <NumericInput
              id="flash-daily-new-limit"
              value={dailyNewLimit}
              min={0}
              max={MAX_FLASHCARDS_DAILY_NEW_LIMIT}
              step={5}
              integer
              stepper
              compact
              disabled={savingDailyLimit}
              label={t('flash.dailyNewLimitLabel')}
              className="w-[152px]"
              onCommit={(next) => void handleDailyNewLimitChange(next)}
            />
          </div>
        </section>
      )}

      {decks && decks.length > 0 && (
        <section aria-labelledby="flash-decks-trigger" className="overflow-hidden rounded-[20px] border border-line bg-white">
          <button
            id="flash-decks-trigger"
            type="button"
            data-press="off"
            aria-expanded={decksOpen}
            aria-controls="flash-decks-panel"
            onClick={() => setDecksOpen((prev) => !prev)}
            className="flex min-h-[56px] w-full cursor-pointer items-center justify-between gap-3 px-5 text-left font-sans-display text-[15px] font-semibold text-ink transition-colors hover:bg-canvas/70"
          >
            <span>{t('flash.allDecksToggle', { count: leafDeckCount })}</span>
            <DisclosureChevron open={decksOpen} className="h-4 w-4 text-ink-soft" />
          </button>
          <Collapsible open={decksOpen} id="flash-decks-panel" labelledBy="flash-decks-trigger">
            <div className="border-t border-line">
              <div className="flex items-center border-b border-line pr-[44px]">
                <div
                  className={`${COUNT_GRID} h-11 flex-1 pl-4 pr-2 sm:pl-5 sm:pr-3 font-sans-display text-[13px] font-semibold text-ink-muted`}
                  aria-hidden="true"
                >
                  <span>{t('flash.colDeck')}</span>
                  <span className="text-right">{t('flash.countNew')}</span>
                  <span className="text-right">{t('flash.countLearning')}</span>
                  <span className="text-right">{t('flash.countDue')}</span>
                </div>
              </div>
              <ul className="divide-y divide-line">
                {rows.map((row) => {
                  const deck = row.deck;
                  const tone = isSectionCode(row.section) ? SECTION_TONE[row.section] : null;
                  const busy = openingDeck === row.name;
                  return (
                    <li key={row.name} className="flex items-center transition-colors hover:bg-canvas/70">
                      <button
                        type="button"
                        data-press="off"
                        onClick={() => void openRow(row)}
                        disabled={Boolean(openingDeck)}
                        aria-label={t('flash.deckRowAria', {
                          name: row.name.replace(/::/g, ' / '),
                          new: row.newCount,
                          learning: row.learningCount,
                          due: row.dueCount,
                        })}
                        className={`${COUNT_GRID} ${ROW_INDENT} min-h-[56px] flex-1 cursor-pointer py-2 pr-2 text-left disabled:cursor-wait sm:pr-3`}
                        style={{ '--depth': row.depth } as CSSProperties}
                      >
                        <span className="flex min-w-0 items-center gap-2 sm:gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${tone ? tone.fill : 'bg-transparent'}`}
                          />
                          <span
                            className={`truncate font-sans-display text-[16px] leading-[22px] text-ink ${
                              row.depth === 0 ? 'font-semibold' : 'font-medium'
                            }`}
                          >
                            {row.label}
                          </span>
                          {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-muted" aria-hidden="true" />}
                        </span>
                        <Count value={row.newCount} className="text-thinking-text" />
                        <Count value={row.learningCount} className="text-reading-text" />
                        <Count value={row.dueCount} className="text-mastered-text" />
                      </button>
                      <Popover
                        align="end"
                        label={t('flash.deckMenuAria', { name: row.label })}
                        panelClassName="!w-[15rem] !p-1.5"
                        trigger={(props) => (
                          <button
                            type="button"
                            {...props}
                            aria-label={t('flash.deckMenuAria', { name: row.label })}
                            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-[10px] text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
                          >
                            <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
                          </button>
                        )}
                      >
                        {(close) => (
                          <div className="flex flex-col">
                            <button
                              type="button"
                              className={MENU_ITEM}
                              onClick={() => {
                                close();
                                openEditor({
                                  deckId: deck?.deckId,
                                  deckName: deck ? undefined : row.name,
                                  deckSection: row.section,
                                  cardType: 'basic',
                                  front: '',
                                  back: '',
                                  extra: '',
                                  tags: [],
                                });
                              }}
                            >
                              {t('flash.addCardToDeck')}
                            </button>
                            {deck && deck.canEdit !== false && (
                              <>
                                <button
                                  type="button"
                                  className={MENU_ITEM}
                                  onClick={() => {
                                    close();
                                    openSettings(deck);
                                  }}
                                >
                                  {t('flash.deckSettings')}
                                </button>
                                <button
                                  type="button"
                                  className={`${MENU_ITEM} !text-repair-text`}
                                  onClick={() => {
                                    close();
                                    setDeleteTarget(deck);
                                  }}
                                >
                                  {t('flash.deleteDeck')}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </Popover>
                    </li>
                  );
                })}
              </ul>
            </div>
          </Collapsible>
        </section>
      )}

      {stats && decks && decks.length > 0 && <FlashcardStatsPanel stats={stats} />}

      <CardEditorSheet
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        draft={editorDraft}
        decks={decks ?? undefined}
        onSaved={handleSaved}
      />

      <ConfirmDialog
        open={settings !== null}
        onClose={() => !settingsBusy && setSettings(null)}
        onConfirm={() => void saveSettings()}
        title={t('flash.deckSettingsTitle')}
        confirmLabel={t('flash.save')}
        cancelLabel={t('flash.cancel')}
        busy={settingsBusy}
        confirmDisabled={!settings?.name.trim()}
      >
        {settings && (
          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="block font-sans-display text-[13px] font-semibold text-ink">{t('flash.deckName')}</span>
              <input
                type="text"
                value={settings.name}
                data-autofocus
                onChange={(e) => setSettings({ ...settings, name: e.target.value })}
                className="min-h-11 w-full rounded-[10px] border border-line-strong bg-white px-3 text-[15px] text-ink focus:border-ink focus:outline-none"
              />
              <span className="block text-[12.5px] text-ink-muted">{t('flash.deckNameHint')}</span>
            </label>
            <div className="grid grid-cols-3 gap-3">
              {(
                [
                  ['newPerDay', t('flash.deckNewPerDay'), 0, 999],
                  ['reviewPerDay', t('flash.deckReviewsPerDay'), 1, 9999],
                  ['retention', t('flash.deckRetention'), 70, 99],
                ] as const
              ).map(([key, label, min, max]) => (
                <label key={key} className="block space-y-1.5">
                  <span className="block font-sans-display text-[13px] font-semibold leading-[18px] text-ink">{label}</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={min}
                    max={max}
                    value={settings[key]}
                    onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                    className="min-h-11 w-full rounded-[10px] border border-line-strong bg-white px-3 text-[15px] tabular-nums text-ink focus:border-ink focus:outline-none"
                  />
                </label>
              ))}
            </div>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
        tone="danger"
        icon={<Trash2 className="h-4 w-4" />}
        title={t('flash.deleteDeckTitle', { name: deleteTarget ? deckLabel(deleteTarget.name) : '' })}
        description={t('flash.deleteDeckBody')}
        confirmLabel={t('flash.deleteDeck')}
        cancelLabel={t('flash.cancel')}
        busy={deleteBusy}
      />

      <Toast message={toast} onDismiss={() => setToast('')} />
    </main>
  );
}
