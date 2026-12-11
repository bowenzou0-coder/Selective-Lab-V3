import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ArrowLeft, Check, Flag, Loader2, MoreHorizontal, Undo2, X } from 'lucide-react';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import type { FlashcardFlagColor, FlashcardSpotCheckOutcome, FlashcardWithState } from '../../../shared/flashcards';
import type { FsrsRating } from '../../../shared/fsrs';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Popover } from '../ui/Popover';
import { Skeleton, SkeletonRegion } from '../ui/Skeleton';
import { Toast } from '../ui/Toast';
import { FormattedText, MathText } from '../FormattedText';
import { CardEditorSheet } from './CardEditorSheet';
import { CardFace } from './CardFace';
import {
  buildShuffledSpotCheck,
  countsAfterRating,
  countsRestored,
  countsWithout,
  deckLabel,
  localizeInterval,
  RATE_GUARD_MS,
  shouldRequeue,
  shouldTriggerSpotCheck,
  THINK_PAUSE_MS,
  type QueueCounts,
  type ShuffledSpotCheck,
  type ShuffledSpotCheckOption,
} from './flashcardUtils';

const QUEUE_LIMIT = 100;
const MAX_ANSWER_MS = 120_000;

interface UndoEntry {
  item: FlashcardWithState;
  counts: QueueCounts;
  /** Resolves to the server's review log id, or null if saving failed. */
  logId: Promise<string | null>;
}

interface PendingSpotCheck {
  item: FlashcardWithState;
  requestedRating: FsrsRating;
  durationMs: number;
  check: ShuffledSpotCheck;
  pickedKey: 'A' | 'B' | 'C' | 'D' | null;
  outcome: FlashcardSpotCheckOutcome | null;
}

const FLAG_SWATCHES: { value: FlashcardFlagColor; className: string }[] = [
  { value: 'red', className: 'bg-repair' },
  { value: 'orange', className: 'bg-reading' },
  { value: 'green', className: 'bg-mastered' },
  { value: 'blue', className: 'bg-thinking' },
];

const FLAG_TEXT: Record<Exclude<FlashcardFlagColor, 'none'>, string> = {
  red: 'text-repair',
  orange: 'text-reading',
  green: 'text-mastered',
  blue: 'text-thinking',
};

const FLAG_LABEL_KEY = {
  red: 'flash.flagRed',
  orange: 'flash.flagOrange',
  green: 'flash.flagGreen',
  blue: 'flash.flagBlue',
} as const;

const MENU_ITEM =
  'flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-3 text-left font-sans-display text-[14px] font-medium text-ink transition-tactile hover:bg-canvas';

function isTypingTarget(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  return Boolean(node && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)));
}

function modalOpen(): boolean {
  return Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
}

function Kbd({ children, onInk = false }: { children: string; onInk?: boolean }) {
  return (
    <kbd
      className={`hidden rounded-[5px] border px-1.5 py-px font-sans-text text-[11.5px] font-medium leading-4 md:inline-block ${
        onInk ? 'border-white/30 text-white/80' : 'border-line-strong text-ink-muted'
      }`}
    >
      {children}
    </kbd>
  );
}

/**
 * Quiet Review Room: full-viewport, no sidebar, no section colour. Ratings advance instantly while
 * the review saves in the background (one request at a time, so undo always follows its save).
 */
