import test from 'node:test';
import assert from 'node:assert/strict';
import type { PracticeVariantItem, StudentQuestionView } from '../shared/contracts.ts';
import {
  gradePracticeVariant,
  isStudentQuestionEligibleForSimilar,
  scorePracticeVariants,
  variantToStudentQuestionView,
} from './components/review/similarPracticeHelpers.ts';

function sampleVariant(overrides: Partial<PracticeVariantItem> = {}): PracticeVariantItem {
  return {
    variantId: 'ephem_test_1',
    partId: 'ephem_test_1_p1',
    section: 'MATH',
    formatType: 'MATH_MCQ_5',
    skillId: 'MATH.FRAC.FRACTION_CHAINS',
    promptText: 'Sample generated math question prompt.',
    options: [
      { key: 'A', text: '12' },
      { key: 'B', text: '18' },
      { key: 'C', text: '24' },
      { key: 'D', text: '30' },
      { key: 'E', text: '36' },
    ],
    correctAnswerKey: 'C',
    workedExplanation: 'Multiply 6 by 4 to get 24.',
    distractorNote: 'Do not forget to double the half-remainder.',
    ...overrides,
  };
}

test('isStudentQuestionEligibleForSimilar enables MATH and THINK single-part MCQs only', () => {
  const mathView: Pick<StudentQuestionView, 'section' | 'formatType' | 'parts'> = {
    section: 'MATH',
    formatType: 'MATH_MCQ_5',
    parts: [
      {
        partId: 'p1',
        partIndex: 0,
        promptText: 'x',
        skillId: 'MATH.ALG.WORKING_BACKWARDS',
        difficultyInitial: 3,
        targetTimeSec: 60,
        cognitiveDemand: 'apply_procedural',
        options: [],
      },
    ],
  };
  assert.equal(isStudentQuestionEligibleForSimilar(mathView), true);
  assert.equal(
    isStudentQuestionEligibleForSimilar({ ...mathView, section: 'THINK', formatType: 'THINK_MCQ_4' }),
    true
  );
  assert.equal(
    isStudentQuestionEligibleForSimilar({ ...mathView, section: 'READ', formatType: 'READ_FICTION_MCQ' }),
    false
  );
  assert.equal(
    isStudentQuestionEligibleForSimilar({ ...mathView, section: 'WRIT', formatType: 'WRIT_TYPED_TASK' }),
    false
  );
  assert.equal(isStudentQuestionEligibleForSimilar(null), false);
});

test('variantToStudentQuestionView maps ephemeral variant cleanly for QuestionWorkspace', () => {
  const item = sampleVariant({ stemPrefix: 'Rule: double then add 4.' });
  const view = variantToStudentQuestionView(item);
  assert.equal(view.questionId, item.variantId);
  assert.equal(view.section, 'MATH');
  assert.equal(view.formatType, 'MATH_MCQ_5');
  assert.equal(view.stemPrefix, 'Rule: double then add 4.');
  assert.equal(view.parts.length, 1);
  assert.equal(view.parts[0].partId, item.partId);
  assert.equal(view.parts[0].options.length, 5);
});

test('gradePracticeVariant and scorePracticeVariants grade locally with distractor note on misses', () => {
  const v1 = sampleVariant({ variantId: 'v1', partId: 'p1', correctAnswerKey: 'C' });
  const v2 = sampleVariant({ variantId: 'v2', partId: 'p2', correctAnswerKey: 'A' });

  const right = gradePracticeVariant(v1, 'C');
  assert.equal(right.isCorrect, true);
  assert.equal(right.distractorRationale, undefined);

  const wrong = gradePracticeVariant(v1, 'B');
  assert.equal(wrong.isCorrect, false);
  assert.equal(wrong.selectedAnswer, 'B');
  assert.equal(wrong.correctAnswerKey, 'C');
  assert.equal(wrong.distractorRationale, v1.distractorNote);

  const skipped = gradePracticeVariant(v2, null);
  assert.equal(skipped.isCorrect, false);
  assert.equal(skipped.selectedAnswer, null);
  assert.equal(skipped.distractorRationale, undefined);

  const summary = scorePracticeVariants([v1, v2], { p1: 'C', p2: 'B' });
  assert.deepEqual(summary, { correct: 1, total: 2, accuracyPct: 50 });
});
