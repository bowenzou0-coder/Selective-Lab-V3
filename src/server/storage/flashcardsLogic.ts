import { createInitialFsrsState, previewFsrsRatings, type FsrsMemoryState } from '../../shared/fsrs.ts';
import {
  DEFAULT_FLASHCARD_DECK_CONFIG,
  DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT,
  SHARED_FLASHCARD_OWNER_ID,
  clampFlashcardsDailyNewLimit,
  type FlashcardCardRecord,
  type FlashcardDeckRecord,
  type FlashcardDeckSummary,
  type FlashcardFlagColor,
  type FlashcardForecastDay,
  type FlashcardHeatmapDay,
  type FlashcardQueueResponse,
  type FlashcardReviewLogRecord,
  type FlashcardSection,
  type FlashcardStateRecord,
  type FlashcardStatsResponse,
  type FlashcardWithState,
} from '../../shared/flashcards.ts';

import { getSydneyDateString as localDayKey, SYDNEY_TIME_ZONE as SYDNEY_TZ } from '../../shared/sydneyDate.ts';
export { localDayKey };

const MS_PER_DAY = 86_400_000;
const weekday = new Intl.DateTimeFormat('en-AU', { timeZone: SYDNEY_TZ, weekday: 'short' });

export function isBuried(card: FlashcardCardRecord, nowMs: number): boolean {
  if (!card.buriedUntilIso) return false;
  const untilMs = Date.parse(card.buriedUntilIso);
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

export function getOrCreateStateRecord(
  card: FlashcardCardRecord,
  stateMap: ReadonlyMap<string, FlashcardStateRecord>,
  nowIso: string
): FlashcardStateRecord {
  const existing = stateMap.get(card.cardId);
  if (existing) return existing;
  return {
    ...createInitialFsrsState(nowIso),
    cardId: card.cardId,
    ownerId: card.ownerId,
    updatedAtIso: card.createdAtIso || nowIso,
  };
}

export function applyUserStateOverlay(
  card: FlashcardCardRecord,
  state?: FlashcardStateRecord
): FlashcardCardRecord {
  if (!state || card.ownerId !== SHARED_FLASHCARD_OWNER_ID) return card;
  const suspended = state.suspended !== undefined ? state.suspended : card.suspended;
  const buriedUntilIso = state.buriedUntilIso !== undefined ? state.buriedUntilIso : card.buriedUntilIso;
  const flagColor = state.flagColor !== undefined ? state.flagColor : card.flagColor;
  if (suspended === card.suspended && buriedUntilIso === card.buriedUntilIso && flagColor === card.flagColor) {
    return card;
  }
  return { ...card, suspended, buriedUntilIso, flagColor };
}

/**
 * Merges the global curated pool (`__shared__`) with a viewer's personal decks/cards,
 * overlaying per-user suspension/bury/flag state onto shared cards without mutating them.
 */
export function mergeVisibleFlashcards(input: {
  decks: readonly FlashcardDeckRecord[];
  cards: readonly FlashcardCardRecord[];
  statesByCardId: ReadonlyMap<string, FlashcardStateRecord>;
  viewerId: string;
}): {
  decks: FlashcardDeckRecord[];
  cards: FlashcardCardRecord[];
  statesByCardId: ReadonlyMap<string, FlashcardStateRecord>;
} {
  const { statesByCardId, viewerId } = input;
  const deckMap = new Map<string, FlashcardDeckRecord>();
  for (const d of input.decks) {
    if (d.ownerId === SHARED_FLASHCARD_OWNER_ID) deckMap.set(d.deckId, d);
  }
  for (const d of input.decks) {
    if (d.ownerId === viewerId) deckMap.set(d.deckId, d);
  }
  const decks = Array.from(deckMap.values()).sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
  );

  const cardMap = new Map<string, FlashcardCardRecord>();
  for (const c of input.cards) {
    if (c.ownerId === SHARED_FLASHCARD_OWNER_ID) {
      cardMap.set(c.cardId, applyUserStateOverlay(c, statesByCardId.get(c.cardId)));
    }
  }
  for (const c of input.cards) {
    if (c.ownerId === viewerId) cardMap.set(c.cardId, c);
  }
  const cards = Array.from(cardMap.values()).sort(
    (a, b) => (Date.parse(b.updatedAtIso) || 0) - (Date.parse(a.updatedAtIso) || 0) || a.cardId.localeCompare(b.cardId)
  );

  return { decks, cards, statesByCardId };
}