export function ReviewRoom({ deckId, onNavigate }: { deckId?: string; onNavigate: (path: string) => void }) {
  const { t, isZh } = useI18n();
  const [queue, setQueue] = useState<FlashcardWithState[] | null>(null);
  const [counts, setCounts] = useState<QueueCounts>({ new: 0, learning: 0, due: 0 });
  const [deckName, setDeckName] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [serverCanUndo, setServerCanUndo] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [toast, setToast] = useState('');
  const [refilling, setRefilling] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  /** Snapshot of the card being edited, so background saves never reset the open form. */
  const [editingItem, setEditingItem] = useState<FlashcardWithState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [revealReady, setRevealReady] = useState(false);
  const [rateReady, setRateReady] = useState(false);
  const [pendingCheck, setPendingCheck] = useState<PendingSpotCheck | null>(null);

  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  const shownAtRef = useRef(Date.now());
  const triedRefillRef = useRef(false);
  const uncheckedGoodRef = useRef(0);
  const passTimerRef = useRef<number | null>(null);
  const failedSavedCardRef = useRef<FlashcardWithState | null>(null);

  const current = queue?.[0] ?? null;
  const currentKey = current ? `${current.card.cardId}:${current.state.reps}:${current.state.dueAtIso}` : '';

  /** Run server writes one after another so a review always lands before its undo. */
  const enqueue = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = chainRef.current.then(work, work);
    chainRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const loadQueue = useCallback(async () => {
    const res = await api.getFlashcardQueue(deckId, QUEUE_LIMIT);
    setQueue(res.items);
    setCounts({ new: res.counts.new, learning: res.counts.learning, due: res.counts.due });
    setServerCanUndo(res.canUndo);
    if (res.deck) setDeckName(res.deck.name);
    setRevealed(false);
    triedRefillRef.current = false;
    return res;
  }, [deckId]);

  useEffect(() => {
    loadQueue().catch((err: unknown) =>
      setLoadError(err instanceof Error && err.message ? err.message : t('flash.loadError'))
    );
  }, [loadQueue, t]);

  // Reset the answer timer and think-first pause whenever a new card reaches the front.
  useEffect(() => {
    shownAtRef.current = Date.now();
    setRevealReady(false);
    setRateReady(false);
    if (!currentKey) return;
    const timer = window.setTimeout(() => setRevealReady(true), THINK_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [currentKey]);

  // Brief guard after reveal so double-tapping "Show answer" never accidentally fires Good.
  useEffect(() => {
    if (!revealed) {
      setRateReady(false);
      return;
    }
    const timer = window.setTimeout(() => setRateReady(true), RATE_GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  useEffect(() => {
    return () => {
      if (passTimerRef.current !== null) window.clearTimeout(passTimerRef.current);
    };
  }, []);

  // Empty queue: wait for pending saves, then ask the server once for anything newly due.
  useEffect(() => {
    if (!queue || queue.length > 0 || triedRefillRef.current) return;
    triedRefillRef.current = true;
    setRefilling(true);
    void chainRef.current
      .then(() => api.getFlashcardQueue(deckId, QUEUE_LIMIT))
      .then((res) => {
        if (res.items.length > 0) {
          setQueue(res.items);
          setCounts({ new: res.counts.new, learning: res.counts.learning, due: res.counts.due });
          triedRefillRef.current = false;
        }
        setServerCanUndo(res.canUndo);
      })
      .catch(() => undefined)
      .finally(() => setRefilling(false));
  }, [queue, deckId]);

  const replaceCard = useCallback((item: FlashcardWithState) => {
    setQueue((prev) =>
      prev?.map((q) =>
        q.card.cardId === item.card.cardId ? { ...item, previews: item.previews ?? q.previews } : q
      ) ?? prev
    );
  }, []);

  const commitRating = useCallback(
    (
      item: FlashcardWithState,
      rating: FsrsRating,
      durationMs: number,
      meta?: { spotCheck?: FlashcardSpotCheckOutcome; requestedRating?: FsrsRating; allowUndo?: boolean }
    ) => {
      if (!queue) return;
      const requeue = shouldRequeue(item, rating);
      const countsBefore = counts;

      setQueue([...queue.slice(1), ...(requeue ? [item] : [])]);
      setCounts(countsAfterRating(counts, item, requeue));
      setRevealed(false);
      setReviewed((n) => n + 1);
      setSaveError('');

      const saved = enqueue(() =>
        api.submitFlashcardReview({
          cardId: item.card.cardId,
          rating,
          durationMs,
          ...(meta?.spotCheck ? { spotCheck: meta.spotCheck } : {}),
          ...(meta?.requestedRating ? { requestedRating: meta.requestedRating } : {}),
        })
      );

      let entry: UndoEntry | null = null;
      if (meta?.allowUndo !== false) {
        entry = {
          item,
          counts: countsBefore,
          logId: saved.then(
            (res) => res.logId,
            () => null
          ),
        };
        setUndoStack((stack) => [...stack, entry!]);
      }

      saved
        .then((res) => {
          if (res.autoSuspended) {
            setQueue((prev) => prev?.filter((q) => q.card.cardId !== item.card.cardId) ?? prev);
            setToast(t('flash.toastLeechSuspended'));
          } else {
            replaceCard(res.card);
            if (res.becameLeech) setToast(t('flash.toastLeech'));
          }
        })
        .catch(() => {
          // Put the card back in front so nothing is silently lost.
          if (entry) setUndoStack((stack) => stack.filter((e) => e !== entry));
          setQueue((prev) => [item, ...(prev?.filter((q) => q.card.cardId !== item.card.cardId) ?? [])]);
          setCounts((c) => countsRestored(c, item, requeue));
          setReviewed((n) => Math.max(0, n - 1));
          setRevealed(false);
          setSaveError(t('flash.reviewSaveError'));
        });
    },
    [queue, counts, enqueue, replaceCard, t]
  );

  const rate = useCallback(
    (rating: FsrsRating) => {
      if (!current || !revealed || !rateReady || !queue || pendingCheck) return;
      const durationMs = Math.min(MAX_ANSWER_MS, Math.max(0, Date.now() - shownAtRef.current));
      if (
        current.card.check &&
        shouldTriggerSpotCheck({
          item: current,
          rating,
          uncheckedGoodCount: uncheckedGoodRef.current,
        })
      ) {
        uncheckedGoodRef.current = 0;
        failedSavedCardRef.current = null;
        setPendingCheck({
          item: current,
          requestedRating: rating,
          durationMs,
          check: buildShuffledSpotCheck(current.card.check),
          pickedKey: null,
          outcome: null,
        });
        return;
      }
      if (rating === 3) uncheckedGoodRef.current += 1;
      commitRating(current, rating, durationMs);
    },
    [current, revealed, rateReady, queue, pendingCheck, commitRating]
  );

  const advanceAfterSpotCheck = useCallback(() => {
    if (!pendingCheck || !pendingCheck.outcome) return;
    if (passTimerRef.current !== null) {
      window.clearTimeout(passTimerRef.current);
      passTimerRef.current = null;
    }
    const checkState = pendingCheck;
    setPendingCheck(null);
    if (checkState.outcome === 'passed') {
      commitRating(checkState.item, checkState.requestedRating, checkState.durationMs, {
        spotCheck: 'passed',
        requestedRating: checkState.requestedRating,
        allowUndo: true,
      });
      return;
    }
    // Failed check was already persisted as Again (1) immediately upon wrong pick.
    const nextItem = failedSavedCardRef.current ?? checkState.item;
    failedSavedCardRef.current = null;
    setQueue((prev) => (prev ? [...prev.slice(1), nextItem] : prev));
    setCounts((c) => countsAfterRating(c, checkState.item, true));
    setRevealed(false);
    setReviewed((n) => n + 1);
  }, [pendingCheck, commitRating]);

  const pickSpotCheckOption = useCallback(
    (opt: ShuffledSpotCheckOption) => {
      if (!pendingCheck || pendingCheck.pickedKey !== null) return;
      if (opt.isCorrect) {
        const nextCheck: PendingSpotCheck = { ...pendingCheck, pickedKey: opt.key, outcome: 'passed' };
        setPendingCheck(nextCheck);
        passTimerRef.current = window.setTimeout(() => {
          passTimerRef.current = null;
          setPendingCheck(null);
          commitRating(nextCheck.item, nextCheck.requestedRating, nextCheck.durationMs, {
            spotCheck: 'passed',
            requestedRating: nextCheck.requestedRating,
            allowUndo: true,
          });
        }, 550);
        return;
      }
      // Wrong answer: persist rating 1 (Again) immediately so refreshing/backing out cannot bypass it.
      setPendingCheck({ ...pendingCheck, pickedKey: opt.key, outcome: 'failed' });
      setSaveError('');
      enqueue(() =>
        api.submitFlashcardReview({
          cardId: pendingCheck.item.card.cardId,
          rating: 1,
          durationMs: pendingCheck.durationMs,
          spotCheck: 'failed',
          requestedRating: pendingCheck.requestedRating,
        })
      )
        .then((res) => {
          failedSavedCardRef.current = res.card;
          if (res.autoSuspended) {
            setQueue((prev) => prev?.filter((q) => q.card.cardId !== pendingCheck.item.card.cardId) ?? prev);
            setToast(t('flash.toastLeechSuspended'));
          } else {
            replaceCard(res.card);
            if (res.becameLeech) setToast(t('flash.toastLeech'));
          }
        })
        .catch(() => {
          setSaveError(t('flash.reviewSaveError'));
        });
    },
    [pendingCheck, commitRating, enqueue, replaceCard, t]
  );

  const canUndo = undoStack.length > 0 || serverCanUndo;

  const undo = useCallback(async () => {
    if (undoing) return;
    const entry = undoStack[undoStack.length - 1];
    if (entry) {
      setUndoStack((stack) => stack.slice(0, -1));
      setQueue((prev) => [entry.item, ...(prev?.filter((q) => q.card.cardId !== entry.item.card.cardId) ?? [])]);
      setCounts(entry.counts);
      setReviewed((n) => Math.max(0, n - 1));
      setRevealed(false);
      triedRefillRef.current = false;
      try {
        const res = await enqueue(async () => {
          const logId = await entry.logId;
          return logId ? api.undoFlashcardReview(logId) : null;
        });
        if (res?.restoredCard) replaceCard(res.restoredCard);
      } catch {
        setSaveError(t('flash.undoError'));
      }
      return;
    }
    if (!serverCanUndo) return;
    // Nothing local to undo: step back the last review saved on the server (e.g. an earlier visit).
    setUndoing(true);
    try {
      await enqueue(() => api.undoFlashcardReview());
      await loadQueue();
    } catch {
      setSaveError(t('flash.undoError'));
    } finally {
      setUndoing(false);
    }
  }, [undoing, undoStack, serverCanUndo, enqueue, replaceCard, loadQueue, t]);

  /** Bury, suspend or delete: drop every copy of the card from the session, then persist. */
  const removeCurrent = useCallback(
    (action: 'bury' | 'suspend' | 'delete') => {
      if (!current) return;
      const item = current;
      setMenuOpen(false);
      setQueue((prev) => prev?.filter((q) => q.card.cardId !== item.card.cardId) ?? prev);
      setCounts((c) => countsWithout(c, item));
      setRevealed(false);
      setSaveError('');
      const write: () => Promise<unknown> =
        action === 'delete'
          ? () => api.deleteFlashcard(item.card.cardId)
          : () => api.updateFlashcard(item.card.cardId, action === 'bury' ? { buryForToday: true } : { suspended: true });
      enqueue(write)
        .then(() =>
          setToast(
            action === 'bury' ? t('flash.toastBuried') : action === 'suspend' ? t('flash.toastSuspended') : t('flash.toastDeleted')
          )
        )
        .catch(() => {
          setQueue((prev) => [item, ...(prev ?? [])]);
          setCounts((c) => countsRestored(c, item, false));
          setSaveError(t('flash.actionError'));
        });
    },
    [current, enqueue, t]
  );

  const setFlag = useCallback(
    (flagColor: FlashcardFlagColor) => {
      if (!current) return;
      const item = current;
      replaceCard({ ...item, card: { ...item.card, flagColor } });
      enqueue(() => api.updateFlashcard(item.card.cardId, { flagColor })).catch(() => {
        replaceCard(item);
        setSaveError(t('flash.actionError'));
      });
    },
    [current, enqueue, replaceCard, t]
  );

  // Keyboard: Space/Enter reveal, 1–4 rate, Z or Cmd/Ctrl+Z undo, E edit, B bury, S suspend.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || isTypingTarget(e.target) || modalOpen()) return;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undo();
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      const onButton = (e.target as HTMLElement | null)?.closest?.('button, a, [role="button"]');
      if (pendingCheck) {
        if (pendingCheck.pickedKey === null) {
          const idx = ['a', 'b', 'c', 'd'].indexOf(key);
          const numIdx = ['1', '2', '3', '4'].indexOf(key);
          const pickIdx = idx >= 0 ? idx : numIdx;
          if (pickIdx >= 0 && pendingCheck.check.options[pickIdx]) {
            e.preventDefault();
            pickSpotCheckOption(pendingCheck.check.options[pickIdx]);
          }
        } else if ((key === ' ' || key === 'enter') && !onButton) {
          e.preventDefault();
          advanceAfterSpotCheck();
        }
        return;
      }
      if ((key === ' ' || key === 'enter') && !onButton) {
        if (current && !revealed && revealReady) {
          e.preventDefault();
          setRevealed(true);
        }
        return;
      }
      if (/^[1-4]$/.test(key) && revealed && rateReady) {
        e.preventDefault();
        rate(Number(key) as FsrsRating);
        return;
      }
      if (key === 'z') {
        e.preventDefault();
        void undo();
      } else if (key === 'e' && current && current.canEdit !== false) {
        e.preventDefault();
        setMenuOpen(false);
        setEditingItem(current);
        setEditorOpen(true);
      } else if (key === 'b' && current) {
        e.preventDefault();
        removeCurrent('bury');
      } else if (key === 's' && current) {
        e.preventDefault();
        removeCurrent('suspend');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, revealed, revealReady, rateReady, pendingCheck, pickSpotCheckOption, advanceAfterSpotCheck, rate, undo, removeCurrent]);

  const handleStageClick = (e: MouseEvent<HTMLDivElement>) => {
    if (revealed || !revealReady || !current || pendingCheck) return;
    if ((e.target as HTMLElement).closest('button, a, input, textarea, [role="button"]')) return;
    if (window.getSelection()?.toString()) return;
    setRevealed(true);
  };

  const remaining = queue?.length ?? 0;
  const progressPct = reviewed + remaining > 0 ? Math.round((reviewed / (reviewed + remaining)) * 100) : 0;
  const title = deckName ? deckLabel(deckName) : deckId ? '' : t('flash.allDecks');
  const flagColor = current?.card.flagColor ?? 'none';

  const ratingButtons = useMemo(
    () =>
      [
        { rating: 1 as const, label: t('flash.rateAgain'), className: 'border border-line-strong bg-white text-repair-text hover:bg-canvas' },
        { rating: 2 as const, label: t('flash.rateHard'), className: 'border border-line-strong bg-white text-ink-soft hover:bg-canvas' },
        { rating: 3 as const, label: t('flash.rateGood'), className: 'bg-ink text-white hover:bg-ink-hover' },
        { rating: 4 as const, label: t('flash.rateEasy'), className: 'border border-line-strong bg-white text-mastered-text hover:bg-canvas' },
      ],
    [t]
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink">
      {/* 60px header */}
      <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-line bg-white px-3 sm:px-5">
        <button
          type="button"
          onClick={() => onNavigate('/flashcards')}
          className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 font-sans-display text-[14px] font-semibold text-ink-soft transition-tactile hover:bg-stone hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">{t('flash.backToDecks')}</span>
        </button>
        <span aria-hidden="true" className="hidden h-5 w-px bg-line sm:block" />
        <h1 className="min-w-0 flex-1 truncate font-sans-display text-[16px] font-semibold text-ink">{title}</h1>

        <dl className="flex shrink-0 items-center gap-3 font-sans-display text-[13px] sm:gap-4" aria-live="polite">
          {(
            [
              [t('flash.countNew'), counts.new, 'text-thinking-text'],
              [t('flash.countLearning'), counts.learning, 'text-reading-text'],
              [t('flash.countDue'), counts.due, 'text-mastered-text'],
            ] as const
          ).map(([label, value, tone]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="hidden text-ink-muted md:block">{label}</dt>
              <dd className={`text-[15px] font-semibold tabular-nums ${value > 0 ? tone : 'text-ink-muted'}`}>
                <span className="sr-only md:hidden">{label} </span>
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void undo()}
            disabled={!canUndo || undoing || Boolean(pendingCheck)}
            aria-keyshortcuts="Z Meta+Z Control+Z"
            title={`${t('flash.undo')} (Z)`}
            className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 font-sans-display text-[14px] font-semibold text-ink-soft transition-tactile hover:bg-stone hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
          >
            {undoing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />}
            <span className="hidden sm:inline">{t('flash.undo')}</span>
          </button>
          <Popover
            align="end"
            label={t('flash.cardMenu')}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            panelClassName="!w-[16rem] !p-1.5"
            trigger={(props) => (
              <button
                type="button"
                {...props}
                disabled={!current}
                aria-label={t('flash.cardMenu')}
                className="grid size-11 cursor-pointer place-items-center rounded-[10px] text-ink-soft transition-tactile hover:bg-stone hover:text-ink disabled:opacity-40"
              >
                <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
          >
            {(close) => (
              <div className="flex flex-col">
                {current?.canEdit !== false && (
                  <button type="button" className={MENU_ITEM} onClick={() => { close(); setEditingItem(current); setEditorOpen(true); }}>
                    {t('flash.editCard')}
                    <Kbd>E</Kbd>
                  </button>
                )}
                <button type="button" className={MENU_ITEM} onClick={() => { close(); removeCurrent('bury'); }}>
                  {t('flash.buryCard')}
                  <Kbd>B</Kbd>
                </button>
                <button type="button" className={MENU_ITEM} onClick={() => { close(); removeCurrent('suspend'); }}>
                  {t('flash.suspendCard')}
                  <Kbd>S</Kbd>
                </button>
                <div className="my-1 h-px bg-line" aria-hidden="true" />
                <div role="group" aria-label={t('flash.flagGroup')} className="flex items-center gap-1 px-1.5 py-1">
                  {FLAG_SWATCHES.map((swatch) => {
                    const on = flagColor === swatch.value;
                    return (
                      <button
                        key={swatch.value}
                        type="button"
                        aria-pressed={on}
                        aria-label={t(FLAG_LABEL_KEY[swatch.value as keyof typeof FLAG_LABEL_KEY])}
                        onClick={() => setFlag(on ? 'none' : swatch.value)}
                        className="grid size-11 cursor-pointer place-items-center rounded-[10px] transition-tactile hover:bg-canvas"
                      >
                        <span
                          className={`grid h-6 w-6 place-items-center rounded-full ${swatch.className} ${
                            on ? 'shadow-[0_0_0_2px_#fff,0_0_0_3.5px_var(--text-primary)]' : ''
                          }`}
                        >
                          {on && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {current?.canEdit !== false && (
                  <>
                    <div className="my-1 h-px bg-line" aria-hidden="true" />
                    <button
                      type="button"
                      className={`${MENU_ITEM} !text-repair-text`}
                      onClick={() => {
                        close();
                        setConfirmDelete(true);
                      }}
                    >
                      {t('flash.deleteCard')}
                    </button>
                  </>
                )}
              </div>
            )}
          </Popover>
        </div>
      </header>

      {/* 6px read-only progress strip */}
      <div
        role="progressbar"
        aria-label={t('flash.progressAria')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPct}
        className="h-1.5 shrink-0 bg-track"
      >
        <div
          className="h-full bg-ink transition-[width] duration-200 ease-[var(--ease-move)] motion-reduce:transition-none"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {saveError && (
        <div role="alert" className="shrink-0 border-b border-repair-text/20 bg-repair-bg px-5 py-2 text-center text-[13px] font-medium text-repair-text">
          {saveError}
        </div>
      )}

      {/* Card stage: top-anchored while studying so revealing answers and diagrams never shifts the prompt upward. */}
      <div
        className={`flex min-h-0 flex-1 justify-center px-4 sm:px-6 ${
          !loadError && (queue === null || pendingCheck || current)
            ? 'items-start pt-5 pb-4 sm:pt-10 md:pt-14'
            : 'items-center py-4'
        }`}
        onClick={handleStageClick}
      >
        {loadError ? (
          <div className="max-w-md text-center" role="alert">
            <p className="text-[15px] text-ink-soft">{loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoadError('');
                loadQueue().catch((err: unknown) =>
                  setLoadError(err instanceof Error && err.message ? err.message : t('flash.loadError'))
                );
              }}
              className="mt-4 min-h-11 cursor-pointer rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-tactile hover:bg-canvas"
            >
              {t('flash.retry')}
            </button>
          </div>
        ) : queue === null ? (
          <SkeletonRegion label={t('flash.loading')} className="w-full max-w-[760px]">
            <div className="space-y-3 rounded-[20px] border border-line bg-white p-8 md:p-10">
              <Skeleton className="h-5 w-3/4 rounded-[6px]" />
              <Skeleton className="h-5 w-1/2 rounded-[6px]" />
            </div>
          </SkeletonRegion>
        ) : pendingCheck ? (
          <section
            aria-labelledby="flash-quick-check-title"
            className="max-h-full w-full max-w-[760px] overflow-y-auto overscroll-contain rounded-[20px] border border-line bg-white p-6 sm:p-8 md:p-9"
          >
            <h2 id="flash-quick-check-title" className="font-sans-display text-[15px] font-semibold text-ink">
              {t('flash.quickCheckTitle')}
            </h2>
            <div className="mt-4">
              <FormattedText text={pendingCheck.check.prompt} />
            </div>
            <div role="group" aria-label={t('flash.quickCheckOptionsAria')} className="mt-5 space-y-2.5">
              {pendingCheck.check.options.map((opt) => {
                const answered = pendingCheck.pickedKey !== null;
                const isPicked = pendingCheck.pickedKey === opt.key;
                const showCorrect = answered && opt.isCorrect;
                const showWrong = answered && isPicked && !opt.isCorrect;
                const rowClass = showCorrect
                  ? 'border-mastered bg-mastered-bg text-mastered-text'
                  : showWrong
                    ? 'border-repair bg-repair-bg text-repair-text'
                    : answered
                      ? 'border-line bg-white text-ink-muted opacity-65'
                      : 'border-line-strong bg-white text-ink hover:border-ink hover:bg-canvas/70';
                const discClass = showCorrect
                  ? 'bg-mastered text-white'
                  : showWrong
                    ? 'bg-repair text-white'
                    : 'bg-shell text-ink';
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={answered}
                    onClick={() => pickSpotCheckOption(opt)}
                    className={`flex min-h-[52px] w-full cursor-pointer items-center gap-3.5 rounded-[12px] border px-4 py-3 text-left font-sans-text text-[16px] leading-[23px] transition-tactile disabled:cursor-default ${rowClass}`}
                  >
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full font-sans-display text-[13px] font-semibold ${discClass}`}>
                      {showCorrect ? (
                        <Check className="h-3.5 w-3.5" strokeWidth={2.8} aria-hidden="true" />
                      ) : showWrong ? (
                        <X className="h-3.5 w-3.5" strokeWidth={2.8} aria-hidden="true" />
                      ) : (
                        opt.key
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <MathText text={opt.text} />
                    </span>
                  </button>
                );
              })}
            </div>
            {pendingCheck.outcome === 'passed' && (
              <p role="status" className="mt-4 font-sans-display text-[14px] font-semibold text-mastered-text">
                {t('flash.quickCheckPass')}
              </p>
            )}
            {pendingCheck.outcome === 'failed' && (
              <div role="status" className="mt-4 rounded-[12px] bg-repair-bg px-4 py-3 text-[14px] leading-[21px] text-repair-text">
                <p className="font-sans-display font-semibold">{t('flash.quickCheckFail')}</p>
                {pendingCheck.check.explanation && (
                  <p className="mt-1 text-ink-soft">
                    <MathText text={pendingCheck.check.explanation} />
                  </p>
                )}
              </div>
            )}
          </section>
        ) : current ? (
          <article
            key={currentKey}
            aria-label={t('flash.cardAria')}
            className={`relative max-h-full w-full max-w-[760px] overflow-y-auto overscroll-contain rounded-[20px] border border-line bg-white p-8 md:p-10 ${
              revealed || !revealReady ? '' : 'cursor-pointer'
            }`}
          >
            {flagColor !== 'none' && (
              <Flag
                role="img"
                className={`absolute right-4 top-4 h-4 w-4 fill-current ${FLAG_TEXT[flagColor]}`}
                aria-label={t('flash.flagged')}
              />
            )}
            <CardFace card={current.card} revealed={revealed} />
          </article>
        ) : refilling ? (
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-label={t('flash.loading')} />
        ) : (
          <section className="w-full max-w-[520px] rounded-[20px] border border-line bg-white px-8 py-10 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-mastered-bg text-mastered-text" aria-hidden="true">
              <Check className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <h2 className="mt-4 font-serif-display text-[30px] leading-[36px] text-ink">
              {reviewed > 0 ? t('flash.doneTitle') : t('flash.caughtUpTitle')}
            </h2>
            <p className="mt-2 text-[15px] leading-[23px] text-ink-soft">
              {reviewed > 0
                ? t(reviewed === 1 ? 'flash.doneBodyOne' : 'flash.doneBodyMany', { count: reviewed })
                : t('flash.caughtUpBody')}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/flashcards')}
              className="mt-6 inline-flex min-h-11 cursor-pointer items-center rounded-[10px] bg-ink px-5 font-sans-display text-[14px] font-semibold text-white transition-tactile hover:bg-ink-hover"
            >
              {t('flash.backToDecks')}
            </button>
          </section>
        )}
      </div>

      {/* Bottom dock */}
      {current && !loadError && (
        <footer className="shrink-0 border-t border-line bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
          <div className="mx-auto w-full max-w-[760px]">
            {pendingCheck ? (
              pendingCheck.outcome ? (
                <button
                  type="button"
                  onClick={advanceAfterSpotCheck}
                  className="flex h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-[12px] bg-ink font-sans-display text-[16px] font-semibold text-white transition-tactile hover:bg-ink-hover"
                >
                  {t('flash.quickCheckContinue')}
                  <Kbd onInk>{t('flash.keySpace')}</Kbd>
                </button>
              ) : (
                <div className="flex h-14 items-center justify-center text-[14px] text-ink-muted">
                  {t('flash.quickCheckSubtitle')}
                </div>
              )
            ) : revealed ? (
              <div className="grid grid-cols-4 gap-2 sm:gap-3" role="group" aria-label={t('flash.rateGroup')}>
                {ratingButtons.map(({ rating, label, className }) => {
                  const preview = current.previews?.[rating]?.intervalLabel;
                  const interval = preview ? localizeInterval(preview, isZh) : '';
                  return (
                    <button
                      key={rating}
                      type="button"
                      disabled={!rateReady}
                      onClick={() => rate(rating)}
                      aria-keyshortcuts={String(rating)}
                      aria-label={interval ? t('flash.rateAria', { label, interval }) : label}
                      className={`flex h-14 cursor-pointer flex-col items-center justify-center rounded-[12px] font-sans-display transition-tactile disabled:cursor-default disabled:opacity-55 ${className}`}
                    >
                      <span className={`text-[12px] leading-4 tabular-nums ${rating === 3 ? 'text-white/75' : 'text-ink-muted'}`}>
                        {interval || ' '}
                      </span>
                      <span className="flex items-center gap-1.5 text-[15px] font-semibold leading-5">
                        {label}
                        <Kbd onInk={rating === 3}>{String(rating)}</Kbd>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                disabled={!revealReady}
                onClick={() => setRevealed(true)}
                aria-keyshortcuts="Space Enter"
                className="flex h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-[12px] bg-ink font-sans-display text-[16px] font-semibold text-white transition-tactile hover:bg-ink-hover disabled:cursor-default disabled:opacity-55"
              >
                {t('flash.showAnswer')}
                <Kbd onInk>{t('flash.keySpace')}</Kbd>
              </button>
            )}
          </div>
        </footer>
      )}

      {editingItem && (
        <CardEditorSheet
          open={editorOpen}
          onClose={() => setEditorOpen(false)}
          editing={editingItem}
          onSaved={(item) => {
            replaceCard(item);
            setToast(t('flash.toastCardSaved'));
          }}
        />
      )}

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          removeCurrent('delete');
        }}
        tone="danger"
        title={t('flash.deleteCardTitle')}
        description={t('flash.deleteCardBody')}
        confirmLabel={t('flash.deleteCard')}
        cancelLabel={t('flash.cancel')}
      />

      <Toast message={toast} onDismiss={() => setToast('')} tone="info" />
    </div>
  );
}
