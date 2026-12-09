import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LEARNING_CONFIG, type PartAttemptRecord, type QuestionItem, type SkillState } from './contracts.ts';
import { computeSectionDifficultyCalibration, deriveOverallZpdOffset } from './difficultyCalibration.ts';
import { selectPracticeSession } from './engine.ts';
import { getSydneyDateString, getSydneyDayUtcRange, shiftDateString } from './sydneyDate.ts';
import { computeStreakWithShield, computeWeekActivity } from '../server/sessionLifecycle.ts';

function makeSkillState(
  skillId: string,
  ewmaAccuracy: number,
  attemptsCount = 12,
  avgTimeRatio = 0.95
): SkillState {
  return {
    skillId,
    masteryScore: ewmaAccuracy,
    uncertainty: 0.15,
    attemptsCount,
    correctCount: Math.round(attemptsCount * ewmaAccuracy),
    ewmaAccuracy,
    avgTimeRatio,
    reviewIntervalDays: 3,
    easeFactor: 2.5,
    plateauStatus: 'none',
  };
}

function makeAttempt(
  idx: number,
  skillId: string,
  isCorrect: boolean,
  difficulty = 4.4
): PartAttemptRecord {
  return {
    attemptId: `att_${idx}`,
    sessionId: 'sess_1',
    questionId: `q_${idx}`,
    questionFamilyId: `qf_${idx}`,
    partId: `p_${idx}`,
    skillId,
    difficultyAtAttempt: difficulty,
    selectedAnswer: isCorrect ? 'A' : 'B',
    isCorrect,
    timeSpentSec: 50,
    isSpacedReview: false,
    createdAt: new Date(Date.UTC(2026, 10, 29, 10, idx)).toISOString(),
  };
}

test('computeSectionDifficultyCalibration progressively overloads high accuracy and protects confidence on low accuracy', () => {
  const skillStates: Record<string, SkillState> = {
    'MATH.NUM.NUMBER_SEQUENCES': makeSkillState('MATH.NUM.NUMBER_SEQUENCES', 0.94, 15, 0.9),
    'READ.FIC.CHARACTER_INFERENCE': makeSkillState('READ.FIC.CHARACTER_INFERENCE', 0.42, 12, 1.1),
    'THINK.DEDUCT.SET_SYLLOGISMS': makeSkillState('THINK.DEDUCT.SET_SYLLOGISMS', 0.74, 10, 1.0),
  };

  const recentAttempts: PartAttemptRecord[] = [
    ...Array.from({ length: 12 }, (_, i) => makeAttempt(i, 'MATH.NUM.NUMBER_SEQUENCES', i !== 11, 4.6)),
    ...Array.from({ length: 10 }, (_, i) => makeAttempt(100 + i, 'READ.FIC.CHARACTER_INFERENCE', i % 3 === 0, 4.4)),
    ...Array.from({ length: 10 }, (_, i) => makeAttempt(200 + i, 'THINK.DEDUCT.SET_SYLLOGISMS', i % 4 !== 0, 4.3)),
  ];

  const cal = computeSectionDifficultyCalibration({ skillStates, recentAttempts });

  // Maths crushing hard items at good pace -> Selective Peak (mostly >4.35 stretch)
  assert.equal(cal.MATH.tier, 'selective_peak');
  assert.ok(cal.MATH.lowBandShare <= 0.2);
  assert.equal(cal.MATH.recommendedPreset, 'hard');
  assert.equal(cal.MATH.warmUpRamp, false);

  // Reading struggling -> Confidence Rebuild (mostly <=4.35 + warmUpRamp)
  assert.equal(cal.READ.tier, 'confidence_rebuild');
  assert.ok(cal.READ.lowBandShare >= 0.8);
  assert.equal(cal.READ.recommendedPreset, 'easy');
  assert.equal(cal.READ.warmUpRamp, true);

  // Thinking in flow range -> Balanced
  assert.equal(cal.THINK.tier, 'balanced');
  assert.equal(cal.THINK.lowBandShare, 0.5);
  assert.equal(cal.THINK.recommendedPreset, 'medium');

  // Overall ZPD offset stays bounded within [-0.75..0.75]
  const offset = deriveOverallZpdOffset(cal);
  assert.ok(offset >= -0.75 && offset <= 0.75);
});

test('high accuracy with very slow pace holds balanced until timed fluency improves', () => {
  const cal = computeSectionDifficultyCalibration({
    skillStates: {
      'MATH.GEO2D.COMPOSITE_AREA': makeSkillState('MATH.GEO2D.COMPOSITE_AREA', 0.88, 12, 1.45),
    },
    recentAttempts: Array.from({ length: 10 }, (_, i) =>
      makeAttempt(i, 'MATH.GEO2D.COMPOSITE_AREA', i !== 9, 4.3)
    ),
  });
  assert.equal(cal.MATH.tier, 'balanced');
});

