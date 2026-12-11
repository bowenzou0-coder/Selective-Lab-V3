import type {
  FlashcardFsrsHealthState,
  LearnerSrsHealthSnapshot,
  QuestionMemoryState,
  QuestionSrsHealthState,
  SkillState,
} from './contracts.ts';
import type { FlashcardReviewLogRecord } from './flashcards.ts';
import {
  FSRS5_DEFAULT_WEIGHTS,
  createInitialFsrsState,
  forgettingCurve,
  scheduleFsrs,
  type FsrsRating,
} from './fsrs.ts';

/**
 * Minimum number of real review-state transitions before adopting personalized
 * FSRS-5 parameters (mirrors Anki's statistical safety floor).
 */
export const MIN_FSRS_OPTIMIZE_TRANSITIONS = 64;
const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AUTO_REOPTIMIZE_LOG_DELTA = 40;
const MIN_LOG_LOSS_IMPROVEMENT = 0.002;
const L2_PRIOR_LAMBDA = 0.015;
const MS_PER_DAY = 86_400_000;

/** Safe parameter bounds for all 19 FSRS-5 weights. */
const FSRS5_BOUNDS: readonly [number, number][] = [
  [0.05, 5.0],    // w0: init S Again
  [0.1, 10.0],    // w1: init S Hard
  [0.2, 20.0],    // w2: init S Good
  [0.5, 60.0],    // w3: init S Easy
  [1.0, 10.0],    // w4: init D0
  [0.05, 3.0],    // w5: init D slope
  [0.1, 4.0],     // w6: delta D
  [0.0, 0.5],     // w7: D mean reversion
  [0.0, 4.0],     // w8: recall S exp
  [0.0, 0.8],     // w9: S decay power
  [0.05, 3.0],    // w10: retrievability gain
  [0.1, 5.0],     // w11: forget S scale
  [0.01, 1.0],    // w12: forget D power
  [0.01, 1.0],    // w13: forget S power
  [0.1, 5.0],     // w14: forget R exp
  [0.05, 1.0],    // w15: hard penalty
  [1.0, 6.0],     // w16: easy bonus
  [0.05, 2.0],    // w17: short-term S scale
  [0.0, 2.0],     // w18: short-term S offset
];

/** High-leverage weight indices optimized during online FSRS maintenance. */
const OPTIMIZABLE_INDICES = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 14, 15, 16] as const;

export interface FsrsEvaluationMetrics {
  reviewTransitions: number;
  logLoss: number | null;
  rmse: number | null;
  observedRetention: number | null;
  predictedRetention: number | null;
}