export function isCardLeech(state: FsrsMemoryState, deck?: FlashcardDeckRecord): boolean {
  const threshold = deck?.config?.leechThreshold ?? DEFAULT_FLASHCARD_DECK_CONFIG.leechThreshold;
  return state.lapses >= threshold;
}

/** True if `deckName` is `parentName` or a nested child (`Parent::Child`). */
export function deckMatchesScope(deckName: string, scopeDeckName: string): boolean {
  return deckName === scopeDeckName || deckName.startsWith(`${scopeDeckName}::`);
}

export function buildDeckSummaries(
  decks: readonly FlashcardDeckRecord[],
  cards: readonly FlashcardCardRecord[],
  statesByCardId: ReadonlyMap<string, FlashcardStateRecord>,
  nowIso: string
): FlashcardDeckSummary[] {
  const nowMs = Date.parse(nowIso) || Date.now();
  const summaries = decks.filter((deck) => !deck.archived).map((deck) => ({
    ...deck, totalCards: 0, newCount: 0, learningCount: 0, dueCount: 0,
    suspendedCount: 0, leechCount: 0, masteredCount: 0,
  }));
  // Resolve each deck's parent chain once. A card contributes to its deck and every visible ancestor.
  const scopes = new Map(decks.map((deck) => [
    deck.deckId, { deck, targets: summaries.filter((s) => deckMatchesScope(deck.name, s.name)) },
  ]));
  for (const card of cards) {
    const scope = scopes.get(card.deckId);
    if (!scope) continue;
    const state = getOrCreateStateRecord(card, statesByCardId, nowIso);
    const leech = isCardLeech(state, scope.deck);
    const buried = isBuried(card, nowMs);
    for (const summary of scope.targets) {
      summary.totalCards++;
      if (leech) summary.leechCount++;
      if (card.suspended) {
        summary.suspendedCount++;
        continue;
      }
      if (state.state === 'review' && state.scheduledDays >= 21) summary.masteredCount++;
      if (buried) continue;
      if (state.state === 'new') summary.newCount++;
      else if (state.state === 'learning' || state.state === 'relearning') summary.learningCount++;
      else if (!(Date.parse(state.dueAtIso) > nowMs)) summary.dueCount++;
    }
  }
  return summaries.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

export function buildStudyQueue(input: {
  decks: readonly FlashcardDeckRecord[];
  cards: readonly FlashcardCardRecord[];
  statesByCardId: ReadonlyMap<string, FlashcardStateRecord>;
  todayLogs: readonly Pick<FlashcardReviewLogRecord, 'cardId' | 'stateBefore'>[];
  deckId?: string;
  limit?: number;
  nowIso: string;
  fsrsWeights?: readonly number[];
  dailyNewLimit?: number;
}): FlashcardQueueResponse {
  const { decks, cards, statesByCardId, todayLogs, deckId, nowIso, fsrsWeights } = input;
  const limit = Math.min(100, Math.max(1, input.limit ?? 40));
  const nowMs = Date.parse(nowIso) || Date.now();
  const deckById = new Map(decks.map((d) => [d.deckId, d]));
  const targetDeckSummary = deckId
    ? buildDeckSummaries(decks, cards, statesByCardId, nowIso).find((d) => d.deckId === deckId) ?? null
    : null;
  const targetDeckName = targetDeckSummary?.name ?? null;

  // Count how many new/review cards were already introduced/reviewed today in scope.
  // When opening a specific deck directly, count only logs inside that deck so hitting
  // the 5-card global cap on "Start today's session" never blocks extra deck study.
  const cardById = new Map(cards.map((c) => [c.cardId, c]));
  const newByDeckToday = new Map<string, number>();
  let newIntroducedToday = 0;
  let reviewsDoneToday = 0;
  for (const log of todayLogs) {
    const loggedCard = cardById.get(log.cardId);
    const loggedDeck = loggedCard ? deckById.get(loggedCard.deckId) : undefined;
    if (targetDeckName && (!loggedDeck || !deckMatchesScope(loggedDeck.name, targetDeckName))) continue;
    if (log.stateBefore === 'new') {
      newIntroducedToday++;
      if (loggedCard) {
        newByDeckToday.set(loggedCard.deckId, (newByDeckToday.get(loggedCard.deckId) ?? 0) + 1);
      }
    }
    if (log.stateBefore === 'review') reviewsDoneToday++;
  }

  const deckConfig = targetDeckSummary?.config ?? DEFAULT_FLASHCARD_DECK_CONFIG;
  // Today's all-decks session respects the user's adjustable daily new cap;
  // opening a specific deck/subdeck lets the learner study all new cards in it uncapped.
  const effectiveDailyNew = clampFlashcardsDailyNewLimit(input.dailyNewLimit, DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT);
  const remainingNewBudget = targetDeckSummary ? Number.MAX_SAFE_INTEGER : Math.max(0, effectiveDailyNew - newIntroducedToday);
  const remainingReviewBudget = Math.max(0, deckConfig.reviewPerDay - reviewsDoneToday);

  const learningDueNow: FlashcardWithState[] = [];
  const learningAhead: FlashcardWithState[] = [];
  const reviewDue: FlashcardWithState[] = [];
  const newCards: FlashcardWithState[] = [];

  for (const card of cards) {
    if (card.suspended || isBuried(card, nowMs)) continue;
    const cardDeck = deckById.get(card.deckId);
    if (!cardDeck || cardDeck.archived) continue;
    if (targetDeckName && !deckMatchesScope(cardDeck.name, targetDeckName)) continue;

    const state = getOrCreateStateRecord(card, statesByCardId, nowIso);
    const item: FlashcardWithState = {
      card,
      state,
      deckName: cardDeck.name,
      deckSection: cardDeck.section,
      isLeech: isCardLeech(state, cardDeck),
    };

    if (state.state === 'learning' || state.state === 'relearning') {
      const dueMs = Date.parse(state.dueAtIso);
      // Include learning cards due now or within the next 20 minutes (Anki's learn-ahead limit).
      if (!Number.isFinite(dueMs) || dueMs <= nowMs) {
        learningDueNow.push(item);
      } else if (dueMs <= nowMs + 20 * 60_000) {
        learningAhead.push(item);
      }
    } else if (state.state === 'review') {
      const dueMs = Date.parse(state.dueAtIso);
      if (!Number.isFinite(dueMs) || dueMs <= nowMs) {
        reviewDue.push(item);
      }
    } else {
      newCards.push(item);
    }
  }

  const byDueAsc = (a: FlashcardWithState, b: FlashcardWithState) =>
    (Date.parse(a.state.dueAtIso) || 0) - (Date.parse(b.state.dueAtIso) || 0);
  const byCreatedAsc = (a: FlashcardWithState, b: FlashcardWithState) =>
    (Date.parse(a.card.createdAtIso) || 0) - (Date.parse(b.card.createdAtIso) || 0) ||
    a.card.cardId.localeCompare(b.card.cardId);

  learningDueNow.sort(byDueAsc);
  learningAhead.sort(byDueAsc);
  reviewDue.sort(byDueAsc);
  newCards.sort(byCreatedAsc);

  const cappedReviews = reviewDue.slice(0, remainingReviewBudget);

  // When studying all decks ("Today's session"), round-robin new cards across sections
  // (MATH -> THINK -> READ -> WRIT -> GENERAL), alternating subdecks within each section,
  // so 5 new/day always gives a balanced spread without the student choosing a deck.
  let cappedNew: FlashcardWithState[];
  if (!deckId && remainingNewBudget > 0 && newCards.length > 0) {
    const SECTION_PRIORITY: FlashcardSection[] = ['MATH', 'THINK', 'READ', 'WRIT', 'GENERAL'];
    const byDeck = new Map<string, FlashcardWithState[]>();
    for (const item of newCards) {
      const list = byDeck.get(item.card.deckId);
      if (list) list.push(item);
      else byDeck.set(item.card.deckId, [item]);
    }
    const decksBySection = new Map<FlashcardSection, string[]>();
    for (const did of byDeck.keys()) {
      const sec = deckById.get(did)?.section ?? 'GENERAL';
      const list = decksBySection.get(sec);
      if (list) list.push(did);
      else decksBySection.set(sec, [did]);
    }
    for (const list of decksBySection.values()) {
      list.sort((a, b) => {
        const da = deckById.get(a);
        const db = deckById.get(b);
        return (da?.sortOrder ?? 0) - (db?.sortOrder ?? 0) || (da?.name ?? a).localeCompare(db?.name ?? b);
      });
    }
    const sectionCursor = new Map<FlashcardSection, number>();
    const takenByDeck = new Map<string, number>();
    const mixed: FlashcardWithState[] = [];
    let progressed = true;
    while (mixed.length < remainingNewBudget && progressed) {
      progressed = false;
      for (const sec of SECTION_PRIORITY) {
        if (mixed.length >= remainingNewBudget) break;
        const deckIds = decksBySection.get(sec);
        if (!deckIds || deckIds.length === 0) continue;
        const startIdx = sectionCursor.get(sec) ?? 0;
        for (let offset = 0; offset < deckIds.length; offset++) {
          const idx = (startIdx + offset) % deckIds.length;
          const did = deckIds[idx];
          const rawDeckCap = deckById.get(did)?.config.newPerDay ?? DEFAULT_FLASHCARD_DECK_CONFIG.newPerDay;
          const deckCap = Math.max(rawDeckCap, effectiveDailyNew);
          const alreadyToday = newByDeckToday.get(did) ?? 0;
          const taken = takenByDeck.get(did) ?? 0;
          if (alreadyToday + taken >= deckCap) continue;
          const bucket = byDeck.get(did);
          const next = bucket?.shift();
          if (!next) continue;
          mixed.push(next);
          takenByDeck.set(did, taken + 1);
          sectionCursor.set(sec, (idx + 1) % deckIds.length);
          progressed = true;
          break;
        }
      }
    }
    cappedNew = mixed;
  } else {
    cappedNew = newCards.slice(0, remainingNewBudget);
  }

  // Easy-first momentum: due learning -> due reviews (easier warm-up) -> new cards (hardest) -> learn-ahead.
  const ordered = [...learningDueNow, ...cappedReviews, ...cappedNew, ...learningAhead];
  const learningCount = learningDueNow.length + learningAhead.length;
  const bySection: Partial<Record<FlashcardSection, number>> = {};
  for (const item of ordered) {
    bySection[item.deckSection] = (bySection[item.deckSection] ?? 0) + 1;
  }

  return {
    deck: targetDeckSummary,
    counts: {
      new: cappedNew.length,
      learning: learningCount,
      due: cappedReviews.length,
      totalRemaining: ordered.length,
      bySection,
    },
    todayReviewed: todayLogs.length,
    // Preview four ratings only for the cards actually returned, after capping and ordering.
    items: ordered.slice(0, limit).map((item) => {
      const config = deckById.get(item.card.deckId)!.config;
      return { ...item, previews: previewFsrsRatings(item.state, nowMs, { ...config, weights: fsrsWeights }) };
    }),
    canUndo: todayLogs.length > 0,
    serverTimeIso: nowIso,
  };
}

/** One per-viewer snapshot serves the hub, including its activity charts and today's counts. */
export function buildFlashcardHub(input: Parameters<typeof buildFlashcardStats>[0] & { dailyNewLimit?: number }) {
  const { decks, cards, statesByCardId, logs, nowIso } = input;
  const today = localDayKey(nowIso);
  const since = Date.parse(nowIso) - 36 * 3600_000;
  const todayLogs = logs.filter((log) => Date.parse(log.reviewedAtIso) >= since && localDayKey(log.reviewedAtIso) === today);
  const dailyNewLimit = clampFlashcardsDailyNewLimit(input.dailyNewLimit, DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT);
  const { counts } = buildStudyQueue({ ...input, todayLogs, dailyNewLimit, limit: 1 });
  return {
    decks: buildDeckSummaries(decks, cards, statesByCardId, nowIso),
    stats: buildFlashcardStats(input),
    dailyNewLimit,
    todayQueue: { new: counts.new, learning: counts.learning, due: counts.due, total: counts.totalRemaining, bySection: counts.bySection ?? {} },
  };
}

export function filterAndPaginateFlashcards(input: {
  decks: readonly FlashcardDeckRecord[];
  cards: readonly FlashcardCardRecord[];
  statesByCardId: ReadonlyMap<string, FlashcardStateRecord>;
  params?: {
    deckId?: string;
    search?: string;
    tag?: string;
    state?: 'new' | 'learning' | 'review' | 'relearning' | 'suspended' | 'leech' | 'due';
    flagColor?: FlashcardFlagColor;
    page?: number;
    pageSize?: number;
  };
  nowIso: string;
}) {
  const { decks, cards, statesByCardId, params = {}, nowIso } = input;
  const nowMs = Date.parse(nowIso) || Date.now();
  const deckById = new Map(decks.map((d) => [d.deckId, d]));
  const scopeDeck = params.deckId ? deckById.get(params.deckId) : undefined;
  const needle = (params.search || '').trim().toLowerCase();
  const tagFilter = (params.tag || '').trim().toLowerCase();

  const tagSet = new Set<string>();
  const matched: FlashcardWithState[] = [];

  for (const card of cards) {
    for (const t of card.tags) tagSet.add(t);
    const cardDeck = deckById.get(card.deckId);
    if (!cardDeck) continue;
    if (scopeDeck && !deckMatchesScope(cardDeck.name, scopeDeck.name)) continue;

    const state = getOrCreateStateRecord(card, statesByCardId, nowIso);
    const leech = isCardLeech(state, cardDeck);

    if (params.flagColor && card.flagColor !== params.flagColor) continue;
    if (tagFilter && !card.tags.some((t) => t.toLowerCase() === tagFilter)) continue;

    if (params.state) {
      if (params.state === 'suspended' && !card.suspended) continue;
      if (params.state === 'leech' && !leech) continue;
      if (params.state === 'due') {
        const dueMs = Date.parse(state.dueAtIso);
        if (card.suspended || state.state !== 'review' || (Number.isFinite(dueMs) && dueMs > nowMs)) continue;
      } else if (params.state === 'new' || params.state === 'learning' || params.state === 'review' || params.state === 'relearning') {
        if (card.suspended || state.state !== params.state) continue;
      }
    }

    if (needle) {
      const hay = `${card.cardId} ${card.front} ${card.back} ${card.extra} ${cardDeck.name} ${card.tags.join(' ')}`.toLowerCase();
      if (!hay.includes(needle)) continue;
    }

    matched.push({
      card,
      state,
      deckName: cardDeck.name,
      deckSection: cardDeck.section,
      isLeech: leech,
    });
  }

  matched.sort((a, b) => (Date.parse(b.card.updatedAtIso) || 0) - (Date.parse(a.card.updatedAtIso) || 0));

  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 50));
  const page = Math.max(1, params.page ?? 1);
  const start = (page - 1) * pageSize;

  return {
    decks: decks.filter((d) => !d.archived)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(({ deckId, name }) => ({ deckId, name })),
    items: matched.slice(start, start + pageSize),
    total: matched.length,
    page,
    pageSize,
    allTags: Array.from(tagSet).sort((a, b) => a.localeCompare(b)),
  };
}

