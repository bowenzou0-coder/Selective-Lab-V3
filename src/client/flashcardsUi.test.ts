import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlashcardDeckSummary, FlashcardWithState } from '../shared/flashcards.ts';
import { DEFAULT_FLASHCARD_DECK_CONFIG } from '../shared/flashcards.ts';
import type { MarkingResult, StudentQuestionView } from '../shared/contracts.ts';
import {
  buildDeckTree,
  buildSelectiveFlashcardDraft,
  buildShuffledSpotCheck,
  cardStatus,
  countsAfterRating,
  countsRestored,
  deckTreeTotals,
  estimateSessionMinutes,
  heatmapWeeks,
  localizeInterval,
  parseFlashcardsStudyPath,
  plainCardText,
  shouldRequeue,
  shouldTriggerSpotCheck,
  wrapCloze,
} from './components/flashcards/flashcardUtils.ts';
import { buildFlashcardStats, buildStudyQueue } from '../server/storage/flashcardsLogic.ts';

const ISO = '2026-12-10T00:00:00.000Z';

function deck(name: string, counts: Partial<FlashcardDeckSummary> = {}): FlashcardDeckSummary {
  return {
    deckId: name.toLowerCase().replace(/::/g, '__'),
    ownerId: 'joy',
    name,
    description: '',
    section: 'GENERAL',
    config: DEFAULT_FLASHCARD_DECK_CONFIG,
    sortOrder: 0,
    archived: false,
    createdAtIso: ISO,
    updatedAtIso: ISO,
    totalCards: 0,
    newCount: 0,
    learningCount: 0,
    dueCount: 0,
    suspendedCount: 0,
    leechCount: 0,
    masteredCount: 0,
    ...counts,
  };
}

function card(state: FlashcardWithState['state']['state'], extra: Partial<FlashcardWithState> = {}): FlashcardWithState {
  const preview = (intervalMs: number) => ({ intervalMs, intervalLabel: '', dueAtIso: ISO });
  return {
    card: {
      cardId: 'c1',
      deckId: 'd',
      ownerId: 'joy',
      cardType: 'basic',
      front: 'Q',
      back: 'A',
      extra: '',
      tags: [],
      suspended: false,
      buriedUntilIso: null,
      flagColor: 'none',
      createdAtIso: ISO,
      updatedAtIso: ISO,
    },
    state: {
      cardId: 'c1',
      ownerId: 'joy',
      updatedAtIso: ISO,
      state,
      dueAtIso: ISO,
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      learningStep: 0,
      lastReviewAtIso: null,
    },
    deckName: 'd',
    deckSection: 'GENERAL',
    isLeech: false,
    previews: { 1: preview(60_000), 2: preview(6 * 60_000), 3: preview(20 * 60_000), 4: preview(86_400_000) },
    ...extra,
  };
}

test('study path parser matches the review room only', () => {
  assert.deepEqual(parseFlashcardsStudyPath('/flashcards/study'), { deckId: undefined });
  assert.deepEqual(parseFlashcardsStudyPath('/flashcards/study/maths__fractions'), { deckId: 'maths__fractions' });
  assert.deepEqual(parseFlashcardsStudyPath('/flashcards/study/a%20b/'), { deckId: 'a b' });
  assert.equal(parseFlashcardsStudyPath('/flashcards'), null);
  assert.equal(parseFlashcardsStudyPath('/flashcards/browse'), null);
});

test('deck tree nests Parent::Child, sums missing parents and never double counts', () => {
  const rows = buildDeckTree([
    deck('Selective::Mathematics', { newCount: 3, dueCount: 2, section: 'MATH' }),
    deck('Selective::Reading', { newCount: 1, learningCount: 4, section: 'READ' }),
    deck('Vocab', { dueCount: 5 }),
    deck('Vocab::Latin', { dueCount: 2 }),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.label, r.depth, r.deck ? 'deck' : 'group']),
    [
      ['Selective', 0, 'group'],
      ['Mathematics', 1, 'deck'],
      ['Reading', 1, 'deck'],
      ['Vocab', 0, 'deck'],
      ['Latin', 1, 'deck'],
    ]
  );
  const parent = rows[0];
  assert.equal(parent.newCount, 4);
  assert.equal(parent.learningCount, 4);
  assert.equal(parent.dueCount, 2);
  assert.equal(parent.section, 'GENERAL');
  // Real parents keep the server's subtree counts (Vocab already includes Latin).
  assert.equal(rows[3].dueCount, 5);
  assert.deepEqual(deckTreeTotals(rows), { new: 4, learning: 4, due: 7 });
});