test('selectPracticeSession enforces per-section difficulty quotas and warm-up ordering in daily_adaptive', () => {
  const makeQ = (idx: number, section: 'MATH' | 'THINK', diff: number): QuestionItem => ({
    questionId: `2026-11-30_b01_${section.toLowerCase()}_${String(idx).padStart(2, '0')}_v1`,
    questionFamilyId: `2026-11-30_b01_${section.toLowerCase()}_${String(idx).padStart(2, '0')}`,
    version: 1,
    section,
    formatType: section === 'MATH' ? 'MATH_MCQ_5' : 'THINK_MCQ_4',
    poolType: 'practice',
    qcStatus: 'active',
    parts: [
      {
        partId: `p_${section}_${idx}`,
        partIndex: 0,
        promptText: `Q ${idx}`,
        skillId: section === 'MATH' ? `MATH.SKILL.${idx % 5}` : `THINK.SKILL.${idx % 5}`,
        difficultyInitial: diff,
        targetTimeSec: 60,
        cognitiveDemand: 'apply_procedural',
        options: [
          { key: 'A', text: '1' },
          { key: 'B', text: '2' },
        ],
        correctAnswerKey: 'A',
        workedExplanation: 'A',
      },
    ],
    provenance: { sourceType: 'human_authored', verifierAgreed: true, auditorReviewed: true },
  });

  const questions: QuestionItem[] = [
    ...Array.from({ length: 12 }, (_, i) => makeQ(i + 1, 'MATH', 4.0 + (i % 3) * 0.1)),
    ...Array.from({ length: 12 }, (_, i) => makeQ(i + 13, 'MATH', 4.6 + (i % 4) * 0.1)),
    ...Array.from({ length: 12 }, (_, i) => makeQ(i + 1, 'THINK', 3.6 + (i % 4) * 0.15)),
    ...Array.from({ length: 12 }, (_, i) => makeQ(i + 13, 'THINK', 4.6 + (i % 4) * 0.1)),
  ];

  const picked = selectPracticeSession({
    mode: 'daily_adaptive',
    questions,
    skillStates: {},
    questionMemory: {},
    dailyLimitsOverride: { READ: 0, MATH: 10, THINK: 10, WRIT: 0 },
    sectionDifficulty: {
      MATH: { lowBandShare: 0.2, targetDifficulty: 4.75, warmUpRamp: false },
      THINK: { lowBandShare: 0.8, targetDifficulty: 3.9, warmUpRamp: true },
    },
    config: DEFAULT_LEARNING_CONFIG,
    nowIso: '2026-11-30T04:00:00Z',
    seed: 77,
  });

  const mathPicked = picked.filter((q) => q.section === 'MATH');
  const thinkPicked = picked.filter((q) => q.section === 'THINK');
  assert.equal(mathPicked.length, 10);
  assert.equal(thinkPicked.length, 10);

  const mathHighCount = mathPicked.filter((q) => q.parts[0].difficultyInitial > 4.35).length;
  const thinkLowCount = thinkPicked.filter((q) => q.parts[0].difficultyInitial <= 4.35).length;
  assert.equal(mathHighCount, 8);
  assert.equal(thinkLowCount, 8);

  // Warm-up ramp puts easier questions first in THINK
  assert.ok(thinkPicked[0].parts[0].difficultyInitial <= 4.2);
  assert.ok(thinkPicked[1].parts[0].difficultyInitial <= 4.2);
});

test('Sydney calendar date helpers handle UTC-to-Sydney rollover and Streak Shield bridges 1 missed day', () => {
  // 2026-11-29T13:30:00Z is 2026-11-30 00:30 AEDT in Sydney!
  assert.equal(getSydneyDateString('2026-11-29T13:30:00Z'), '2026-11-30');
  assert.equal(getSydneyDateString('2026-11-29T12:30:00Z'), '2026-11-29');
  assert.equal(shiftDateString('2026-11-30', -1), '2026-11-29');

  const range = getSydneyDayUtcRange('2026-11-30');
  assert.ok(range);
  assert.equal(range.startIso, '2026-11-29T13:00:00.000Z');
  assert.equal(range.endIso, '2026-11-30T13:00:00.000Z');

  // 8 study days with 1 missed day (Nov 28) -> shield earned (>=7 days) bridges the gap!
  const makeSessionOnSydneyDay = (ymd: string) => ({
    status: 'submitted' as const,
    isSandbox: false,
    // 06:00Z = 17:00 AEDT on the same calendar date
    completedAt: `${ymd}T06:00:00.000Z`,
  });
  const sessions = [
    '2026-11-30',
    '2026-11-29',
    // missed 2026-11-28
    '2026-11-27',
    '2026-11-26',
    '2026-11-25',
    '2026-11-24',
    '2026-11-23',
    '2026-11-22',
  ].map(makeSessionOnSydneyDay);

  const summary = computeStreakWithShield(sessions, '2026-11-30T08:00:00.000Z');
  assert.equal(summary.streakDays, 8);
  assert.equal(summary.shieldUsedRecently, true);
  assert.equal(summary.shieldAvailable, 0);

  // Home streak bars: the last seven Sydney days, oldest first, with the missed day left empty.
  assert.deepEqual(computeWeekActivity(sessions, '2026-11-30T08:00:00.000Z'), [true, true, true, true, false, true, true]);
  // Sandbox runs never count as activity.
  assert.deepEqual(
    computeWeekActivity([{ ...makeSessionOnSydneyDay('2026-11-30'), isSandbox: true }], '2026-11-30T08:00:00.000Z'),
    [false, false, false, false, false, false, false]
  );
});
