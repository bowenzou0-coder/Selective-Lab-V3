/**
 * Difficulty-aware daily calibration (progressive overload + confidence protection).
 *
 * Calibrated directly against Selective Lab's empirical bank distribution:
 * - Lower band (<= 4.35): accessible & 1.2x items
 * - Upper band (> 4.35): 1.35x–1.5x selective stretch items (4.4–5.0)
 *
 * High accuracy + solid pace progressively overloads toward upper-band selective items.
 * Low accuracy or a recent rough patch steps down to accessible items with a warm-up ramp
 * so confidence stays intact while gaps are repaired.
 */
import type {
  DifficultyCalibrationTier,
  DifficultyPreset,
  PartAttemptRecord,
  SectionDifficultyCalibration,
  SkillState,
} from './contracts.ts';
import { SKILLS_TAXONOMY } from './skills.ts';

export type ObjectiveSection = 'READ' | 'MATH' | 'THINK';

const OBJECTIVE_SECTIONS: readonly ObjectiveSection[] = ['READ', 'MATH', 'THINK'];
const SKILL_SECTION_MAP = new Map<string, string>(SKILLS_TAXONOMY.map((s) => [s.skillId, s.section]));

function sectionForSkillId(skillId: string): ObjectiveSection | null {
  const fromTax = SKILL_SECTION_MAP.get(skillId);
  if (fromTax === 'READ' || fromTax === 'MATH' || fromTax === 'THINK') return fromTax;
  if (skillId.startsWith('READ.')) return 'READ';
  if (skillId.startsWith('MATH.')) return 'MATH';
  if (skillId.startsWith('THINK.')) return 'THINK';
  return null;
}

