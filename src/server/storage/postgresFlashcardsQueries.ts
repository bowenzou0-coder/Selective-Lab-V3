import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { VisualSpec } from '../../shared/contracts.ts';
import { createInitialFsrsState, previewFsrsRatings, scheduleFsrs, type FsrsRating } from '../../shared/fsrs.ts';
import {
  DEFAULT_FLASHCARD_DECK_CONFIG,
  hasClozeSyntax,
  normalizeDeckConfig,
  normalizeFlashcardFlag,
  normalizeFlashcardSection,
  slugifyDeckId,
  type FlashcardCardRecord,
  type FlashcardDeckConfig,
  type FlashcardDeckRecord,
  type FlashcardDeckSummary,
  type FlashcardFlagColor,
  type FlashcardImportManifest,
  type FlashcardImportResult,
  type FlashcardQueueResponse,
  type FlashcardReviewLogRecord,
  type FlashcardSection,
  type FlashcardSpotCheck,
  type FlashcardSpotCheckOutcome,
  type FlashcardStateRecord,
  type FlashcardStatsResponse,
  type FlashcardType,
  type FlashcardWithState,
} from '../../shared/flashcards.ts';
import {
  buildDeckSummaries,
  buildFlashcardStats,
  buildStudyQueue,
  filterAndPaginateFlashcards,
  getOrCreateStateRecord,
  isCardLeech,
  localDayKey,
} from './flashcardsLogic.ts';

type Transaction = <T>(work: (client: PoolClient) => Promise<T>, begin?: string) => Promise<T>;

export interface FlashcardListParams {
  deckId?: string;
  search?: string;
  tag?: string;
  state?: 'new' | 'learning' | 'review' | 'relearning' | 'suspended' | 'leech' | 'due';
  flagColor?: FlashcardFlagColor;
  page?: number;
  pageSize?: number;
}

export interface UpsertFlashcardDeckInput {
  deckId?: string;
  ownerId: string;
  name: string;
  description?: string;
  section?: FlashcardSection;
  config?: Partial<FlashcardDeckConfig>;
  sortOrder?: number;
  archived?: boolean;
}

export interface CreateOrUpdateFlashcardInput {
  cardId?: string;
  deckId?: string;
  deckName?: string;
  cardType?: FlashcardType;
  front: string;
  back?: string;
  extra?: string;
  visual?: VisualSpec;
  check?: FlashcardSpotCheck;
  tags?: string[];
  sourceQuestionId?: string | null;
  suspended?: boolean;
  buriedUntilIso?: string | null;
  flagColor?: FlashcardFlagColor;
}

export interface PatchFlashcardInput {
  deckId?: string;
  cardType?: FlashcardType;
  front?: string;
  back?: string;
  extra?: string;
  visual?: VisualSpec | null;
  check?: FlashcardSpotCheck | null;
  tags?: string[];
  suspended?: boolean;
  buriedUntilIso?: string | null;
  flagColor?: FlashcardFlagColor;
  resetProgress?: boolean;
}

async function loadOwnerFlashcardSnapshot(client: Pool | PoolClient, ownerId: string) {
  const [decksRes, cardsRes, statesRes] = await Promise.all([
    client.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1 ORDER BY sort_order ASC, name ASC',
      [ownerId]
    ),
    client.query<{ data: FlashcardCardRecord }>(
      'SELECT data FROM flashcard_cards WHERE owner_id = $1 ORDER BY updated_at DESC, card_id ASC',
      [ownerId]
    ),
    client.query<{ card_id: string; data: FlashcardStateRecord }>(
      'SELECT card_id, data FROM flashcard_states WHERE owner_id = $1',
      [ownerId]
    ),
  ]);
  const decks = decksRes.rows.map((r) => r.data);
  const cards = cardsRes.rows.map((r) => r.data);
  const statesByCardId = new Map<string, FlashcardStateRecord>(statesRes.rows.map((r) => [r.card_id, r.data]));
  return { decks, cards, statesByCardId };
}