test('ratings within the 20-minute learn-ahead requeue and counts round-trip on failure', () => {
  const fresh = card('new');
  assert.equal(shouldRequeue(fresh, 1), true);
  assert.equal(shouldRequeue(fresh, 3), true);
  assert.equal(shouldRequeue(fresh, 4), false);
  const before = { new: 5, learning: 1, due: 3 };
  const after = countsAfterRating(before, fresh, true);
  assert.deepEqual(after, { new: 4, learning: 2, due: 3 });
  assert.deepEqual(countsRestored(after, fresh, true), before);
  const review = card('review');
  assert.deepEqual(countsAfterRating(before, review, false), { new: 5, learning: 1, due: 2 });
});

test('card status prefers suspended, then leech, then schedule', () => {
  const now = Date.parse(ISO);
  assert.equal(cardStatus(card('review'), now), 'due');
  assert.equal(cardStatus(card('review', { state: { ...card('review').state, dueAtIso: '2027-01-01T00:00:00.000Z' } }), now), 'review');
  assert.equal(cardStatus(card('relearning'), now), 'learning');
  assert.equal(cardStatus(card('review', { isLeech: true }), now), 'leech');
  const suspended = card('new');
  suspended.card.suspended = true;
  assert.equal(cardStatus({ ...suspended, isLeech: true }, now), 'suspended');
});

test('cloze helpers wrap selections with the next ordinal and strip markup for snippets', () => {
  const first = wrapCloze('The capital is Paris', 15, 20);
  assert.equal(first.text, 'The capital is {{c1::Paris}}');
  assert.equal(first.text.slice(first.selectionStart, first.selectionEnd), 'Paris');
  const second = wrapCloze(first.text, 4, 11);
  assert.equal(second.text, 'The {{c2::capital}} is {{c1::Paris}}');
  assert.equal(wrapCloze('x', 1, 1).text, 'x{{c1::}}');
  assert.equal(plainCardText('The {{c2::capital::city}} is **{{c1::Paris}}**'), 'The capital is Paris');
});

test('heatmap columns run Monday to Sunday and blank out days after today', () => {
  const weeks = heatmapWeeks([{ date: '2026-12-10', count: 7 }], '2026-12-10'); // a Thursday
  assert.equal(weeks.length, 12);
  const last = weeks[11];
  assert.equal(last[0]?.date, '2026-12-07');
  assert.equal(last[3]?.count, 7);
  assert.equal(last[4], null);
  assert.equal(weeks[0][0]?.date, '2026-09-21');
});

test('intervals localise to Chinese units', () => {
  assert.equal(localizeInterval('10m', false), '10m');
  assert.equal(localizeInterval('10m', true), '10分钟');
  assert.equal(localizeInterval('1.5mo', true), '1.5个月');
  assert.equal(localizeInterval('3d', true), '3天');
});

test('save-to-flashcards draft uses the first missed part, its correct option and explanation', () => {
  const question = {
    questionId: 'q1',
    section: 'MATH',
    formatType: 'MATH_MCQ',
    stemPrefix: 'A shop sells pens.',
    parts: [
      { partId: 'p1', partIndex: 0, promptText: 'How many?', skillId: 'MATH.NUM.A', options: [], difficultyInitial: 3, targetTimeSec: 60, cognitiveDemand: 'apply' },
      {
        partId: 'p2',
        partIndex: 1,
        promptText: ' What is the cost? ',
        skillId: 'MATH.RAT.B',
        options: [{ key: 'A', text: '$3' }, { key: 'B', text: '$4 ' }],
        difficultyInitial: 3,
        targetTimeSec: 60,
        cognitiveDemand: 'apply',
      },
    ],
  } as unknown as StudentQuestionView;
  const results: MarkingResult[] = [
    { partId: 'p1', isCorrect: true, selectedAnswer: 'A', correctAnswerKey: 'A', workedExplanation: 'ok' },
    { partId: 'p2', isCorrect: false, selectedAnswer: 'A', correctAnswerKey: 'B', workedExplanation: ' 2 pens at $2. ' },
  ];
  const draft = buildSelectiveFlashcardDraft(question, results);
  assert.equal(draft.deckName, 'Selective::Mathematics');
  assert.equal(draft.front, 'A shop sells pens.\n\nWhat is the cost?');
  assert.equal(draft.back, '**B. $4**\n\n2 pens at $2.');
  assert.deepEqual(draft.tags, ['math', 'MATH.RAT.B']);
  assert.equal(draft.sourceQuestionId, 'q1');
});

