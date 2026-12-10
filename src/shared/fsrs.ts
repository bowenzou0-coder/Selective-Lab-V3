/**
 * FSRS-5 (Free Spaced Repetition Scheduler) pure implementation.
 * Zero external dependencies, deterministic, unit-tested.
 *
 * Ratings follow Anki convention:
 *   1 = Again, 2 = Hard, 3 = Good, 4 = Easy
 */

export type FsrsRating = 1 | 2 | 3 | 4;
export type FsrsCardState = 'new' | 'learning' | 'review' | 'relearning';

export interface FsrsMemoryState {
  state: FsrsCardState;
  dueAtIso: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  learningStep: number;
  lastReviewAtIso: string | null;
}

export interface FsrsSchedulerConfig {
  desiredRetention: number;
  maximumIntervalDays: number;
  learningStepsMin: number[];
  relearningStepsMin: number[];
  weights?: readonly number[];
}

export const FSRS5_DEFAULT_WEIGHTS: readonly number[] = [
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698,
  0.2315, 2.9898,
  0.51655, 0.6621,
];

export const DEFAULT_FSRS_CONFIG: FsrsSchedulerConfig = {
  desiredRetention: 0.9,
  maximumIntervalDays: 36500,
  learningStepsMin: [1, 10],
  relearningStepsMin: [10],
};

const FACTOR = 19 / 81;
const DECAY = -0.5;
const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;