async function ensureDeckByNameOrId(
  client: PoolClient,
  ownerId: string,
  deckIdOrUndefined: string | undefined,
  deckNameOrUndefined: string | undefined,
  nowIso: string
): Promise<FlashcardDeckRecord> {
  if (deckIdOrUndefined) {
    const existing = await client.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2',
      [ownerId, deckIdOrUndefined]
    );
    if (existing.rows[0]) return existing.rows[0].data;
  }

  const name = (deckNameOrUndefined || 'Selective::General').trim();
  const byName = await client.query<{ data: FlashcardDeckRecord }>(
    'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1',
    [ownerId, name]
  );
  if (byName.rows[0]) return byName.rows[0].data;

  const deckId = deckIdOrUndefined || slugifyDeckId(name);
  const record: FlashcardDeckRecord = {
    deckId,
    ownerId,
    name,
    description: '',
    section: inferSectionFromDeckName(name),
    config: { ...DEFAULT_FLASHCARD_DECK_CONFIG },
    sortOrder: 0,
    archived: false,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
  await client.query(
    `INSERT INTO flashcard_decks (deck_id, owner_id, name, sort_order, archived, data, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (owner_id, deck_id) DO UPDATE
       SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order, archived = EXCLUDED.archived,
           data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [record.deckId, ownerId, record.name, record.sortOrder, record.archived, JSON.stringify(record), nowIso]
  );
  return record;
}

export function inferSectionFromDeckName(name: string): FlashcardSection {
  const lower = name.toLowerCase();
  if (lower.includes('math')) return 'MATH';
  if (lower.includes('read') || lower.includes('vocab')) return 'READ';
  if (lower.includes('think') || lower.includes('logic')) return 'THINK';
  if (lower.includes('writ')) return 'WRIT';
  return 'GENERAL';
}

export async function pgListFlashcardDecks(
  pool: Pool,
  ownerId: string,
  nowIso = new Date().toISOString()
): Promise<FlashcardDeckSummary[]> {
  const { decks, cards, statesByCardId } = await loadOwnerFlashcardSnapshot(pool, ownerId);
  return buildDeckSummaries(decks, cards, statesByCardId, nowIso);
}

export async function pgUpsertFlashcardDeck(
  transaction: Transaction,
  input: UpsertFlashcardDeckInput
): Promise<FlashcardDeckRecord> {
  const nowIso = new Date().toISOString();
  const name = input.name.trim();
  const deckId = (input.deckId || slugifyDeckId(name)).trim();
  return transaction(async (client) => {
    const existingRes = await client.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2',
      [input.ownerId, deckId]
    );
    const existing = existingRes.rows[0]?.data;
    const record: FlashcardDeckRecord = {
      deckId,
      ownerId: input.ownerId,
      name,
      description: input.description !== undefined ? input.description.trim() : existing?.description ?? '',
      section: input.section !== undefined
        ? normalizeFlashcardSection(input.section)
        : existing?.section ?? inferSectionFromDeckName(name),
      config: normalizeDeckConfig(input.config ? { ...existing?.config, ...input.config } : existing?.config),
      sortOrder: input.sortOrder ?? existing?.sortOrder ?? 0,
      archived: input.archived ?? existing?.archived ?? false,
      createdAtIso: existing?.createdAtIso ?? nowIso,
      updatedAtIso: nowIso,
    };
    await client.query(
      `INSERT INTO flashcard_decks (deck_id, owner_id, name, sort_order, archived, data, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (owner_id, deck_id) DO UPDATE
         SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order, archived = EXCLUDED.archived,
             data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
      [record.deckId, record.ownerId, record.name, record.sortOrder, record.archived, JSON.stringify(record), nowIso]
    );
    return record;
  });
}

export async function pgDeleteFlashcardDeck(
  transaction: Transaction,
  ownerId: string,
  deckId: string
): Promise<{ deletedDeck: boolean; deletedCards: number }> {
  return transaction(async (client) => {
    const cardIdsRes = await client.query<{ card_id: string }>(
      'SELECT card_id FROM flashcard_cards WHERE owner_id = $1 AND deck_id = $2',
      [ownerId, deckId]
    );
    const cardIds = cardIdsRes.rows.map((r) => r.card_id);
    if (cardIds.length > 0) {
      await client.query('DELETE FROM flashcard_review_logs WHERE owner_id = $1 AND card_id = ANY($2::text[])', [
        ownerId,
        cardIds,
      ]);
      await client.query('DELETE FROM flashcard_states WHERE owner_id = $1 AND card_id = ANY($2::text[])', [
        ownerId,
        cardIds,
      ]);
      await client.query('DELETE FROM flashcard_cards WHERE owner_id = $1 AND card_id = ANY($2::text[])', [
        ownerId,
        cardIds,
      ]);
    }
    const delDeck = await client.query('DELETE FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2', [
      ownerId,
      deckId,
    ]);
    return { deletedDeck: (delDeck.rowCount ?? 0) > 0, deletedCards: cardIds.length };
  });
}