test('shouldTriggerSpotCheck enforces Easy, >=7d graduations, and unpredictable Good checks', () => {
  const day = 86_400_000;
  const withCheck = {
    card: {
      cardId: 'c1',
      check: {
        prompt: 'Triangle b=10, h=6?',
        options: ['30', '60', '16', '20'] as [string, string, string, string],
        correctIndex: 0,
      },
    },
    previews: {
      1: { intervalMs: 60_000, intervalLabel: '1m', dueAtIso: ISO },
      2: { intervalMs: 600_000, intervalLabel: '10m', dueAtIso: ISO },
      3: { intervalMs: day, intervalLabel: '1d', dueAtIso: ISO },
      4: { intervalMs: 4 * day, intervalLabel: '4d', dueAtIso: ISO },
    },
  } as unknown as FlashcardWithState;

  assert.equal(shouldTriggerSpotCheck({ item: withCheck, rating: 1, uncheckedGoodCount: 5, randomValue: 0 }), false);
  assert.equal(shouldTriggerSpotCheck({ item: withCheck, rating: 2, uncheckedGoodCount: 5, randomValue: 0 }), false);
  assert.equal(shouldTriggerSpotCheck({ item: withCheck, rating: 4, uncheckedGoodCount: 0, randomValue: 0.99 }), true);
  assert.equal(shouldTriggerSpotCheck({ item: withCheck, rating: 3, uncheckedGoodCount: 0, randomValue: 0.25 }), true);
  assert.equal(shouldTriggerSpotCheck({ item: withCheck, rating: 3, uncheckedGoodCount: 0, randomValue: 0.5 }), false);
  assert.equal(shouldTriggerSpotCheck({ item: withCheck, rating: 3, uncheckedGoodCount: 3, randomValue: 0.99 }), true);
  const graduating = {
    ...withCheck,
    previews: { ...withCheck.previews, 3: { intervalMs: 10 * day, intervalLabel: '10d', dueAtIso: ISO } },
  } as unknown as FlashcardWithState;
  assert.equal(shouldTriggerSpotCheck({ item: graduating, rating: 3, uncheckedGoodCount: 0, randomValue: 0.99 }), true);
  const noCheck = { ...withCheck, card: { cardId: 'c2' } } as unknown as FlashcardWithState;
  assert.equal(shouldTriggerSpotCheck({ item: noCheck, rating: 4, uncheckedGoodCount: 5, randomValue: 0 }), false);
});

test('buildShuffledSpotCheck preserves exactly one correct option and estimateSessionMinutes rounds cleanly', () => {
  const shuffled = buildShuffledSpotCheck(
    {
      prompt: 'Test?',
      options: ['Right', 'Wrong 1', 'Wrong 2', 'Wrong 3'],
      correctIndex: 0,
      explanation: 'Because.',
    },
    () => 0.1
  );
  assert.deepEqual(shuffled.options.map((o) => o.key), ['A', 'B', 'C', 'D']);
  assert.equal(shuffled.options.filter((o) => o.isCorrect).length, 1);
  assert.equal(shuffled.options.find((o) => o.isCorrect)?.text, 'Right');
  assert.equal(estimateSessionMinutes(0), 0);
  assert.equal(estimateSessionMinutes(12), 4);
});

