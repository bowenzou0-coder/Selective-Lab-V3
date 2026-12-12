import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { AUTH_COOKIE_NAME, signSessionToken } from './auth.ts';
import { MemoryRepository } from './storage/memoryRepository.ts';
import { JOY_FLASHCARD_EMAIL, JOY_FLASHCARD_OWNER_ID } from '../shared/flashcards.ts';

async function startTestServer() {
  const repo = new MemoryRepository();
  const { app } = await createApp({ repo, skipVite: true, skipSeed: true });
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    repo,
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function cookieFor(identity: Parameters<typeof signSessionToken>[0]): string {
  return `${AUTH_COOKIE_NAME}=${signSessionToken(identity)}`;
}

test('Flashcards API strictly enforces Joy Zou + Admin access control', async () => {
  const prevAdmins = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = 'admin.test@gmail.com';
  const srv = await startTestServer();
  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${srv.baseUrl}/api/flashcards/decks`);
    assert.equal(unauth.status, 401);

    // 2. Other student -> flashcardsEnabled: false & 404 on /api/flashcards/*
    const otherCookie = cookieFor({
      role: 'student',
      studentId: 'google_999999999999999999999',
      email: 'someone.else@gmail.com',
      googleSub: '999999999999999999999',
      authMethod: 'google',
    });
    const otherMe = await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: otherCookie } }).then((r) => r.json());
    assert.equal(otherMe.flashcardsEnabled, false);
    const otherDecks = await fetch(`${srv.baseUrl}/api/flashcards/decks`, { headers: { Cookie: otherCookie } });
    assert.equal(otherDecks.status, 404);

    // 3. Joy Zou -> flashcardsEnabled: true & 200
    const joyCookie = cookieFor({
      role: 'student',
      studentId: JOY_FLASHCARD_OWNER_ID,
      email: JOY_FLASHCARD_EMAIL,
      googleSub: '118256779606068039729',
      authMethod: 'google',
    });
    const joyMe = await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: joyCookie } }).then((r) => r.json());
    assert.equal(joyMe.flashcardsEnabled, true);
    const joyDecks = await fetch(`${srv.baseUrl}/api/flashcards/decks`, { headers: { Cookie: joyCookie } });
    assert.equal(joyDecks.status, 200);

    // 4. Admin -> flashcardsEnabled: true & shares Joy's collection
    const adminCookie = cookieFor({
      role: 'admin',
      studentId: 'google_admin_sub_12345',
      email: 'admin.test@gmail.com',
      googleSub: 'admin_sub_12345',
      authMethod: 'google',
    });
    const adminMe = await fetch(`${srv.baseUrl}/api/auth/me`, { headers: { Cookie: adminCookie } }).then((r) => r.json());
    assert.equal(adminMe.flashcardsEnabled, true);

    const created = await fetch(`${srv.baseUrl}/api/flashcards/cards`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId: 'sync_test_1',
        deckName: 'Selective::Maths',
        front: 'What is 15^2?',
        back: '225',
        tags: ['squares'],
      }),
    });
    assert.equal(created.status, 201);

    // Immediately visible to Joy without extra sync step
    const joyQueue = await fetch(`${srv.baseUrl}/api/flashcards/queue`, {
      headers: { Cookie: joyCookie },
    }).then((r) => r.json());
    assert.equal(joyQueue.items.length, 1);
    assert.equal(joyQueue.items[0].card.cardId, 'sync_test_1');
    assert.equal(joyQueue.items[0].canEdit, false);

    // Joy reviews the shared card -> Joy's stats update, Admin's stats stay at 0!
    const joyRev = await fetch(`${srv.baseUrl}/api/flashcards/reviews`, {
      method: 'POST',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId: 'sync_test_1', rating: 4, durationMs: 2500 }),
    });
    assert.equal(joyRev.status, 200);
    const [joyStats, adminStats, adminQueue] = await Promise.all([
      fetch(`${srv.baseUrl}/api/flashcards/stats`, { headers: { Cookie: joyCookie } }).then((r) => r.json()),
      fetch(`${srv.baseUrl}/api/flashcards/stats`, { headers: { Cookie: adminCookie } }).then((r) => r.json()),
      fetch(`${srv.baseUrl}/api/flashcards/queue`, { headers: { Cookie: adminCookie } }).then((r) => r.json()),
    ]);
    const hub = await fetch(`${srv.baseUrl}/api/flashcards/decks`, { headers: { Cookie: joyCookie } }).then((r) => r.json());
    assert.deepEqual(hub.stats.heatmap, joyStats.heatmap);
    assert.equal(hub.stats.todayReviewed, 1);
    assert.equal(hub.todayQueue.total, 0);
    const page = await fetch(`${srv.baseUrl}/api/flashcards/cards?search=missing-card`, { headers: { Cookie: joyCookie } }).then((r) => r.json());
    assert.equal(page.items.length, 0);
    assert.deepEqual(page.decks, hub.decks.map(({ deckId, name }: { deckId: string; name: string }) => ({ deckId, name })));
    assert.equal(joyStats.todayReviewed, 1);
    assert.equal(adminStats.todayReviewed, 0);
    assert.equal(adminQueue.items.length, 1);
    assert.equal(adminQueue.items[0].state.state, 'new');
    assert.equal(adminQueue.items[0].canEdit, true);

    // Joy flags/suspends a shared card -> isolated to Joy only, Admin still sees it unsuspended & unflagged
    const joyFlag = await fetch(`${srv.baseUrl}/api/flashcards/cards/sync_test_1`, {
      method: 'PATCH',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ flagColor: 'red', suspended: true }),
    });
    assert.equal(joyFlag.status, 200);
    const adminQueueAfterFlag = await fetch(`${srv.baseUrl}/api/flashcards/queue`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(adminQueueAfterFlag.items.length, 1);
    assert.equal(adminQueueAfterFlag.items[0].card.flagColor, 'none');
    assert.equal(adminQueueAfterFlag.items[0].card.suspended, false);

    // Joy cannot edit content or delete a shared card (403), but can add & delete her own personal card
    const forbiddenEdit = await fetch(`${srv.baseUrl}/api/flashcards/cards/sync_test_1`, {
      method: 'PATCH',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ front: 'Hacked front' }),
    });
    assert.equal(forbiddenEdit.status, 403);
    const forbiddenDel = await fetch(`${srv.baseUrl}/api/flashcards/cards/sync_test_1`, {
      method: 'DELETE',
      headers: { Cookie: joyCookie },
    });
    assert.equal(forbiddenDel.status, 403);

    const personalCreate = await fetch(`${srv.baseUrl}/api/flashcards/cards`, {
      method: 'POST',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cardId: 'joy_personal_1',
        deckName: 'Selective::Maths',
        front: 'My personal reminder',
        back: 'Check units!',
      }),
    });
    assert.equal(personalCreate.status, 201);
    const adminCards = await fetch(`${srv.baseUrl}/api/flashcards/cards`, {
      headers: { Cookie: adminCookie },
    }).then((r) => r.json());
    assert.equal(adminCards.items.some((i: { card: { cardId: string } }) => i.card.cardId === 'joy_personal_1'), false);

    const personalDel = await fetch(`${srv.baseUrl}/api/flashcards/cards/joy_personal_1`, {
      method: 'DELETE',
      headers: { Cookie: joyCookie },
    });
    assert.equal(personalDel.status, 200);

    // Admin reviews sync_test_1, then resets ONLY their own flashcard progress -> Joy's review stays intact!
    await fetch(`${srv.baseUrl}/api/flashcards/reviews`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId: 'sync_test_1', rating: 3, durationMs: 2000 }),
    });
    const resetRes = await fetch(`${srv.baseUrl}/api/flashcards/progress/reset`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.clearedStates, 1);
    assert.equal(resetRes.clearedLogs, 1);

    const [adminStatsAfterReset, joyStatsAfterReset] = await Promise.all([
      fetch(`${srv.baseUrl}/api/flashcards/stats`, { headers: { Cookie: adminCookie } }).then((r) => r.json()),
      fetch(`${srv.baseUrl}/api/flashcards/stats`, { headers: { Cookie: joyCookie } }).then((r) => r.json()),
    ]);
    assert.equal(adminStatsAfterReset.todayReviewed, 0);
    assert.equal(joyStatsAfterReset.todayReviewed, 1);
  } finally {
    if (prevAdmins === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = prevAdmins;
    await srv.close();
  }
});

test('Flashcards lifecycle: review, undo, idempotent re-import preserves FSRS, delete & backup round-trip', async () => {
  const srv = await startTestServer();
  try {
    const joyCookie = cookieFor({
      role: 'student',
      studentId: JOY_FLASHCARD_OWNER_ID,
      email: JOY_FLASHCARD_EMAIL,
      googleSub: '118256779606068039729',
      authMethod: 'google',
    });

    // Import 2 cards
    const imp = await fetch(`${srv.baseUrl}/api/flashcards/import`, {
      method: 'POST',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decks: [{ name: 'Selective::Reading', section: 'READ' }],
        cards: [
          { cardId: 'vocab_1', deck: 'Selective::Reading', front: 'Define "ephemeral"', back: 'Lasting for a very short time' },
          { cardId: 'vocab_2', deck: 'Selective::Reading', cardType: 'cloze', front: 'A {{c1::metaphor}} compares two things without like or as.' },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(imp.ok, true);
    assert.equal(imp.result.cardsCreated, 2);

    // Review vocab_1 as Easy (graduates to review)
    const rev = await fetch(`${srv.baseUrl}/api/flashcards/reviews`, {
      method: 'POST',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId: 'vocab_1', rating: 4, durationMs: 3200 }),
    }).then((r) => r.json());
    assert.equal(rev.card.state.state, 'review');
    assert.equal(rev.card.state.reps, 1);

    // Re-import vocab_1 with updated wording -> FSRS state must remain intact
    const reimp = await fetch(`${srv.baseUrl}/api/flashcards/import`, {
      method: 'POST',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cards: [
          { cardId: 'vocab_1', deck: 'Selective::Reading', front: 'Define "ephemeral" (adj.)', back: 'Short-lived; transitory' },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(reimp.result.cardsUpdated, 1);

    const cardAfterReimp = await srv.repo.getFlashcard(JOY_FLASHCARD_OWNER_ID, 'vocab_1');
    assert.equal(cardAfterReimp?.card.front, 'Define "ephemeral" (adj.)');
    assert.equal(cardAfterReimp?.state.state, 'review');
    assert.equal(cardAfterReimp?.state.reps, 1);

    // Undo review -> restores card to new state
    const undo = await fetch(`${srv.baseUrl}/api/flashcards/reviews/undo`, {
      method: 'POST',
      headers: { Cookie: joyCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ logId: rev.logId }),
    }).then((r) => r.json());
    assert.equal(undo.undone, true);
    assert.equal(undo.restoredCard.state.state, 'new');
    assert.equal(undo.restoredCard.state.reps, 0);

    // Stats endpoint returns 84-day heatmap & 7-day forecast
    const stats = await fetch(`${srv.baseUrl}/api/flashcards/stats`, {
      headers: { Cookie: joyCookie },
    }).then((r) => r.json());
    assert.equal(stats.totalCards, 2);
    assert.equal(stats.heatmap.length, 84);
    assert.equal(stats.forecast7d.length, 7);

    // Backup & restore round-trip
    const backup = await srv.repo.exportFullBackup();
    assert.equal(backup.flashcardCards?.length, 2);
    const freshRepo = new MemoryRepository();
    const restored = await freshRepo.restoreFullBackup(backup, { dryRun: false });
    assert.equal(restored.valid, true);
    assert.equal(restored.applied.flashcardCards, 2);

    // Delete card
    const del = await fetch(`${srv.baseUrl}/api/flashcards/cards/vocab_2`, {
      method: 'DELETE',
      headers: { Cookie: joyCookie },
    });
    assert.equal(del.status, 200);
    assert.equal(await srv.repo.getFlashcard(JOY_FLASHCARD_OWNER_ID, 'vocab_2'), null);

    // backVisual round-trip via import + queue, and automated SRS health endpoint
    const prevAdmins = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = 'admin.test@gmail.com';
    try {
      const adminCookie = cookieFor({
        role: 'admin',
        studentId: 'google_admin_sub_12345',
        email: 'admin.test@gmail.com',
        googleSub: 'admin_sub_12345',
        authMethod: 'google',
      });
      const impBack = await fetch(`${srv.baseUrl}/api/flashcards/import`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cards: [
            {
              cardId: 'cube_net_back_test',
              deck: 'Maths',
              front: 'What two patterns make a cube net invalid? [2]',
              back: '• 2×2 block\n• 4-in-a-row same side',
              backVisual: {
                visualType: 'inline_svg',
                svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect width="100" height="50"/></svg>',
                altText: 'Invalid cube nets',
              },
            },
          ],
        }),
      });
      assert.equal(impBack.status, 200);
      const fetchedCard = await srv.repo.getFlashcard(JOY_FLASHCARD_OWNER_ID, 'cube_net_back_test');
      assert.equal(fetchedCard?.card.backVisual?.visualType, 'inline_svg');

      const healthRes = await fetch(`${srv.baseUrl}/api/admin/srs-health?studentId=${JOY_FLASHCARD_OWNER_ID}`, {
        headers: { Cookie: adminCookie },
      });
      assert.equal(healthRes.status, 200);
      const healthJson = await healthRes.json();
      assert.equal(healthJson.studentId, JOY_FLASHCARD_OWNER_ID);
      assert.equal(healthJson.srsHealth.flashcards.status, 'insufficient_data');
      assert.equal(typeof healthJson.srsHealth.questionBank.spacedWeightMultiplier, 'number');

      const optRes = await fetch(`${srv.baseUrl}/api/admin/srs-health/optimize`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: JOY_FLASHCARD_OWNER_ID }),
      });
      assert.equal(optRes.status, 200);
      const optJson = await optRes.json();
      assert.equal(optJson.ok, true);
    } finally {
      if (prevAdmins === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevAdmins;
    }
  } finally {
    await srv.close();
  }
});
