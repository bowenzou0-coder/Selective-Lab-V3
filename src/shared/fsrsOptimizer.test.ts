import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlashcardReviewLogRecord } from './flashcards.ts';
import type { QuestionMemoryState } from './contracts.ts';
import {
  MIN_FSRS_OPTIMIZE_TRANSITIONS,
  evaluateFsrsWeights,
  evaluateQuestionBankSrsHealth,
  optimizeFlashcardFsrs,
  shouldAutoRunSrsMaintenance,
} from './fsrsOptimizer.ts';
import { createInitialFsrsState } from './fsrs.ts';

const MS_DAY = 86_400_000;

function makeSyntheticLogs(cardCount: number, lapseRateOnReview: number): FlashcardReviewLogRecord[] {
  const logs: FlashcardReviewLogRecord[] = [];
  const start = Date.parse('2026-01-01T00:00:00Z');
  let id = 1;
  for (let c = 0; c < cardCount; c++) {
    const cardId = `card_${c}`;
    let t = start + c * 3_600_000;
    const prev = createInitialFsrsState(new Date(t).toISOString());
    // Step 1: new -> Easy (graduates straight to review)
    logs.push({
      logId: `log_${id++}`,
      cardId,
      ownerId: 'u1',
      rating: 4,
      stateBefore: 'new',
      stateAfter: 'review',
      prevState: prev,
      durationMs: 3000,
      reviewedAtIso: new Date(t).toISOString(),
    });
    // 3 spaced reviews per card
    const gaps = [4, 9, 18];
    for (let r = 0; r < gaps.length; r++) {
      t += gaps[r] * MS_DAY;
      const shouldLapse = ((c * 7 + r * 3) % 10) / 10 < lapseRateOnReview;
      logs.push({
        logId: `log_${id++}`,
        cardId,
        ownerId: 'u1',
        rating: shouldLapse ? 1 : 3,
        stateBefore: 'review',
        stateAfter: shouldLapse ? 'relearning' : 'review',
        prevState: prev,
        durationMs: 4000,
        reviewedAtIso: new Date(t).toISOString(),
      });
      if (shouldLapse) {
        // Complete the 10-minute relearning step to return to review state
        t += 10 * 60_000;
        logs.push({
          logId: `log_${id++}`,
          cardId,
          ownerId: 'u1',
          rating: 3,
          stateBefore: 'relearning',
          stateAfter: 'review',
          prevState: prev,
          durationMs: 2500,
          reviewedAtIso: new Date(t).toISOString(),
        });
      }
    }
  }
  return logs;
}

test('optimizeFlashcardFsrs stays on defaults with fewer than 64 review transitions', () => {
  const smallLogs = makeSyntheticLogs(10, 0.2); // 30 review transitions
  const result = optimizeFlashcardFsrs(smallLogs, '2026-03-01T00:00:00Z');
  assert.equal(result.status, 'insufficient_data');
  assert.equal(result.weights, null);
  assert.ok(result.reviewTransitions < MIN_FSRS_OPTIMIZE_TRANSITIONS);
  assert.ok(result.logLoss !== null && result.logLoss > 0);
});

test('optimizeFlashcardFsrs improves Log-Loss and adopts personalized weights on systematic history', () => {
  // High lapse rate makes default FSRS-5 over-optimistic; optimizer should reduce log-loss
  const logs = makeSyntheticLogs(32, 0.6); // 96 review transitions
  const baseline = evaluateFsrsWeights(logs);
  const result = optimizeFlashcardFsrs(logs, '2026-03-01T00:00:00Z');

  assert.equal(result.status, 'optimized');
  assert.ok(Array.isArray(result.weights) && result.weights.length === 19);
  assert.ok(result.logLoss !== null && baseline.logLoss !== null);
  assert.ok(result.logLoss < baseline.logLoss, `expected ${result.logLoss} < ${baseline.logLoss}`);
});

test('evaluateQuestionBankSrsHealth boosts spaced multiplier when repair backlog is high', () => {
  const nowIso = '2026-03-01T00:00:00Z';
  const memory: Record<string, QuestionMemoryState> = {};
  for (let i = 0; i < 12; i++) {
    memory[`fam_${i}`] = {
      questionFamilyId: `fam_${i}`,
      timesSeen: 2,
      lastSeenAt: '2026-02-25T00:00:00Z',
      lastAllCorrect: i >= 6, // 50% wrong
      intervalDays: 2,
      nextDueAt: '2026-02-28T00:00:00Z',
      easeFactor: 2.1,
      lapseCount: i >= 6 ? 0 : 1,
    };
  }
  const health = evaluateQuestionBankSrsHealth(memory, {}, nowIso);
  assert.equal(health.trackedFamilies, 12);
  assert.equal(health.needsRepair, 6);
  assert.equal(health.dueNow, 12);
  assert.equal(health.repeatAccuracy, 0.5);
  assert.ok(health.spacedWeightMultiplier > 1.2);
});

test('shouldAutoRunSrsMaintenance triggers on missing health, 24h staleness, or 40+ new logs', () => {
  const now = Date.parse('2026-03-02T12:00:00Z');
  assert.equal(shouldAutoRunSrsMaintenance(null, 0, now), true);

  const fresh = {
    flashcards: {
      status: 'using_defaults' as const,
      weights: null,
      logLoss: 0.3,
      baselineLogLoss: 0.3,
      rmse: 0.05,
      observedRetention: 0.9,
      reviewLogCount: 80,
      reviewTransitions: 70,
      lastCheckedAtIso: '2026-03-02T10:00:00Z',
      lastOptimizedAtIso: '2026-03-02T10:00:00Z',
      lastOptimizedAtLogCount: 80,
    },
    questionBank: {
      trackedFamilies: 20,
      dueNow: 2,
      needsRepair: 1,
      repeatAccuracy: 0.9,
      avgEaseFactor: 2.5,
      spacedWeightMultiplier: 1,
      lastCheckedAtIso: '2026-03-02T10:00:00Z',
    },
    updatedAtIso: '2026-03-02T10:00:00Z',
  };

  assert.equal(shouldAutoRunSrsMaintenance(fresh, 85, now), false);
  assert.equal(shouldAutoRunSrsMaintenance(fresh, 120, now), true); // +40 logs
  assert.equal(shouldAutoRunSrsMaintenance(fresh, 85, now + 25 * 3_600_000), true); // >24h
});