export async function pgListFlashcards(
  pool: Pool,
  ownerId: string,
  params?: FlashcardListParams,
  nowIso = new Date().toISOString()
) {
  const { decks, cards, statesByCardId } = await loadOwnerFlashcardSnapshot(pool, ownerId);
  return filterAndPaginateFlashcards({ decks, cards, statesByCardId, params, nowIso });
}

export async function pgGetFlashcard(
  pool: Pool,
  ownerId: string,
  cardId: string,
  nowIso = new Date().toISOString()
): Promise<FlashcardWithState | null> {
  const cardRes = await pool.query<{ data: FlashcardCardRecord }>(
    'SELECT data FROM flashcard_cards WHERE owner_id = $1 AND card_id = $2',
    [ownerId, cardId]
  );
  const card = cardRes.rows[0]?.data;
  if (!card) return null;
  const [deckRes, stateRes] = await Promise.all([
    pool.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2',
      [ownerId, card.deckId]
    ),
    pool.query<{ data: FlashcardStateRecord }>(
      'SELECT data FROM flashcard_states WHERE owner_id = $1 AND card_id = $2',
      [ownerId, cardId]
    ),
  ]);
  const deck = deckRes.rows[0]?.data;
  const stateMap = new Map<string, FlashcardStateRecord>();
  if (stateRes.rows[0]?.data) stateMap.set(cardId, stateRes.rows[0].data);
  const state = getOrCreateStateRecord(card, stateMap, nowIso);
  return {
    card,
    state,
    deckName: deck?.name ?? card.deckId,
    deckSection: deck?.section ?? 'GENERAL',
    isLeech: isCardLeech(state, deck),
  };
}