export interface DifficultyCalibrationInput {
  skillStates: Record<string, SkillState>;
  /** Optional recent non-sandbox attempts (newest first) for fast reaction to hot/cold streaks. */
  recentAttempts?: readonly Pick<
    PartAttemptRecord,
    'skillId' | 'isCorrect' | 'difficultyAtAttempt' | 'timeSpentSec' | 'isSandbox'
  >[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function tierToSpec(tier: DifficultyCalibrationTier): {
  lowBandShare: number;
  targetDifficulty: number;
  warmUpRamp: boolean;
  recommendedPreset: DifficultyPreset;
} {
  switch (tier) {
    case 'confidence_rebuild':
      return { lowBandShare: 0.82, targetDifficulty: 3.95, warmUpRamp: true, recommendedPreset: 'easy' };
    case 'consolidate':
      return { lowBandShare: 0.65, targetDifficulty: 4.2, warmUpRamp: true, recommendedPreset: 'easy' };
    case 'balanced':
      return { lowBandShare: 0.5, targetDifficulty: 4.4, warmUpRamp: false, recommendedPreset: 'medium' };
    case 'progressive_overload':
      return { lowBandShare: 0.25, targetDifficulty: 4.68, warmUpRamp: false, recommendedPreset: 'hard' };
    case 'selective_peak':
      return { lowBandShare: 0.15, targetDifficulty: 4.88, warmUpRamp: false, recommendedPreset: 'hard' };
  }
}

export function computeSectionDifficultyCalibration(
  input: DifficultyCalibrationInput
): Record<ObjectiveSection, SectionDifficultyCalibration> {
  const attemptsBySec: Record<ObjectiveSection, { isCorrect: boolean; difficulty: number }[]> = {
    READ: [],
    MATH: [],
    THINK: [],
  };

  if (input.recentAttempts) {
    for (const att of input.recentAttempts) {
      if (att.isSandbox) continue;
      const sec = sectionForSkillId(att.skillId);
      if (!sec) continue;
      if (attemptsBySec[sec].length < 24) {
        attemptsBySec[sec].push({
          isCorrect: Boolean(att.isCorrect),
          difficulty: Number.isFinite(att.difficultyAtAttempt) ? att.difficultyAtAttempt : 4.2,
        });
      }
    }
  }

  const out = {} as Record<ObjectiveSection, SectionDifficultyCalibration>;

  for (const sec of OBJECTIVE_SECTIONS) {
    // Aggregate skill states for this section (weighted by attempts so brand-new skills don't swamp history)
    let skillAttemptsSum = 0;
    let weightedEwmaSum = 0;
    let weightedTimeRatioSum = 0;
    let totalWeight = 0;

    for (const st of Object.values(input.skillStates)) {
      if (sectionForSkillId(st.skillId) !== sec) continue;
      if (st.attemptsCount <= 0) continue;
      const w = Math.min(12, st.attemptsCount);
      skillAttemptsSum += st.attemptsCount;
      weightedEwmaSum += st.ewmaAccuracy * w;
      weightedTimeRatioSum += (st.avgTimeRatio || 1.0) * w;
      totalWeight += w;
    }

    const ewmaAcc = totalWeight > 0 ? weightedEwmaSum / totalWeight : null;
    const avgTimeRatio = totalWeight > 0 ? Number((weightedTimeRatioSum / totalWeight).toFixed(2)) : 1.0;

    const recent = attemptsBySec[sec];
    const recentCount = recent.length;

    // Recency-weighted accuracy over last up to 24 attempts (exponential decay alpha = 0.9)
    let recentAcc: number | null = null;
    if (recentCount > 0) {
      let num = 0;
      let den = 0;
      for (let i = 0; i < recentCount; i++) {
        const w = Math.pow(0.92, i);
        num += (recent[i].isCorrect ? 1 : 0) * w;
        den += w;
      }
      recentAcc = den > 0 ? num / den : null;
    }

    // Blend recent attempts (65%) with skill EWMA (35%) when both exist
    let blendedAcc: number | null = null;
    if (recentAcc !== null && ewmaAcc !== null) {
      blendedAcc = recentAcc * 0.65 + ewmaAcc * 0.35;
    } else if (recentAcc !== null) {
      blendedAcc = recentAcc;
    } else if (ewmaAcc !== null) {
      blendedAcc = ewmaAcc;
    }

    const effectiveSample = Math.max(recentCount, skillAttemptsSum);

    // Detect an acute rough patch (last 6 attempts <= 33% correct) to prevent confidence spiral
    const lastSix = recent.slice(0, 6);
    const roughPatch = lastSix.length >= 5 && lastSix.filter((a) => a.isCorrect).length <= 2;

    // Detect strong hot streak on upper-band questions
    const hardAttempts = recent.filter((a) => a.difficulty > 4.35);
    const hardAccuracy =
      hardAttempts.length >= 4
        ? hardAttempts.filter((a) => a.isCorrect).length / hardAttempts.length
        : null;

    let tier: DifficultyCalibrationTier = 'balanced';

    if (effectiveSample < 4 || blendedAcc === null) {
      // Cold start: balanced with warm-up ramp so new students ease in smoothly
      out[sec] = {
        section: sec,
        tier: 'balanced',
        lowBandShare: 0.55,
        targetDifficulty: 4.3,
        warmUpRamp: true,
        recommendedPreset: 'medium',
        recentAccuracy: blendedAcc !== null ? Number(blendedAcc.toFixed(3)) : null,
        recentSampleSize: effectiveSample,
        avgTimeRatio,
      };
      continue;
    }

    if (blendedAcc < 0.54 || (roughPatch && blendedAcc < 0.64)) {
      tier = 'confidence_rebuild';
    } else if (blendedAcc < 0.68) {
      tier = 'consolidate';
    } else if (blendedAcc < 0.82) {
      tier = 'balanced';
    } else if (
      blendedAcc >= 0.9 &&
      effectiveSample >= 8 &&
      avgTimeRatio <= 1.15 &&
      (hardAccuracy === null || hardAccuracy >= 0.78)
    ) {
      tier = 'selective_peak';
    } else if (blendedAcc >= 0.82 && avgTimeRatio <= 1.28) {
      tier = 'progressive_overload';
    } else {
      // High accuracy but very slow (>1.28x target): hold balanced to build timed fluency before overloading further
      tier = 'balanced';
    }

    const spec = tierToSpec(tier);
    out[sec] = {
      section: sec,
      tier,
      ...spec,
      recentAccuracy: Number(clamp(blendedAcc, 0, 1).toFixed(3)),
      recentSampleSize: effectiveSample,
      avgTimeRatio,
    };
  }

  return out;
}

/** Summarizes per-section difficulty calibrations into a single ZPD offset [-0.75 .. +0.75]. */
export function deriveOverallZpdOffset(
  cal: Record<ObjectiveSection, SectionDifficultyCalibration>
): number {
  const tierOffsets: Record<DifficultyCalibrationTier, number> = {
    confidence_rebuild: -0.65,
    consolidate: -0.3,
    balanced: 0,
    progressive_overload: 0.4,
    selective_peak: 0.7,
  };
  const values = OBJECTIVE_SECTIONS.map((s) => tierOffsets[cal[s].tier]);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Number(clamp(mean, -0.75, 0.75).toFixed(2));
}
