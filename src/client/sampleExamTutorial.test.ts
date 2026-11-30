import assert from 'node:assert/strict';
import test from 'node:test';
import {
  gradeSampleExam,
  gradeSampleQuestion,
  SAMPLE_EXAM_QUESTIONS,
  SAMPLE_REVIEW_VIEWS,
  SAMPLE_STUDENT_VIEWS,
} from './components/onboarding/sampleExamData.ts';

test('Sample exam tutorial covers all 4 NSW sections and strips secrets from student views', () => {
  assert.deepEqual(
    SAMPLE_EXAM_QUESTIONS.map((q) => q.section),
    ['READ', 'MATH', 'THINK', 'WRIT']
  );
  assert.equal(SAMPLE_STUDENT_VIEWS.length, 4);
  assert.equal(SAMPLE_REVIEW_VIEWS.length, 4);

  const rawStudent = JSON.stringify(SAMPLE_STUDENT_VIEWS);
  assert.equal(rawStudent.includes('correctAnswerKey'), false);
  assert.equal(rawStudent.includes('workedExplanation'), false);
  assert.equal(rawStudent.includes('distractorRationales'), false);
  assert.equal(rawStudent.includes('isDecoy'), false);

  // Reading evidence citations point cleanly at real quotes inside the passage
  const readQ = SAMPLE_EXAM_QUESTIONS[0];
  for (const part of readQ.parts) {
    assert.ok(part.evidenceRefs && part.evidenceRefs.length > 0);
    for (const ref of part.evidenceRefs!) {
      assert.ok(ref.startOffset >= 0 && ref.endOffset > ref.startOffset);
    }
  }
});

test('Sample exam grading handles Coach check, time traps, rushed misses, and fallback writing rubric', () => {
  // Single-question Coach check on Maths (correct answer is B)
  const wrongCheck = gradeSampleQuestion('tutorial_sample_math_1', { tut_math_p1: 'D' });
  assert.equal(wrongCheck.length, 1);
  assert.equal(wrongCheck[0].isCorrect, false);
  assert.equal(wrongCheck[0].correctAnswerKey, 'B');
  assert.match(wrongCheck[0].distractorRationale || '', /80 m²/);

  const graded = gradeSampleExam({
    answersByPartId: {
      tut_read_gap_1: 'A', // correct
      tut_read_gap_2: 'C', // correct
      tut_math_p1: 'D',    // wrong + slow -> time trap
      tut_think_p1: 'A',   // wrong + fast -> rushed miss
    },
    writingDraft: { planNotes: '', responseText: '' },
    questionTimeSecById: {
      tutorial_sample_read_1: 50,
      tutorial_sample_math_1: 140,
      tutorial_sample_think_1: 10,
      tutorial_sample_writ_1: 20,
    },
  });

  assert.equal(graded.totalSlots, 4);
  assert.equal(graded.correctSlots, 2);
  assert.equal(graded.sessionImpact.timeTrapCount, 1);
  assert.equal(graded.sessionImpact.rushedMissCount, 1);
  assert.equal(graded.writingReview.length, 1);
  assert.equal(graded.writingReview[0].evaluations[0].overallBand, 'B');
  assert.ok((graded.writingReview[0].evaluations[0].exemplar?.annotations.length ?? 0) >= 2);
});