export function createInitialFsrsState(nowIso: string): FsrsMemoryState {
  return {
    state: 'new',
    dueAtIso: nowIso,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    learningStep: 0,
    lastReviewAtIso: null,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** FSRS-5 power forgetting curve: R(t, S) = (1 + FACTOR * t / S) ^ DECAY */
export function forgettingCurve(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

/** Next interval in days for target retention r and stability S. */
export function nextIntervalDays(
  stability: number,
  desiredRetention: number,
  maximumIntervalDays: number
): number {
  const r = clamp(desiredRetention, 0.7, 0.99);
  const raw = (stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, maximumIntervalDays);
}

function initStability(rating: FsrsRating, w: readonly number[]): number {
  return Math.max(0.1, w[rating - 1]);
}

function initDifficulty(rating: FsrsRating, w: readonly number[]): number {
  return clamp(w[4] - Math.exp(w[5] * (rating - 1)) + 1, 1, 10);
}

function nextDifficulty(d: number, rating: FsrsRating, w: readonly number[]): number {
  const deltaD = -w[6] * (rating - 3);
  const damped = d + deltaD * ((10 - d) / 9);
  const d0Easy = initDifficulty(4, w);
  const meanReverted = w[7] * d0Easy + (1 - w[7]) * damped;
  return clamp(meanReverted, 1, 10);
}

function shortTermStability(s: number, rating: FsrsRating, w: readonly number[]): number {
  return Math.max(0.1, s * Math.exp(w[17] * (rating - 3 + w[18])));
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: FsrsRating,
  w: readonly number[]
): number {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  const growth =
    Math.exp(w[8]) *
    (11 - d) *
    Math.pow(s, -w[9]) *
    (Math.exp((1 - r) * w[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + growth));
}

function nextForgetStability(d: number, s: number, r: number, w: readonly number[]): number {
  const postLapse =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) *
    Math.exp((1 - r) * w[14]);
  return clamp(postLapse, 0.1, s);
}

export interface FsrsScheduleOutcome {
  nextState: FsrsMemoryState;
  intervalMs: number;
  intervalLabel: string;
}

export function formatIntervalLabel(intervalMs: number): string {
  const mins = Math.max(1, Math.round(intervalMs / MS_PER_MIN));
  if (mins < 60) return `${mins}m`;
  const hours = mins / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = intervalMs / MS_PER_DAY;
  if (days < 30) return `${Math.max(1, Math.round(days))}d`;
  const months = days / 30;
  if (months < 12) return `${months >= 10 ? Math.round(months) : Math.round(months * 10) / 10}mo`;
  const years = days / 365;
  return `${Math.round(years * 10) / 10}y`;
}

/**
 * Compute the next FSRS-5 memory state for a given card and rating.
 */
export function scheduleFsrs(
  current: FsrsMemoryState,
  rating: FsrsRating,
  nowMs: number,
  config: Partial<FsrsSchedulerConfig> = {}
): FsrsScheduleOutcome {
  const cfg: FsrsSchedulerConfig = { ...DEFAULT_FSRS_CONFIG, ...config };
  const w = cfg.weights && cfg.weights.length >= 19 ? cfg.weights : FSRS5_DEFAULT_WEIGHTS;
  const nowIso = new Date(nowMs).toISOString();

  const lastMs = current.lastReviewAtIso ? Date.parse(current.lastReviewAtIso) : NaN;
  const elapsedDays = Number.isFinite(lastMs) ? Math.max(0, (nowMs - lastMs) / MS_PER_DAY) : 0;

  let nextStability = current.stability;
  let nextDiff = current.difficulty;
  let nextCardState: FsrsCardState = current.state;
  let nextStep = current.learningStep;
  let nextLapses = current.lapses;
  let intervalMs = MS_PER_DAY;
  let scheduledDays = 0;

  if (current.state === 'new') {
    nextStability = initStability(rating, w);
    nextDiff = initDifficulty(rating, w);

    const steps = cfg.learningStepsMin;
    if (rating === 4 || steps.length === 0) {
      // Easy graduates immediately to review.
      const days = nextIntervalDays(nextStability, cfg.desiredRetention, cfg.maximumIntervalDays);
      nextCardState = 'review';
      nextStep = 0;
      scheduledDays = days;
      intervalMs = days * MS_PER_DAY;
    } else if (rating === 1) {
      nextCardState = 'learning';
      nextStep = 0;
      intervalMs = steps[0] * MS_PER_MIN;
    } else if (rating === 2) {
      nextCardState = 'learning';
      nextStep = 0;
      const hardMin = steps.length >= 2 ? Math.round((steps[0] + steps[1]) / 2) : Math.round(steps[0] * 1.5);
      intervalMs = Math.max(1, hardMin) * MS_PER_MIN;
    } else {
      // Good: advance to step 1 if available, otherwise graduate.
      if (steps.length > 1) {
        nextCardState = 'learning';
        nextStep = 1;
        intervalMs = steps[1] * MS_PER_MIN;
      } else {
        const days = nextIntervalDays(nextStability, cfg.desiredRetention, cfg.maximumIntervalDays);
        nextCardState = 'review';
        nextStep = 0;
        scheduledDays = days;
        intervalMs = days * MS_PER_DAY;
      }
    }
  } else if (current.state === 'learning' || current.state === 'relearning') {
    const steps = current.state === 'learning' ? cfg.learningStepsMin : cfg.relearningStepsMin;
    nextStability = shortTermStability(Math.max(0.1, current.stability), rating, w);
    nextDiff = nextDifficulty(current.difficulty || initDifficulty(3, w), rating, w);

    if (rating === 1) {
      nextCardState = current.state;
      nextStep = 0;
      intervalMs = (steps[0] ?? 1) * MS_PER_MIN;
    } else if (rating === 2) {
      nextCardState = current.state;
      const idx = clamp(current.learningStep, 0, Math.max(0, steps.length - 1));
      const stepMin = steps[idx] ?? 10;
      intervalMs = stepMin * MS_PER_MIN;
    } else if (rating === 3) {
      const nextIdx = current.learningStep + 1;
      if (nextIdx < steps.length) {
        nextCardState = current.state;
        nextStep = nextIdx;
        intervalMs = steps[nextIdx] * MS_PER_MIN;
      } else {
        const days = nextIntervalDays(nextStability, cfg.desiredRetention, cfg.maximumIntervalDays);
        nextCardState = 'review';
        nextStep = 0;
        scheduledDays = days;
        intervalMs = days * MS_PER_DAY;
      }
    } else {
      // Easy graduates immediately with at least 1 day extra over Good when stability is low.
      const goodDays = nextIntervalDays(nextStability, cfg.desiredRetention, cfg.maximumIntervalDays);
      const easyDays = clamp(Math.max(goodDays + 1, Math.round(goodDays * 1.3)), 1, cfg.maximumIntervalDays);
      nextCardState = 'review';
      nextStep = 0;
      scheduledDays = easyDays;
      intervalMs = easyDays * MS_PER_DAY;
    }
  } else {
    // Review state
    const s = Math.max(0.1, current.stability);
    const d = clamp(current.difficulty || 5, 1, 10);
    const r = forgettingCurve(elapsedDays, s);
    nextDiff = nextDifficulty(d, rating, w);

    if (rating === 1) {
      nextLapses = current.lapses + 1;
      nextStability = nextForgetStability(d, s, r, w);
      const steps = cfg.relearningStepsMin;
      if (steps.length > 0) {
        nextCardState = 'relearning';
        nextStep = 0;
        scheduledDays = 0;
        intervalMs = steps[0] * MS_PER_MIN;
      } else {
        const days = nextIntervalDays(nextStability, cfg.desiredRetention, cfg.maximumIntervalDays);
        nextCardState = 'review';
        nextStep = 0;
        scheduledDays = days;
        intervalMs = days * MS_PER_DAY;
      }
    } else {
      nextStability = nextRecallStability(d, s, r, rating, w);
      const goodStability = nextRecallStability(d, s, r, 3, w);
      const hardStability = nextRecallStability(d, s, r, 2, w);

      const goodDays = nextIntervalDays(goodStability, cfg.desiredRetention, cfg.maximumIntervalDays);
      let hardDays = nextIntervalDays(hardStability, cfg.desiredRetention, cfg.maximumIntervalDays);
      let days: number;
      if (rating === 2) {
        hardDays = Math.min(hardDays, goodDays);
        days = Math.max(1, hardDays);
      } else if (rating === 3) {
        days = Math.max(goodDays, hardDays === goodDays ? goodDays : hardDays + 1);
      } else {
        const rawEasy = nextIntervalDays(nextStability, cfg.desiredRetention, cfg.maximumIntervalDays);
        days = clamp(Math.max(rawEasy, goodDays + 1), 1, cfg.maximumIntervalDays);
      }
      nextCardState = 'review';
      nextStep = 0;
      scheduledDays = days;
      intervalMs = days * MS_PER_DAY;
    }
  }

  const nextState: FsrsMemoryState = {
    state: nextCardState,
    dueAtIso: new Date(nowMs + intervalMs).toISOString(),
    stability: round4(nextStability),
    difficulty: round4(nextDiff),
    elapsedDays: round4(elapsedDays),
    scheduledDays,
    reps: current.reps + 1,
    lapses: nextLapses,
    learningStep: nextStep,
    lastReviewAtIso: nowIso,
  };

  return {
    nextState,
    intervalMs,
    intervalLabel: formatIntervalLabel(intervalMs),
  };
}

export type FsrsRatingPreviews = Record<FsrsRating, { intervalMs: number; intervalLabel: string; dueAtIso: string }>;

/** Compute live interval previews for all 4 rating buttons. */
export function previewFsrsRatings(
  current: FsrsMemoryState,
  nowMs: number,
  config: Partial<FsrsSchedulerConfig> = {}
): FsrsRatingPreviews {
  const ratings: FsrsRating[] = [1, 2, 3, 4];
  const result = {} as FsrsRatingPreviews;
  for (const r of ratings) {
    const out = scheduleFsrs(current, r, nowMs, config);
    result[r] = {
      intervalMs: out.intervalMs,
      intervalLabel: out.intervalLabel,
      dueAtIso: out.nextState.dueAtIso,
    };
  }
  return result;
}
