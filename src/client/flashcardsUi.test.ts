import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlashcardDeckSummary, FlashcardWithState } from '../shared/flashcards.ts';
import { DEFAULT_FLASHCARD_DECK_CONFIG } from '../shared/flashcards.ts';
import type { MarkingResult, StudentQuestionView } from '../shared/contracts.ts';
import {
  buildDeckTree,
  buildSelectiveFlashcardDraft,
  cardStatus,
  countsAfterRating,
  countsRestored,
  deckTreeTotals,
  heatmapWeeks,
  localizeInterval,
  parseFlashcardsStudyPath,
  plainCardText,
  shouldRequeue,
  wrapCloze,
} from './components/flashcards/flashcardUtils.ts';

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