export function buildFlashcardStats(input: {
  decks: readonly FlashcardDeckRecord[];
  cards: readonly FlashcardCardRecord[];
  statesByCardId: ReadonlyMap<string, FlashcardStateRecord>;
  logs: readonly (Omit<FlashcardReviewLogRecord, 'prevState'> & { prevState?: FsrsMemoryState })[];
  nowIso: string;
}): FlashcardStatsResponse {
  const { decks, cards, statesByCardId, logs, nowIso } = input;
  const nowMs = Date.parse(nowIso) || Date.now();
  const todayKey = localDayKey(nowMs);
  const deckById = new Map(decks.map((d) => [d.deckId, d]));

  let masteredCards = 0;
  let learningCards = 0;
  let newCards = 0;
  let suspendedCards = 0;
  let leechCards = 0;

  const forecastMap = new Map<string, number>();
  const forecastDays: FlashcardForecastDay[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const dayMs = nowMs + offset * MS_PER_DAY;
    const key = localDayKey(dayMs);
    const label = offset === 0
      ? 'Today'
      : weekday.format(dayMs);
    forecastMap.set(key, 0);
    forecastDays.push({ date: key, label, dueCount: 0 });
  }

  for (const card of cards) {
    const cardDeck = deckById.get(card.deckId);
    const state = getOrCreateStateRecord(card, statesByCardId, nowIso);
    if (isCardLeech(state, cardDeck)) leechCards++;
    if (card.suspended) {
      suspendedCards++;
      continue;
    }
    if (state.state === 'new') {
      newCards++;
    } else if (state.state === 'learning' || state.state === 'relearning') {
      learningCards++;
      forecastMap.set(todayKey, (forecastMap.get(todayKey) || 0) + 1);
    } else {
      if (state.scheduledDays >= 21) masteredCards++;
      const dueMs = Date.parse(state.dueAtIso);
      if (!Number.isFinite(dueMs) || dueMs <= nowMs) {
        forecastMap.set(todayKey, (forecastMap.get(todayKey) || 0) + 1);
      } else {
        const dueKey = localDayKey(dueMs);
        if (forecastMap.has(dueKey)) {
          forecastMap.set(dueKey, (forecastMap.get(dueKey) || 0) + 1);
        }
      }
    }
  }

  for (const day of forecastDays) {
    day.dueCount = forecastMap.get(day.date) || 0;
  }

  // Review counts per day + 30-day retention (non-new cards rated >= 2) + pace & quick-check accuracy.
  const countsByDay = new Map<string, number>();
  const thirtyDaysAgoMs = nowMs - 30 * MS_PER_DAY;
  let retentionTotal = 0;
  let retentionPassed = 0;
  let spotCheckTotal30d = 0;
  let spotCheckPassed30d = 0;
  const recentDurationsMs: number[] = [];

  for (const log of logs) {
    const reviewedMs = Date.parse(log.reviewedAtIso);
    const dayKey = localDayKey(reviewedMs);
    countsByDay.set(dayKey, (countsByDay.get(dayKey) || 0) + 1);
    if (Number.isFinite(reviewedMs) && reviewedMs >= thirtyDaysAgoMs) {
      if (log.stateBefore === 'review') {
        retentionTotal++;
        if (log.rating >= 2) retentionPassed++;
      }
      if (log.durationMs > 0) recentDurationsMs.push(log.durationMs);
      if (log.spotCheck === 'passed' || log.spotCheck === 'failed') {
        spotCheckTotal30d++;
        if (log.spotCheck === 'passed') spotCheckPassed30d++;
      }
    }
  }

  let medianDurationSec: number | null = null;
  if (recentDurationsMs.length > 0) {
    recentDurationsMs.sort((a, b) => a - b);
    const mid = Math.floor(recentDurationsMs.length / 2);
    const medianMs =
      recentDurationsMs.length % 2 === 1
        ? recentDurationsMs[mid]
        : (recentDurationsMs[mid - 1] + recentDurationsMs[mid]) / 2;
    medianDurationSec = Math.round((medianMs / 1000) * 10) / 10;
  }

  // 84-day (12-week) heatmap ending today.
  const heatmap: FlashcardHeatmapDay[] = [];
  for (let offset = 83; offset >= 0; offset--) {
    const key = localDayKey(nowMs - offset * MS_PER_DAY);
    heatmap.push({ date: key, count: countsByDay.get(key) || 0 });
  }

  // Streak ending today (or yesterday if today hasn't started yet).
  let streakDays = 0;
  let cursorOffset = (countsByDay.get(todayKey) || 0) > 0 ? 0 : 1;
  while (cursorOffset < 365) {
    const key = localDayKey(nowMs - cursorOffset * MS_PER_DAY);
    if ((countsByDay.get(key) || 0) > 0) {
      streakDays++;
      cursorOffset++;
    } else {
      break;
    }
  }

  return {
    todayReviewed: countsByDay.get(todayKey) || 0,
    streakDays,
    retentionRate30d: retentionTotal > 0 ? Math.round((retentionPassed / retentionTotal) * 100) : null,
    totalCards: cards.length,
    masteredCards,
    learningCards,
    newCards,
    suspendedCards,
    leechCards,
    heatmap,
    forecast7d: forecastDays,
    medianDurationSec,
    spotCheckTotal30d,
    spotCheckPassed30d,
  };
}