export async function pgCreateOrUpdateFlashcard(
  transaction: Transaction,
  ownerId: string,
  input: CreateOrUpdateFlashcardInput
): Promise<FlashcardWithState> {
  const nowIso = new Date().toISOString();
  return transaction(async (client) => {
    const deck = await ensureDeckByNameOrId(client, ownerId, input.deckId, input.deckName, nowIso);
    const cardId = (input.cardId?.trim() || `fc_${crypto.randomUUID().slice(0, 12)}`);
    const existingRes = await client.query<{ data: FlashcardCardRecord }>(
      'SELECT data FROM flashcard_cards WHERE owner_id = $1 AND card_id = $2',
      [ownerId, cardId]
    );
    const existing = existingRes.rows[0]?.data;
    const front = input.front.trim();
    const cardType: FlashcardType = input.cardType ?? (hasClozeSyntax(front) ? 'cloze' : existing?.cardType ?? 'basic');

    const record: FlashcardCardRecord = {
      cardId,
      deckId: deck.deckId,
      ownerId,
      cardType,
      front,
      back: input.back !== undefined ? input.back.trim() : existing?.back ?? '',
      extra: input.extra !== undefined ? input.extra.trim() : existing?.extra ?? '',
      visual: input.visual !== undefined ? input.visual : existing?.visual,
      check: input.check !== undefined ? input.check : existing?.check,
      tags: input.tags !== undefined
        ? Array.from(new Set(input.tags.map((t) => t.trim()).filter(Boolean)))
        : existing?.tags ?? [],
      sourceQuestionId: input.sourceQuestionId !== undefined ? input.sourceQuestionId : existing?.sourceQuestionId ?? null,
      suspended: input.suspended ?? existing?.suspended ?? false,
      buriedUntilIso: input.buriedUntilIso !== undefined ? input.buriedUntilIso : existing?.buriedUntilIso ?? null,
      flagColor: input.flagColor !== undefined ? normalizeFlashcardFlag(input.flagColor) : existing?.flagColor ?? 'none',
      createdAtIso: existing?.createdAtIso ?? nowIso,
      updatedAtIso: nowIso,
    };

    await client.query(
      `INSERT INTO flashcard_cards (card_id, owner_id, deck_id, suspended, data, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (owner_id, card_id) DO UPDATE
         SET deck_id = EXCLUDED.deck_id, suspended = EXCLUDED.suspended,
             data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
      [record.cardId, ownerId, record.deckId, record.suspended, JSON.stringify(record), nowIso]
    );

    const stateRes = await client.query<{ data: FlashcardStateRecord }>(
      'SELECT data FROM flashcard_states WHERE owner_id = $1 AND card_id = $2',
      [ownerId, cardId]
    );
    const state: FlashcardStateRecord = stateRes.rows[0]?.data ?? {
      ...createInitialFsrsState(nowIso),
      cardId,
      ownerId,
      updatedAtIso: nowIso,
    };

    return {
      card: record,
      state,
      deckName: deck.name,
      deckSection: deck.section,
      isLeech: isCardLeech(state, deck),
    };
  });
}

export async function pgPatchFlashcard(
  transaction: Transaction,
  ownerId: string,
  cardId: string,
  patch: PatchFlashcardInput
): Promise<FlashcardWithState | null> {
  const nowIso = new Date().toISOString();
  return transaction(async (client) => {
    const existingRes = await client.query<{ data: FlashcardCardRecord }>(
      'SELECT data FROM flashcard_cards WHERE owner_id = $1 AND card_id = $2',
      [ownerId, cardId]
    );
    const existing = existingRes.rows[0]?.data;
    if (!existing) return null;

    const targetDeckId = patch.deckId ?? existing.deckId;
    const deckRes = await client.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2',
      [ownerId, targetDeckId]
    );
    const deck = deckRes.rows[0]?.data;
    if (!deck) return null;

    const updated: FlashcardCardRecord = {
      ...existing,
      deckId: deck.deckId,
      cardType: patch.cardType ?? existing.cardType,
      front: patch.front !== undefined ? patch.front.trim() : existing.front,
      back: patch.back !== undefined ? patch.back.trim() : existing.back,
      extra: patch.extra !== undefined ? patch.extra.trim() : existing.extra,
      visual: patch.visual === null ? undefined : patch.visual !== undefined ? patch.visual : existing.visual,
      check: patch.check === null ? undefined : patch.check !== undefined ? patch.check : existing.check,
      tags: patch.tags !== undefined ? Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean))) : existing.tags,
      suspended: patch.suspended ?? existing.suspended,
      buriedUntilIso: patch.buriedUntilIso !== undefined ? patch.buriedUntilIso : existing.buriedUntilIso,
      flagColor: patch.flagColor !== undefined ? normalizeFlashcardFlag(patch.flagColor) : existing.flagColor,
      updatedAtIso: nowIso,
    };

    await client.query(
      `UPDATE flashcard_cards SET deck_id = $3, suspended = $4, data = $5, updated_at = $6
       WHERE owner_id = $1 AND card_id = $2`,
      [ownerId, cardId, updated.deckId, updated.suspended, JSON.stringify(updated), nowIso]
    );

    let state: FlashcardStateRecord;
    if (patch.resetProgress) {
      await client.query('DELETE FROM flashcard_states WHERE owner_id = $1 AND card_id = $2', [ownerId, cardId]);
      state = { ...createInitialFsrsState(nowIso), cardId, ownerId, updatedAtIso: nowIso };
    } else {
      const stateRes = await client.query<{ data: FlashcardStateRecord }>(
        'SELECT data FROM flashcard_states WHERE owner_id = $1 AND card_id = $2',
        [ownerId, cardId]
      );
      state = stateRes.rows[0]?.data ?? { ...createInitialFsrsState(nowIso), cardId, ownerId, updatedAtIso: nowIso };
    }

    return {
      card: updated,
      state,
      deckName: deck.name,
      deckSection: deck.section,
      isLeech: isCardLeech(state, deck),
    };
  });
}

export async function pgDeleteFlashcard(
  transaction: Transaction,
  ownerId: string,
  cardId: string
): Promise<boolean> {
  return transaction(async (client) => {
    await client.query('DELETE FROM flashcard_review_logs WHERE owner_id = $1 AND card_id = $2', [ownerId, cardId]);
    await client.query('DELETE FROM flashcard_states WHERE owner_id = $1 AND card_id = $2', [ownerId, cardId]);
    const res = await client.query('DELETE FROM flashcard_cards WHERE owner_id = $1 AND card_id = $2', [ownerId, cardId]);
    return (res.rowCount ?? 0) > 0;
  });
}

export async function pgGetFlashcardStudyQueue(
  pool: Pool,
  ownerId: string,
  options?: { deckId?: string; limit?: number; nowIso?: string }
): Promise<FlashcardQueueResponse> {
  const nowIso = options?.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const todayKey = localDayKey(nowMs);
  // Look back 36h to safely capture all reviews from today's local Sydney day.
  const lookbackIso = new Date(nowMs - 36 * 3600_000).toISOString();

  const [{ decks, cards, statesByCardId }, logsRes] = await Promise.all([
    loadOwnerFlashcardSnapshot(pool, ownerId),
    pool.query<{ data: FlashcardReviewLogRecord }>(
      'SELECT data FROM flashcard_review_logs WHERE owner_id = $1 AND reviewed_at >= $2 ORDER BY reviewed_at DESC',
      [ownerId, lookbackIso]
    ),
  ]);
  const todayLogs = logsRes.rows.map((r) => r.data).filter((l) => localDayKey(l.reviewedAtIso) === todayKey);

  return buildStudyQueue({
    decks,
    cards,
    statesByCardId,
    todayLogs,
    deckId: options?.deckId,
    limit: options?.limit,
    nowIso,
  });
}

export async function pgSubmitFlashcardReview(
  transaction: Transaction,
  ownerId: string,
  input: {
    cardId: string;
    rating: FsrsRating;
    durationMs: number;
    nowIso?: string;
    spotCheck?: FlashcardSpotCheckOutcome;
    requestedRating?: FsrsRating;
  }
): Promise<{ card: FlashcardWithState; logId: string; becameLeech: boolean; autoSuspended: boolean }> {
  const nowIso = input.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();

  return transaction(async (client) => {
    const cardRes = await client.query<{ data: FlashcardCardRecord }>(
      'SELECT data FROM flashcard_cards WHERE owner_id = $1 AND card_id = $2 FOR UPDATE',
      [ownerId, input.cardId]
    );
    const card = cardRes.rows[0]?.data;
    if (!card) throw new Error(`Flashcard "${input.cardId}" not found.`);

    const [deckRes, stateRes] = await Promise.all([
      client.query<{ data: FlashcardDeckRecord }>(
        'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2',
        [ownerId, card.deckId]
      ),
      client.query<{ data: FlashcardStateRecord }>(
        'SELECT data FROM flashcard_states WHERE owner_id = $1 AND card_id = $2 FOR UPDATE',
        [ownerId, input.cardId]
      ),
    ]);
    const deck = deckRes.rows[0]?.data;
    const prevState: FlashcardStateRecord = stateRes.rows[0]?.data ?? {
      ...createInitialFsrsState(nowIso),
      cardId: card.cardId,
      ownerId,
      updatedAtIso: nowIso,
    };

    const wasLeech = isCardLeech(prevState, deck);
    const { nextState } = scheduleFsrs(prevState, input.rating, nowMs, {
      desiredRetention: deck?.config.desiredRetention,
      learningStepsMin: deck?.config.learningStepsMin,
      relearningStepsMin: deck?.config.relearningStepsMin,
    });

    const nextStateRecord: FlashcardStateRecord = {
      ...nextState,
      cardId: card.cardId,
      ownerId,
      updatedAtIso: nowIso,
    };

    const isNowLeech = isCardLeech(nextStateRecord, deck);
    const becameLeech = !wasLeech && isNowLeech;
    let updatedCard = card;
    let autoSuspended = false;

    if (becameLeech) {
      const nextTags = card.tags.includes('leech') ? card.tags : [...card.tags, 'leech'];
      autoSuspended = Boolean(deck?.config.autoSuspendLeeches);
      updatedCard = {
        ...card,
        tags: nextTags,
        suspended: autoSuspended ? true : card.suspended,
        updatedAtIso: nowIso,
      };
      await client.query(
        'UPDATE flashcard_cards SET suspended = $3, data = $4, updated_at = $5 WHERE owner_id = $1 AND card_id = $2',
        [ownerId, card.cardId, updatedCard.suspended, JSON.stringify(updatedCard), nowIso]
      );
    }

    await client.query(
      `INSERT INTO flashcard_states (owner_id, card_id, state, due_at, data, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (owner_id, card_id) DO UPDATE
         SET state = EXCLUDED.state, due_at = EXCLUDED.due_at, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
      [ownerId, card.cardId, nextStateRecord.state, nextStateRecord.dueAtIso, JSON.stringify(nextStateRecord), nowIso]
    );

    const logId = `flog_${crypto.randomUUID().slice(0, 12)}`;
    const logRecord: FlashcardReviewLogRecord = {
      logId,
      cardId: card.cardId,
      ownerId,
      rating: input.rating,
      stateBefore: prevState.state,
      stateAfter: nextStateRecord.state,
      prevState: {
        state: prevState.state,
        dueAtIso: prevState.dueAtIso,
        stability: prevState.stability,
        difficulty: prevState.difficulty,
        elapsedDays: prevState.elapsedDays,
        scheduledDays: prevState.scheduledDays,
        reps: prevState.reps,
        lapses: prevState.lapses,
        learningStep: prevState.learningStep,
        lastReviewAtIso: prevState.lastReviewAtIso,
      },
      durationMs: Math.max(0, Math.min(300_000, Math.round(input.durationMs || 0))),
      reviewedAtIso: nowIso,
      ...(input.spotCheck ? { spotCheck: input.spotCheck } : {}),
      ...(input.requestedRating ? { requestedRating: input.requestedRating } : {}),
    };

    await client.query(
      `INSERT INTO flashcard_review_logs (log_id, owner_id, card_id, rating, reviewed_at, data)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [logId, ownerId, card.cardId, logRecord.rating, nowIso, JSON.stringify(logRecord)]
    );

    return {
      card: {
        card: updatedCard,
        state: nextStateRecord,
        deckName: deck?.name ?? card.deckId,
        deckSection: deck?.section ?? 'GENERAL',
        isLeech: isNowLeech,
        previews: previewFsrsRatings(nextStateRecord, nowMs, {
          desiredRetention: deck?.config.desiredRetention,
          learningStepsMin: deck?.config.learningStepsMin,
          relearningStepsMin: deck?.config.relearningStepsMin,
        }),
      },
      logId,
      becameLeech,
      autoSuspended,
    };
  });
}

export async function pgUndoLastFlashcardReview(
  transaction: Transaction,
  ownerId: string,
  logId?: string
): Promise<{ undone: boolean; restoredCard: FlashcardWithState | null }> {
  const nowIso = new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  return transaction(async (client) => {
    const logRes = logId
      ? await client.query<{ data: FlashcardReviewLogRecord }>(
          'SELECT data FROM flashcard_review_logs WHERE owner_id = $1 AND log_id = $2',
          [ownerId, logId]
        )
      : await client.query<{ data: FlashcardReviewLogRecord }>(
          'SELECT data FROM flashcard_review_logs WHERE owner_id = $1 ORDER BY reviewed_at DESC LIMIT 1',
          [ownerId]
        );
    const log = logRes.rows[0]?.data;
    if (!log) return { undone: false, restoredCard: null };

    await client.query('DELETE FROM flashcard_review_logs WHERE owner_id = $1 AND log_id = $2', [ownerId, log.logId]);

    const restoredState: FlashcardStateRecord = {
      ...log.prevState,
      cardId: log.cardId,
      ownerId,
      updatedAtIso: nowIso,
    };
    if (restoredState.state === 'new' && restoredState.reps === 0) {
      await client.query('DELETE FROM flashcard_states WHERE owner_id = $1 AND card_id = $2', [ownerId, log.cardId]);
    } else {
      await client.query(
        `INSERT INTO flashcard_states (owner_id, card_id, state, due_at, data, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (owner_id, card_id) DO UPDATE
           SET state = EXCLUDED.state, due_at = EXCLUDED.due_at, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
        [ownerId, log.cardId, restoredState.state, restoredState.dueAtIso, JSON.stringify(restoredState), nowIso]
      );
    }

    const cardRes = await client.query<{ data: FlashcardCardRecord }>(
      'SELECT data FROM flashcard_cards WHERE owner_id = $1 AND card_id = $2',
      [ownerId, log.cardId]
    );
    const card = cardRes.rows[0]?.data;
    if (!card) return { undone: true, restoredCard: null };
    const deckRes = await client.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1 AND deck_id = $2',
      [ownerId, card.deckId]
    );
    const deck = deckRes.rows[0]?.data;

    return {
      undone: true,
      restoredCard: {
        card,
        state: restoredState,
        deckName: deck?.name ?? card.deckId,
        deckSection: deck?.section ?? 'GENERAL',
        isLeech: isCardLeech(restoredState, deck),
        previews: previewFsrsRatings(restoredState, nowMs, {
          desiredRetention: deck?.config.desiredRetention,
          learningStepsMin: deck?.config.learningStepsMin,
          relearningStepsMin: deck?.config.relearningStepsMin,
        }),
      },
    };
  });
}

