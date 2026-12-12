import type { Express } from 'express';
import { requireFlashcardsAccess, type AuthenticatedRequest } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { runLearnerSrsMaintenance, triggerAutoSrsMaintenance } from '../srsMaintenance.ts';
import { NotFoundError } from '../storage/repository.ts';
import {
  DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT,
  SHARED_FLASHCARD_OWNER_ID,
  clampFlashcardsDailyNewLimit,
  normalizeFlashcardFlag,
  normalizeFlashcardSection,
  normalizeFlashcardSpotCheck,
  validateFlashcardManifest,
  type FlashcardDeckSummary,
  type FlashcardFlagColor,
  type FlashcardSpotCheckOutcome,
  type FlashcardWithState,
} from '../../shared/flashcards.ts';
import type { FsrsRating } from '../../shared/fsrs.ts';

/**
 * Private Flashcards API (/api/flashcards/*).
 * Currently gated to Joy Zou and admins via requireFlashcardsAccess.
 * Curated starter decks/cards live under SHARED_FLASHCARD_OWNER_ID, while FSRS states,
 * review logs, per-user bury/suspend/flag overlays, and personal cards are strictly per-user.
 */
export function registerFlashcardRoutes(app: Express, ctx: AppContext): void {
  const { repo } = ctx;

  function resolveViewer(req: AuthenticatedRequest) {
    const viewerId = req.auth!.studentId;
    const isAdmin = req.auth!.role === 'admin';
    return {
      viewerId,
      isAdmin,
      authorOwnerId: isAdmin ? SHARED_FLASHCARD_OWNER_ID : viewerId,
    };
  }

  function annotateCard(item: FlashcardWithState, viewerId: string, isAdmin: boolean): FlashcardWithState {
    return { ...item, canEdit: isAdmin || item.card.ownerId === viewerId };
  }

  function annotateDeck(deck: FlashcardDeckSummary, viewerId: string, isAdmin: boolean): FlashcardDeckSummary {
    return { ...deck, canEdit: isAdmin || deck.ownerId === viewerId };
  }

  // -------------------------------------------------------------------------
  // Decks
  // -------------------------------------------------------------------------
  app.get('/api/flashcards/decks', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const [decks, stats, todayQueue, prefs] = await Promise.all([
        repo.listFlashcardDecks(viewerId),
        repo.getFlashcardStats(viewerId),
        repo.getFlashcardStudyQueue(viewerId, { limit: 1 }),
        repo.getLearnerPreferences(viewerId),
      ]);
      const dailyNewLimit = clampFlashcardsDailyNewLimit(
        prefs?.flashcardsDailyNewLimit,
        DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT
      );
      res.json({
        decks: decks.map((d) => annotateDeck(d, viewerId, isAdmin)),
        dailyNewLimit,
        todayQueue: {
          new: todayQueue.counts.new,
          learning: todayQueue.counts.learning,
          due: todayQueue.counts.due,
          total: todayQueue.counts.totalRemaining,
          bySection: todayQueue.counts.bySection ?? {},
        },
        todayReviewed: stats.todayReviewed,
        streakDays: stats.streakDays,
        retentionRate30d: stats.retentionRate30d,
        serverTimeIso: new Date().toISOString(),
      });
    } catch (err) {
      console.error('GET /api/flashcards/decks error:', err);
      res.status(500).json({ error: 'Failed to load flashcard decks.' });
    }
  });

  app.patch('/api/flashcards/preferences', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const body = req.body ?? {};
      const dailyNewLimit = clampFlashcardsDailyNewLimit(body.dailyNewLimit, DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT);
      const existing = (await repo.getLearnerPreferences(viewerId)) ?? {};
      await repo.saveLearnerPreferences(viewerId, {
        ...existing,
        flashcardsDailyNewLimit: dailyNewLimit,
        updatedBy: isAdmin ? 'admin' : 'student',
      });
      const todayQueue = await repo.getFlashcardStudyQueue(viewerId, { limit: 1 });
      res.json({
        dailyNewLimit,
        todayQueue: {
          new: todayQueue.counts.new,
          learning: todayQueue.counts.learning,
          due: todayQueue.counts.due,
          total: todayQueue.counts.totalRemaining,
          bySection: todayQueue.counts.bySection ?? {},
        },
      });
    } catch (err) {
      console.error('PATCH /api/flashcards/preferences error:', err);
      res.status(500).json({ error: 'Failed to update flashcard daily limit.' });
    }
  });

  app.post('/api/flashcards/decks', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { authorOwnerId } = resolveViewer(req);
      const body = req.body ?? {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        res.status(400).json({ error: 'Deck name is required.' });
        return;
      }
      const deck = await repo.upsertFlashcardDeck({
        deckId: typeof body.deckId === 'string' && body.deckId.trim() ? body.deckId.trim() : undefined,
        ownerId: authorOwnerId,
        name,
        description: typeof body.description === 'string' ? body.description : undefined,
        section: body.section ? normalizeFlashcardSection(body.section) : undefined,
        config: body.config && typeof body.config === 'object' ? body.config : undefined,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
      });
      res.status(201).json({ deck });
    } catch (err) {
      console.error('POST /api/flashcards/decks error:', err);
      res.status(500).json({ error: 'Failed to save flashcard deck.' });
    }
  });

  app.patch('/api/flashcards/decks/:deckId', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const body = req.body ?? {};
      const existingDecks = await repo.listFlashcardDecks(viewerId);
      const existing = existingDecks.find((d) => d.deckId === req.params.deckId);
      if (!existing) {
        res.status(404).json({ error: 'Deck not found.' });
        return;
      }
      if (existing.ownerId === SHARED_FLASHCARD_OWNER_ID && !isAdmin) {
        res.status(403).json({ error: 'Shared decks can only be edited by an admin.' });
        return;
      }
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
      const deck = await repo.upsertFlashcardDeck({
        deckId: existing.deckId,
        ownerId: existing.ownerId,
        name,
        description: typeof body.description === 'string' ? body.description : existing.description,
        section: body.section ? normalizeFlashcardSection(body.section) : existing.section,
        config: body.config && typeof body.config === 'object' ? body.config : existing.config,
        sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : existing.sortOrder,
        archived: typeof body.archived === 'boolean' ? body.archived : existing.archived,
      });
      res.json({ deck });
    } catch (err) {
      console.error('PATCH /api/flashcards/decks/:deckId error:', err);
      res.status(500).json({ error: 'Failed to update flashcard deck.' });
    }
  });

  app.delete('/api/flashcards/decks/:deckId', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const existingDecks = await repo.listFlashcardDecks(viewerId);
      const existing = existingDecks.find((d) => d.deckId === req.params.deckId);
      if (!existing) {
        res.status(404).json({ error: 'Deck not found.' });
        return;
      }
      if (existing.ownerId === SHARED_FLASHCARD_OWNER_ID && !isAdmin) {
        res.status(403).json({ error: 'Shared decks can only be deleted by an admin.' });
        return;
      }
      const result = await repo.deleteFlashcardDeck(existing.ownerId, existing.deckId);
      if (!result.deletedDeck) {
        res.status(404).json({ error: 'Deck not found.' });
        return;
      }
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('DELETE /api/flashcards/decks/:deckId error:', err);
      res.status(500).json({ error: 'Failed to delete flashcard deck.' });
    }
  });

  // -------------------------------------------------------------------------
  // Study Queue, Reviews & Undo
  // -------------------------------------------------------------------------
  app.get('/api/flashcards/queue', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const deckId = typeof req.query.deckId === 'string' && req.query.deckId.trim() ? req.query.deckId.trim() : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const queue = await repo.getFlashcardStudyQueue(viewerId, {
        deckId,
        limit: Number.isFinite(limit) ? limit : undefined,
      });
      res.json({
        ...queue,
        deck: queue.deck ? annotateDeck(queue.deck, viewerId, isAdmin) : null,
        items: queue.items.map((i) => annotateCard(i, viewerId, isAdmin)),
      });
    } catch (err) {
      console.error('GET /api/flashcards/queue error:', err);
      res.status(500).json({ error: 'Failed to load study queue.' });
    }
  });

  app.post('/api/flashcards/reviews', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const body = req.body ?? {};
      const cardId = typeof body.cardId === 'string' ? body.cardId.trim() : '';
      const rating = Number(body.rating);
      const durationMs = Number(body.durationMs ?? 0);
      if (!cardId || ![1, 2, 3, 4].includes(rating)) {
        res.status(400).json({ error: 'Valid cardId and rating (1-4) are required.' });
        return;
      }
      const spotCheck: FlashcardSpotCheckOutcome | undefined =
        body.spotCheck === 'passed' || body.spotCheck === 'failed' ? body.spotCheck : undefined;
      const requestedRatingNum = Number(body.requestedRating);
      const requestedRating: FsrsRating | undefined = [1, 2, 3, 4].includes(requestedRatingNum)
        ? (requestedRatingNum as FsrsRating)
        : undefined;
      const result = await repo.submitFlashcardReview(viewerId, {
        cardId,
        rating: rating as FsrsRating,
        durationMs: Number.isFinite(durationMs) ? durationMs : 0,
        spotCheck,
        requestedRating,
      });
      triggerAutoSrsMaintenance(repo, viewerId);
      res.json({ ...result, card: annotateCard(result.card, viewerId, isAdmin) });
    } catch (err) {
      if (err instanceof NotFoundError || (err instanceof Error && err.message.includes('not found'))) {
        res.status(404).json({ error: 'Flashcard not found.' });
        return;
      }
      console.error('POST /api/flashcards/reviews error:', err);
      res.status(500).json({ error: 'Failed to record flashcard review.' });
    }
  });

  app.post('/api/flashcards/reviews/undo', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const logId = typeof req.body?.logId === 'string' && req.body.logId.trim() ? req.body.logId.trim() : undefined;
      const result = await repo.undoLastFlashcardReview(viewerId, logId);
      res.json({
        ...result,
        restoredCard: result.restoredCard ? annotateCard(result.restoredCard, viewerId, isAdmin) : null,
      });
    } catch (err) {
      console.error('POST /api/flashcards/reviews/undo error:', err);
      res.status(500).json({ error: 'Failed to undo flashcard review.' });
    }
  });

  // -------------------------------------------------------------------------
  // Cards Browser & CRUD
  // -------------------------------------------------------------------------
  app.get('/api/flashcards/cards', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const stateParam = typeof req.query.state === 'string' ? req.query.state : undefined;
      const validStates = new Set(['new', 'learning', 'review', 'relearning', 'suspended', 'leech', 'due']);
      const flagParam = typeof req.query.flagColor === 'string' ? req.query.flagColor : undefined;
      const validFlags = new Set(['none', 'red', 'orange', 'green', 'blue']);

      const result = await repo.listFlashcards(viewerId, {
        deckId: typeof req.query.deckId === 'string' && req.query.deckId.trim() ? req.query.deckId.trim() : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        tag: typeof req.query.tag === 'string' && req.query.tag.trim() ? req.query.tag.trim() : undefined,
        state: stateParam && validStates.has(stateParam)
          ? (stateParam as 'new' | 'learning' | 'review' | 'relearning' | 'suspended' | 'leech' | 'due')
          : undefined,
        flagColor: flagParam && validFlags.has(flagParam) ? (flagParam as FlashcardFlagColor) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 50,
      });
      res.json({
        ...result,
        items: result.items.map((i) => annotateCard(i, viewerId, isAdmin)),
      });
    } catch (err) {
      console.error('GET /api/flashcards/cards error:', err);
      res.status(500).json({ error: 'Failed to load flashcards.' });
    }
  });

  app.post('/api/flashcards/cards', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin, authorOwnerId } = resolveViewer(req);
      const body = req.body ?? {};
      const front = typeof body.front === 'string' ? body.front.trim() : '';
      const back = typeof body.back === 'string' ? body.back.trim() : '';
      const cardType = body.cardType === 'cloze' ? 'cloze' : body.cardType === 'basic' ? 'basic' : undefined;
      if (!front) {
        res.status(400).json({ error: 'Card front is required.' });
        return;
      }
      if (cardType !== 'cloze' && !front.includes('{{c') && !back) {
        res.status(400).json({ error: 'Card back is required for basic cards.' });
        return;
      }
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : undefined;
      const saved = await repo.createOrUpdateFlashcard(authorOwnerId, {
        cardId: typeof body.cardId === 'string' && body.cardId.trim() ? body.cardId.trim() : undefined,
        deckId: typeof body.deckId === 'string' && body.deckId.trim() ? body.deckId.trim() : undefined,
        deckName: typeof body.deckName === 'string' && body.deckName.trim() ? body.deckName.trim() : undefined,
        cardType,
        front,
        back,
        extra: typeof body.extra === 'string' ? body.extra : undefined,
        visual: body.visual && typeof body.visual === 'object' ? body.visual : undefined,
        backVisual: body.backVisual && typeof body.backVisual === 'object' ? body.backVisual : undefined,
        check: body.check !== undefined ? normalizeFlashcardSpotCheck(body.check) : undefined,
        tags,
        sourceQuestionId: typeof body.sourceQuestionId === 'string' ? body.sourceQuestionId : undefined,
        suspended: typeof body.suspended === 'boolean' ? body.suspended : undefined,
        flagColor: body.flagColor !== undefined ? normalizeFlashcardFlag(body.flagColor) : undefined,
      });
      const item = (authorOwnerId !== viewerId ? await repo.getFlashcard(viewerId, saved.card.cardId) : null) ?? saved;
      res.status(201).json({ item: annotateCard(item, viewerId, isAdmin) });
    } catch (err) {
      console.error('POST /api/flashcards/cards error:', err);
      res.status(500).json({ error: 'Failed to save flashcard.' });
    }
  });

  app.patch('/api/flashcards/cards/:cardId', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const body = req.body ?? {};
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : undefined;
      const buriedUntilIso = body.buryForToday === true
        ? new Date(Date.now() + 20 * 3600_000).toISOString()
        : body.buriedUntilIso !== undefined
          ? (body.buriedUntilIso === null ? null : String(body.buriedUntilIso))
          : undefined;
      const item = await repo.patchFlashcard(viewerId, req.params.cardId, {
        deckId: typeof body.deckId === 'string' ? body.deckId : undefined,
        cardType: body.cardType === 'cloze' || body.cardType === 'basic' ? body.cardType : undefined,
        front: typeof body.front === 'string' ? body.front : undefined,
        back: typeof body.back === 'string' ? body.back : undefined,
        extra: typeof body.extra === 'string' ? body.extra : undefined,
        visual: body.visual === null ? null : body.visual && typeof body.visual === 'object' ? body.visual : undefined,
        backVisual:
          body.backVisual === null
            ? null
            : body.backVisual && typeof body.backVisual === 'object'
              ? body.backVisual
              : undefined,
        check: body.check === null ? null : body.check !== undefined ? normalizeFlashcardSpotCheck(body.check) : undefined,
        tags,
        suspended: typeof body.suspended === 'boolean' ? body.suspended : undefined,
        buriedUntilIso,
        flagColor: body.flagColor !== undefined ? normalizeFlashcardFlag(body.flagColor) : undefined,
        resetProgress: body.resetProgress === true,
        allowSharedEdit: isAdmin,
      });
      if (!item) {
        res.status(404).json({ error: 'Flashcard not found.' });
        return;
      }
      res.json({ item: annotateCard(item, viewerId, isAdmin) });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Forbidden:')) {
        res.status(403).json({ error: err.message });
        return;
      }
      console.error('PATCH /api/flashcards/cards/:cardId error:', err);
      res.status(500).json({ error: 'Failed to update flashcard.' });
    }
  });

  app.delete('/api/flashcards/cards/:cardId', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const existing = await repo.getFlashcard(viewerId, req.params.cardId);
      if (!existing) {
        res.status(404).json({ error: 'Flashcard not found.' });
        return;
      }
      if (existing.card.ownerId === SHARED_FLASHCARD_OWNER_ID && !isAdmin) {
        res.status(403).json({ error: 'Shared cards can only be deleted by an admin.' });
        return;
      }
      const deleted = await repo.deleteFlashcard(existing.card.ownerId, req.params.cardId);
      if (!deleted) {
        res.status(404).json({ error: 'Flashcard not found.' });
        return;
      }
      res.json({ ok: true, cardId: req.params.cardId });
    } catch (err) {
      console.error('DELETE /api/flashcards/cards/:cardId error:', err);
      res.status(500).json({ error: 'Failed to delete flashcard.' });
    }
  });

  // -------------------------------------------------------------------------
  // Stats & Bulk Import
  // -------------------------------------------------------------------------
  app.post('/api/flashcards/progress/reset', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId, isAdmin } = resolveViewer(req);
      const requestedTarget = typeof req.body?.ownerId === 'string' ? req.body.ownerId.trim() : '';
      if (requestedTarget && requestedTarget !== viewerId && !isAdmin) {
        res.status(403).json({ error: 'Only admins can reset another learner’s flashcard progress.' });
        return;
      }
      const targetId = requestedTarget || viewerId;
      const result = await repo.resetFlashcardProgress(targetId);
      void runLearnerSrsMaintenance(repo, targetId, { force: true }).catch(() => {});
      res.json({ ok: true, ownerId: targetId, ...result });
    } catch (err) {
      console.error('POST /api/flashcards/progress/reset error:', err);
      res.status(500).json({ error: 'Failed to reset flashcard progress.' });
    }
  });

  app.get('/api/flashcards/stats', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { viewerId } = resolveViewer(req);
      const stats = await repo.getFlashcardStats(viewerId);
      res.json(stats);
    } catch (err) {
      console.error('GET /api/flashcards/stats error:', err);
      res.status(500).json({ error: 'Failed to load flashcard stats.' });
    }
  });

  app.post('/api/flashcards/import', requireFlashcardsAccess, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { authorOwnerId } = resolveViewer(req);
      const dryRun = req.body?.dryRun === true;
      const payload = req.body?.manifest ?? req.body;
      const validated = validateFlashcardManifest(payload);
      if (!validated.valid || !validated.manifest) {
        res.status(400).json({ error: 'Invalid flashcard manifest.', errors: validated.errors, warnings: validated.warnings });
        return;
      }
      const result = await repo.importFlashcardsManifest(authorOwnerId, validated.manifest, { dryRun });
      res.json({ ok: true, result });
    } catch (err) {
      console.error('POST /api/flashcards/import error:', err);
      res.status(500).json({ error: 'Failed to import flashcards.' });
    }
  });
}
