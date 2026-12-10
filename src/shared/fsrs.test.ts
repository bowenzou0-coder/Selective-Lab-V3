import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInitialFsrsState,
  formatIntervalLabel,
  previewFsrsRatings,
  scheduleFsrs,
} from './fsrs.ts';
import {
  extractClozeOrdinals,
  hasClozeSyntax,
  parseClozeSegments,
  validateFlashcardManifest,
} from './flashcards.ts';

test('FSRS-5: new card schedules learning steps and easy immediate graduation', () => {
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  const initial = createInitialFsrsState(new Date(now).toISOString());

  const previews = previewFsrsRatings(initial, now);
  assert.equal(previews[1].intervalLabel, '1m');
  assert.equal(previews[3].intervalLabel, '10m');
  assert.ok(previews[4].intervalMs >= 86_400_000, 'Easy should graduate to >= 1 day');

  const again = scheduleFsrs(initial, 1, now);
  assert.equal(again.nextState.state, 'learning');
  assert.equal(again.nextState.learningStep, 0);
  assert.equal(again.nextState.reps, 1);

  const easy = scheduleFsrs(initial, 4, now);
  assert.equal(easy.nextState.state, 'review');
  assert.ok(easy.nextState.scheduledDays >= 1);
  assert.ok(easy.nextState.stability > again.nextState.stability);
});

test('FSRS-5: learning graduation, review growth, and lapse to relearning', () => {
  const t0 = Date.parse('2026-06-01T00:00:00.000Z');
  let state = createInitialFsrsState(new Date(t0).toISOString());

  // Good on new -> learning step 1 (10m)
  state = scheduleFsrs(state, 3, t0).nextState;
  assert.equal(state.state, 'learning');
  assert.equal(state.learningStep, 1);

  // Good on step 1 -> graduates to review
  const t1 = t0 + 10 * 60_000;
  state = scheduleFsrs(state, 3, t1).nextState;
  assert.equal(state.state, 'review');
  const firstDays = state.scheduledDays;
  assert.ok(firstDays >= 1);

  // Recall on due date -> stability & interval increase
  const t2 = t1 + firstDays * 86_400_000;
  const reviewPreviews = previewFsrsRatings(state, t2);
  assert.ok(reviewPreviews[1].intervalMs < reviewPreviews[2].intervalMs);
  assert.ok(reviewPreviews[2].intervalMs <= reviewPreviews[3].intervalMs);
  assert.ok(reviewPreviews[3].intervalMs < reviewPreviews[4].intervalMs);

  const goodRecall = scheduleFsrs(state, 3, t2).nextState;
  assert.equal(goodRecall.state, 'review');
  assert.ok(goodRecall.scheduledDays >= firstDays);

  // Lapse -> increments lapses and enters relearning
  const t3 = t2 + goodRecall.scheduledDays * 86_400_000;
  const lapsed = scheduleFsrs(goodRecall, 1, t3).nextState;
  assert.equal(lapsed.state, 'relearning');
  assert.equal(lapsed.lapses, 1);
});

test('formatIntervalLabel produces compact Anki labels', () => {
  assert.equal(formatIntervalLabel(60_000), '1m');
  assert.equal(formatIntervalLabel(10 * 60_000), '10m');
  assert.equal(formatIntervalLabel(3 * 3600_000), '3h');
  assert.equal(formatIntervalLabel(5 * 86_400_000), '5d');
  assert.equal(formatIntervalLabel(60 * 86_400_000), '2mo');
  assert.equal(formatIntervalLabel(400 * 86_400_000), '1.1y');
});

test('cloze parser extracts ordinals, hints, and segments', () => {
  const text = 'The area of a triangle is {{c1::1/2 × base × height::formula}} in {{c2::cm2}}.';
  assert.equal(hasClozeSyntax(text), true);
  assert.deepEqual(extractClozeOrdinals(text), [1, 2]);
  const segments = parseClozeSegments(text);
  assert.equal(segments.length, 5);
  assert.deepEqual(segments[1], {
    kind: 'cloze',
    ordinal: 1,
    text: '1/2 × base × height',
    hint: 'formula',
  });
  assert.deepEqual(segments[3], {
    kind: 'cloze',
    ordinal: 2,
    text: 'cm2',
    hint: undefined,
  });
});

test('validateFlashcardManifest rejects missing fields and duplicates', () => {
  const bad = validateFlashcardManifest({
    cards: [
      { cardId: 'c1', deck: 'Maths', front: 'Q1', back: 'A1' },
      { cardId: 'c1', deck: 'Maths', front: 'Q2', back: '' },
    ],
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some((e) => e.includes('duplicate cardId')));
  assert.ok(bad.errors.some((e) => e.includes('requires "back"')));

  const good = validateFlashcardManifest({
    decks: [{ name: 'Maths::Geometry', section: 'MATH' }],
    cards: [
      { cardId: 'geo_1', deck: 'Maths::Geometry', front: 'Sum of angles in a triangle?', back: '180°', tags: ['angles'] },
      { cardId: 'geo_2', deck: 'Maths::Geometry', cardType: 'cloze', front: 'Pythagoras: {{c1::a^2 + b^2 = c^2}}' },
    ],
  });
  assert.equal(good.valid, true);
  assert.equal(good.manifest?.cards.length, 2);
});