test('buildStudyQueue interleaves new cards across sections respecting 5/day cap and tracks integrity stats', () => {
  const nowIso = '2026-12-11T04:00:00.000Z';
  const mkDeck = (deckId: string, name: string, section: 'MATH' | 'THINK' | 'READ' | 'WRIT', newPerDay: number) => ({
    deckId,
    ownerId: 'u1',
    name,
    description: '',
    section,
    config: { ...DEFAULT_FLASHCARD_DECK_CONFIG, newPerDay },
    sortOrder: 0,
    archived: false,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  });
  const mkCard = (cardId: string, deckId: string) => ({
    cardId,
    deckId,
    ownerId: 'u1',
    cardType: 'basic' as const,
    front: `${cardId} front`,
    back: `${cardId} back`,
    extra: '',
    tags: [],
    suspended: false,
    buriedUntilIso: null,
    flagColor: 'none' as const,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  });
  const decks = [
    mkDeck('d_m1', 'Maths::Formulas', 'MATH', 3),
    mkDeck('d_m2', 'Maths::Patterns', 'MATH', 2),
    mkDeck('d_t', 'Thinking::Logic', 'THINK', 2),
    mkDeck('d_r', 'Reading::Tone', 'READ', 2),
    mkDeck('d_w', 'Writing', 'WRIT', 1),
  ];
  const cards = [
    mkCard('m1a', 'd_m1'),
    mkCard('m2a', 'd_m2'),
    mkCard('t1', 'd_t'),
    mkCard('r1', 'd_r'),
    mkCard('w1', 'd_w'),
    mkCard('t2', 'd_t'),
  ];
  // Default 15/day cap returns all 6 available new cards interleaved across sections.
  const defaultQueue = buildStudyQueue({ decks, cards, statesByCardId: new Map(), todayLogs: [], nowIso });
  assert.deepEqual(
    defaultQueue.items.map((i) => i.card.cardId),
    ['m1a', 't1', 'r1', 'w1', 'm2a', 't2']
  );

  // User-configured dailyNewLimit (e.g. 5/day) caps Today's session cleanly.
  const queue = buildStudyQueue({ decks, cards, statesByCardId: new Map(), todayLogs: [], nowIso, dailyNewLimit: 5 });
  assert.deepEqual(
    queue.items.map((i) => i.card.cardId),
    ['m1a', 't1', 'r1', 'w1', 'm2a']
  );
  assert.deepEqual(queue.counts.bySection, { MATH: 2, THINK: 1, READ: 1, WRIT: 1 });

  // After finishing Today's 5 global new cards, Today's session has 0 new left (no carryover/overflow),
  // while opening a specific deck with remaining per-deck budget still allows extra study.
  const fiveNewLogs = queue.items.map((item, idx) => ({
    logId: `nl_${idx}`,
    cardId: item.card.cardId,
    ownerId: 'u1',
    rating: 3 as const,
    stateBefore: 'new' as const,
    stateAfter: 'learning' as const,
    prevState: {} as never,
    durationMs: 3000,
    reviewedAtIso: nowIso,
  }));
  const globalAfter5 = buildStudyQueue({ decks, cards, statesByCardId: new Map(), todayLogs: fiveNewLogs, nowIso, dailyNewLimit: 5 });
  assert.equal(globalAfter5.counts.new, 0);
  const thinkingExtra = buildStudyQueue({
    decks,
    cards,
    statesByCardId: new Map(),
    todayLogs: fiveNewLogs,
    deckId: 'd_t',
    nowIso,
  });
  // Opening a specific subdeck directly has no new-card cap: all new cards in that subdeck are available.
  assert.equal(thinkingExtra.counts.new, 2);

  const stats = buildFlashcardStats({
    decks,
    cards,
    statesByCardId: new Map(),
    logs: [
      {
        logId: 'l1',
        cardId: 'm1a',
        ownerId: 'u1',
        rating: 3,
        stateBefore: 'review',
        stateAfter: 'review',
        prevState: {} as never,
        durationMs: 4000,
        reviewedAtIso: nowIso,
        spotCheck: 'passed',
        requestedRating: 3,
      },
      {
        logId: 'l2',
        cardId: 't1',
        ownerId: 'u1',
        rating: 1,
        stateBefore: 'review',
        stateAfter: 'relearning',
        prevState: {} as never,
        durationMs: 8000,
        reviewedAtIso: nowIso,
        spotCheck: 'failed',
        requestedRating: 4,
      },
    ],
    nowIso,
  });
  assert.equal(stats.medianDurationSec, 6);
  assert.equal(stats.spotCheckTotal30d, 2);
  assert.equal(stats.spotCheckPassed30d, 1);
});