interface CompactReviewEvent {
  rating: FsrsRating;
  reviewedAtMs: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

function groupLogsByCard(logs: readonly FlashcardReviewLogRecord[]): CompactReviewEvent[][] {
  const byCard = new Map<string, CompactReviewEvent[]>();
  for (const log of logs) {
    const ms = Date.parse(log.reviewedAtIso);
    if (!Number.isFinite(ms)) continue;
    const list = byCard.get(log.cardId);
    const ev: CompactReviewEvent = { rating: log.rating, reviewedAtMs: ms };
    if (list) list.push(ev);
    else byCard.set(log.cardId, [ev]);
  }
  const sequences: CompactReviewEvent[][] = [];
  for (const seq of byCard.values()) {
    seq.sort((a, b) => a.reviewedAtMs - b.reviewedAtMs);
    if (seq.length >= 2) sequences.push(seq);
  }
  return sequences;
}

function evaluateSequences(
  sequences: readonly CompactReviewEvent[][],
  weights: readonly number[]
): FsrsEvaluationMetrics {
  let count = 0;
  let totalLoss = 0;
  let totalY = 0;
  let totalP = 0;
  const binCounts = new Array<number>(10).fill(0);
  const binSumP = new Array<number>(10).fill(0);
  const binSumY = new Array<number>(10).fill(0);

  for (const seq of sequences) {
    let state = createInitialFsrsState(new Date(seq[0].reviewedAtMs).toISOString());
    for (const ev of seq) {
      if (state.state === 'review' && state.lastReviewAtIso && state.stability > 0) {
        const lastMs = Date.parse(state.lastReviewAtIso);
        const elapsedDays = Math.max(0, (ev.reviewedAtMs - lastMs) / MS_PER_DAY);
        if (elapsedDays >= 0.25) {
          const p = clamp(forgettingCurve(elapsedDays, state.stability), 1e-6, 1 - 1e-6);
          const y = ev.rating === 1 ? 0 : 1;
          totalLoss += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
          totalY += y;
          totalP += p;
          const bin = Math.min(9, Math.floor(p * 10));
          binCounts[bin]++;
          binSumP[bin] += p;
          binSumY[bin] += y;
          count++;
        }
      }
      state = scheduleFsrs(state, ev.rating, ev.reviewedAtMs, { weights }).nextState;
    }
  }

  if (count === 0) {
    return {
      reviewTransitions: 0,
      logLoss: null,
      rmse: null,
      observedRetention: null,
      predictedRetention: null,
    };
  }

  let weightedSqErr = 0;
  for (let b = 0; b < 10; b++) {
    if (binCounts[b] > 0) {
      const meanP = binSumP[b] / binCounts[b];
      const meanY = binSumY[b] / binCounts[b];
      weightedSqErr += binCounts[b] * (meanP - meanY) * (meanP - meanY);
    }
  }

  return {
    reviewTransitions: count,
    logLoss: round4(totalLoss / count),
    rmse: round4(Math.sqrt(weightedSqErr / count)),
    observedRetention: round4(totalY / count),
    predictedRetention: round4(totalP / count),
  };
}

/**
 * Replays review logs under FSRS-5 and returns Log-Loss, binned RMSE, and retention calibration.
 */
export function evaluateFsrsWeights(
  logs: readonly FlashcardReviewLogRecord[],
  weights: readonly number[] = FSRS5_DEFAULT_WEIGHTS
): FsrsEvaluationMetrics {
  return evaluateSequences(groupLogsByCard(logs), weights);
}

function regularizedObjective(
  sequences: readonly CompactReviewEvent[][],
  weights: readonly number[]
): number {
  const metrics = evaluateSequences(sequences, weights);
  if (metrics.logLoss === null) return Number.POSITIVE_INFINITY;
  let penalty = 0;
  for (let i = 0; i < FSRS5_DEFAULT_WEIGHTS.length; i++) {
    const scale = Math.max(0.25, Math.abs(FSRS5_DEFAULT_WEIGHTS[i]));
    const diff = (weights[i] - FSRS5_DEFAULT_WEIGHTS[i]) / scale;
    penalty += diff * diff;
  }
  return metrics.logLoss + (L2_PRIOR_LAMBDA * penalty) / FSRS5_DEFAULT_WEIGHTS.length;
}

/**
 * Pure-TS bounded Adam optimizer for FSRS-5 weights.
 * Safely falls back to FSRS5_DEFAULT_WEIGHTS unless there are >= 64 review transitions
 * and the fitted parameters strictly improve Log-Loss over defaults.
 */
export function optimizeFlashcardFsrs(
  logs: readonly FlashcardReviewLogRecord[],
  nowIso: string = new Date().toISOString()
): FlashcardFsrsHealthState {
  const sequences = groupLogsByCard(logs);
  const baseline = evaluateSequences(sequences, FSRS5_DEFAULT_WEIGHTS);

  if (baseline.reviewTransitions < MIN_FSRS_OPTIMIZE_TRANSITIONS || baseline.logLoss === null) {
    return {
      status: 'insufficient_data',
      weights: null,
      logLoss: baseline.logLoss,
      baselineLogLoss: baseline.logLoss,
      rmse: baseline.rmse,
      observedRetention: baseline.observedRetention,
      reviewLogCount: logs.length,
      reviewTransitions: baseline.reviewTransitions,
      lastCheckedAtIso: nowIso,
      lastOptimizedAtIso: null,
      lastOptimizedAtLogCount: logs.length,
    };
  }

  const w = [...FSRS5_DEFAULT_WEIGHTS];
  let bestW = [...w];
  let bestObj = regularizedObjective(sequences, w);

  const m = new Array<number>(w.length).fill(0);
  const v = new Array<number>(w.length).fill(0);
  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;
  const epochs = 10;

  for (let epoch = 1; epoch <= epochs; epoch++) {
    const lr = 0.08 / Math.sqrt(epoch);
    const grads = new Array<number>(w.length).fill(0);

    for (const idx of OPTIMIZABLE_INDICES) {
      const [lo, hi] = FSRS5_BOUNDS[idx];
      const delta = Math.max(0.005, Math.abs(FSRS5_DEFAULT_WEIGHTS[idx]) * 0.03);
      const orig = w[idx];
      const plus = clamp(orig + delta, lo, hi);
      const minus = clamp(orig - delta, lo, hi);
      const span = plus - minus;
      if (span <= 1e-6) continue;

      w[idx] = plus;
      const lossPlus = regularizedObjective(sequences, w);
      w[idx] = minus;
      const lossMinus = regularizedObjective(sequences, w);
      w[idx] = orig;

      grads[idx] = (lossPlus - lossMinus) / span;
    }

    for (const idx of OPTIMIZABLE_INDICES) {
      const [lo, hi] = FSRS5_BOUNDS[idx];
      const g = grads[idx];
      if (!Number.isFinite(g) || g === 0) continue;
      m[idx] = beta1 * m[idx] + (1 - beta1) * g;
      v[idx] = beta2 * v[idx] + (1 - beta2) * g * g;
      const mHat = m[idx] / (1 - Math.pow(beta1, epoch));
      const vHat = v[idx] / (1 - Math.pow(beta2, epoch));
      const stepScale = Math.max(0.15, Math.abs(FSRS5_DEFAULT_WEIGHTS[idx]));
      w[idx] = clamp(w[idx] - lr * stepScale * (mHat / (Math.sqrt(vHat) + eps)), lo, hi);
    }

    // Enforce monotonic initial stabilities: Again <= Hard <= Good <= Easy
    if (w[1] < w[0]) w[1] = w[0];
    if (w[2] < w[1]) w[2] = w[1];
    if (w[3] < w[2]) w[3] = w[2];

    const obj = regularizedObjective(sequences, w);
    if (obj < bestObj) {
      bestObj = obj;
      bestW = [...w];
    }
  }

  const candidateMetrics = evaluateSequences(sequences, bestW);
  const improved =
    candidateMetrics.logLoss !== null &&
    candidateMetrics.logLoss < baseline.logLoss - MIN_LOG_LOSS_IMPROVEMENT;

  if (!improved) {
    return {
      status: 'using_defaults',
      weights: null,
      logLoss: baseline.logLoss,
      baselineLogLoss: baseline.logLoss,
      rmse: baseline.rmse,
      observedRetention: baseline.observedRetention,
      reviewLogCount: logs.length,
      reviewTransitions: baseline.reviewTransitions,
      lastCheckedAtIso: nowIso,
      lastOptimizedAtIso: nowIso,
      lastOptimizedAtLogCount: logs.length,
    };
  }

  return {
    status: 'optimized',
    weights: bestW.map((val) => round4(val)),
    logLoss: candidateMetrics.logLoss,
    baselineLogLoss: baseline.logLoss,
    rmse: candidateMetrics.rmse,
    observedRetention: candidateMetrics.observedRetention,
    reviewLogCount: logs.length,
    reviewTransitions: candidateMetrics.reviewTransitions,
    lastCheckedAtIso: nowIso,
    lastOptimizedAtIso: nowIso,
    lastOptimizedAtLogCount: logs.length,
  };
}

/**
 * Evaluates Question-Bank SM-2 spaced-repetition health and auto-computes a gentle
 * spacedReviewWeightMultiplier so review priority stays balanced automatically.
 */
export function evaluateQuestionBankSrsHealth(
  questionMemory: Readonly<Record<string, QuestionMemoryState>>,
  skillStates: Readonly<Record<string, SkillState>>,
  nowIso: string = new Date().toISOString()
): QuestionSrsHealthState {
  const nowMs = Date.parse(nowIso) || Date.now();
  const memories = Object.values(questionMemory);
  const trackedFamilies = memories.length;
  let dueNow = 0;
  let needsRepair = 0;
  let repeatedTotal = 0;
  let repeatedCorrect = 0;
  let easeSum = 0;

  for (const m of memories) {
    const nextMs = Date.parse(m.nextDueAt);
    if (Number.isFinite(nextMs) && nextMs <= nowMs) dueNow++;
    if (!m.lastAllCorrect) needsRepair++;
    if (m.timesSeen >= 2) {
      repeatedTotal++;
      if (m.lastAllCorrect) repeatedCorrect++;
    }
    easeSum += m.easeFactor ?? 2.5;
  }

  const repeatAccuracy = repeatedTotal > 0 ? round4(repeatedCorrect / repeatedTotal) : null;
  const avgEaseFactor = trackedFamilies > 0 ? round4(easeSum / trackedFamilies) : null;

  // Also factor in weak/overdue skills if question memory is sparse.
  const skills = Object.values(skillStates);
  const weakSkills = skills.filter((s) => s.attemptsCount >= 3 && s.masteryScore < 0.65).length;

  let mult = 1.0;
  if (trackedFamilies >= 10) {
    const repairRatio = needsRepair / trackedFamilies;
    if (repairRatio >= 0.3 || (repeatAccuracy !== null && repeatAccuracy < 0.72)) {
      mult = 1.35;
    } else if (repairRatio >= 0.18 || (repeatAccuracy !== null && repeatAccuracy < 0.82)) {
      mult = 1.18;
    } else if (repeatAccuracy !== null && repeatAccuracy >= 0.92 && dueNow <= 3 && weakSkills === 0) {
      mult = 0.9;
    }
  }

  return {
    trackedFamilies,
    dueNow,
    needsRepair,
    repeatAccuracy,
    avgEaseFactor,
    spacedWeightMultiplier: mult,
    lastCheckedAtIso: nowIso,
  };
}

/** Cheap O(1) guard deciding whether automated SRS health maintenance should run now. */
export function shouldAutoRunSrsMaintenance(
  existing: LearnerSrsHealthSnapshot | null | undefined,
  currentFlashcardLogCount: number,
  nowMs: number = Date.now()
): boolean {
  if (!existing) return true;
  const lastCheckedMs = Date.parse(existing.updatedAtIso || existing.flashcards?.lastCheckedAtIso || '');
  if (!Number.isFinite(lastCheckedMs) || nowMs - lastCheckedMs >= AUTO_CHECK_INTERVAL_MS) {
    return true;
  }
  const prevLogCount = existing.flashcards?.lastOptimizedAtLogCount ?? 0;
  if (
    currentFlashcardLogCount >= MIN_FSRS_OPTIMIZE_TRANSITIONS &&
    currentFlashcardLogCount - prevLogCount >= AUTO_REOPTIMIZE_LOG_DELTA
  ) {
    return true;
  }
  return false;
}