export async function pgGetFlashcardStats(
  pool: Pool,
  ownerId: string,
  nowIso = new Date().toISOString()
): Promise<FlashcardStatsResponse> {
  const nowMs = Date.parse(nowIso) || Date.now();
  const sinceIso = new Date(nowMs - 366 * 86_400_000).toISOString();
  const [{ decks, cards, statesByCardId }, logsRes] = await Promise.all([
    loadOwnerFlashcardSnapshot(pool, ownerId),
    pool.query<{ data: FlashcardReviewLogRecord }>(
      'SELECT data FROM flashcard_review_logs WHERE owner_id = $1 AND reviewed_at >= $2 ORDER BY reviewed_at DESC',
      [ownerId, sinceIso]
    ),
  ]);
  return buildFlashcardStats({
    decks,
    cards,
    statesByCardId,
    logs: logsRes.rows.map((r) => r.data),
    nowIso,
  });
}

export async function pgImportFlashcardsManifest(
  transaction: Transaction,
  ownerId: string,
  manifest: FlashcardImportManifest,
  options?: { dryRun?: boolean; pruneDeckIds?: string[] }
): Promise<FlashcardImportResult> {
  const dryRun = options?.dryRun ?? false;
  const nowIso = new Date().toISOString();
  let decksCreated = 0;
  let decksUpdated = 0;
  let cardsCreated = 0;
  let cardsUpdated = 0;
  let cardsPruned = 0;
  const warnings: string[] = [];

  await transaction(async (client) => {
    const existingDecksRes = await client.query<{ data: FlashcardDeckRecord }>(
      'SELECT data FROM flashcard_decks WHERE owner_id = $1',
      [ownerId]
    );
    const existingCardsRes = await client.query<{ data: FlashcardCardRecord }>(
      'SELECT data FROM flashcard_cards WHERE owner_id = $1',
      [ownerId]
    );
    const deckById = new Map(existingDecksRes.rows.map((r) => [r.data.deckId, r.data]));
    const deckByLowerName = new Map(existingDecksRes.rows.map((r) => [r.data.name.toLowerCase(), r.data]));
    const cardById = new Map(existingCardsRes.rows.map((r) => [r.data.cardId, r.data]));

    const upsertDeckRecord = async (input: {
      deckId?: string;
      name: string;
      description?: string;
      section?: FlashcardSection;
      config?: Partial<FlashcardDeckConfig>;
    }): Promise<FlashcardDeckRecord> => {
      const existing =
        (input.deckId ? deckById.get(input.deckId) : undefined) ?? deckByLowerName.get(input.name.toLowerCase());
      const deckId = existing?.deckId ?? input.deckId ?? slugifyDeckId(input.name);
      const record: FlashcardDeckRecord = {
        deckId,
        ownerId,
        name: input.name.trim(),
        description: input.description !== undefined ? input.description : existing?.description ?? '',
        section: input.section !== undefined
          ? normalizeFlashcardSection(input.section)
          : existing?.section ?? inferSectionFromDeckName(input.name),
        config: normalizeDeckConfig(input.config ? { ...existing?.config, ...input.config } : existing?.config),
        sortOrder: existing?.sortOrder ?? 0,
        archived: false,
        createdAtIso: existing?.createdAtIso ?? nowIso,
        updatedAtIso: nowIso,
      };
      if (existing) decksUpdated++;
      else decksCreated++;
      deckById.set(record.deckId, record);
      deckByLowerName.set(record.name.toLowerCase(), record);
      if (!dryRun) {
        await client.query(
          `INSERT INTO flashcard_decks (deck_id, owner_id, name, sort_order, archived, data, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (owner_id, deck_id) DO UPDATE
             SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order, archived = EXCLUDED.archived,
                 data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [record.deckId, ownerId, record.name, record.sortOrder, record.archived, JSON.stringify(record), nowIso]
        );
      }
      return record;
    };

    for (const d of manifest.decks ?? []) {
      await upsertDeckRecord(d);
    }

    const importedIds = new Set<string>();
    for (const c of manifest.cards) {
      let deck = deckByLowerName.get(c.deck.toLowerCase()) ?? deckById.get(c.deck);
      if (!deck) {
        deck = await upsertDeckRecord({ name: c.deck });
      }
      const existing = cardById.get(c.cardId);
      const record: FlashcardCardRecord = {
        cardId: c.cardId,
        deckId: deck.deckId,
        ownerId,
        cardType: c.cardType ?? (hasClozeSyntax(c.front) ? 'cloze' : 'basic'),
        front: c.front,
        back: c.back ?? '',
        extra: c.extra ?? '',
        visual: c.visual,
        check: c.check,
        tags: c.tags ?? [],
        sourceQuestionId: c.sourceQuestionId ?? existing?.sourceQuestionId ?? null,
        suspended: c.suspended ?? existing?.suspended ?? false,
        buriedUntilIso: existing?.buriedUntilIso ?? null,
        flagColor: c.flagColor ?? existing?.flagColor ?? 'none',
        createdAtIso: existing?.createdAtIso ?? nowIso,
        updatedAtIso: nowIso,
      };
      if (existing) cardsUpdated++;
      else cardsCreated++;
      importedIds.add(record.cardId);

      if (!dryRun) {
        await client.query(
          `INSERT INTO flashcard_cards (card_id, owner_id, deck_id, suspended, data, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (owner_id, card_id) DO UPDATE
             SET deck_id = EXCLUDED.deck_id, suspended = EXCLUDED.suspended,
                 data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
          [record.cardId, ownerId, record.deckId, record.suspended, JSON.stringify(record), nowIso]
        );
      }
    }

    if (options?.pruneDeckIds && options.pruneDeckIds.length > 0) {
      const pruneSet = new Set(options.pruneDeckIds);
      for (const existing of cardById.values()) {
        if (pruneSet.has(existing.deckId) && !importedIds.has(existing.cardId) && !existing.suspended) {
          cardsPruned++;
          if (!dryRun) {
            const suspendedCard = { ...existing, suspended: true, updatedAtIso: nowIso };
            await client.query(
              'UPDATE flashcard_cards SET suspended = TRUE, data = $3, updated_at = $4 WHERE owner_id = $1 AND card_id = $2',
              [ownerId, existing.cardId, JSON.stringify(suspendedCard), nowIso]
            );
          }
        }
      }
    }
  });

  return {
    dryRun,
    decksCreated,
    decksUpdated,
    cardsCreated,
    cardsUpdated,
    cardsPruned,
    warnings,
    errors: [],
  };
}

export async function pgExportFlashcardsForCli(
  pool: Pool,
  ownerId: string,
  deckNameOrId?: string
): Promise<FlashcardImportManifest> {
  const { decks, cards } = await loadOwnerFlashcardSnapshot(pool, ownerId);
  const deckById = new Map(decks.map((d) => [d.deckId, d]));
  const needle = deckNameOrId?.trim().toLowerCase();
  const filteredDecks = needle
    ? decks.filter((d) => d.deckId.toLowerCase() === needle || d.name.toLowerCase() === needle || d.name.toLowerCase().startsWith(`${needle}::`))
    : decks;
  const allowedDeckIds = new Set(filteredDecks.map((d) => d.deckId));
  const filteredCards = needle ? cards.filter((c) => allowedDeckIds.has(c.deckId)) : cards;

  return {
    decks: filteredDecks.map((d) => ({
      deckId: d.deckId,
      name: d.name,
      description: d.description,
      section: d.section,
      config: d.config,
    })),
    cards: filteredCards.map((c) => ({
      cardId: c.cardId,
      deck: deckById.get(c.deckId)?.name ?? c.deckId,
      cardType: c.cardType,
      front: c.front,
      back: c.back,
      extra: c.extra || undefined,
      visual: c.visual,
      check: c.check,
      tags: c.tags,
      sourceQuestionId: c.sourceQuestionId ?? undefined,
      suspended: c.suspended || undefined,
      flagColor: c.flagColor !== 'none' ? c.flagColor : undefined,
    })),
  };
}
