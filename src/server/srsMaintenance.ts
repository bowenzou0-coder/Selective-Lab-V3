import type { LearnerPreferences, LearnerSrsHealthSnapshot } from '../shared/contracts.ts';
import {
  evaluateQuestionBankSrsHealth,
  optimizeFlashcardFsrs,
  shouldAutoRunSrsMaintenance,
} from '../shared/fsrsOptimizer.ts';
import type { AppRepository } from './storage/repository.ts';

/** Extracts a validated 19-element personalized FSRS weight vector if adopted for this learner. */
export function extractUserFsrsWeights(prefs?: LearnerPreferences | null): readonly number[] | undefined {
  const weights = prefs?.srsHealth?.flashcards?.weights;
  if (Array.isArray(weights) && weights.length >= 19 && weights.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return weights;
  }
  return undefined;
}

/**
 * Evaluates and optimizes both Flashcards FSRS-5 parameters and Question-Bank SM-2
 * spaced-repetition health for a learner, persisting the snapshot into learner_preferences.
 *
 * When `force` is false (the automatic background path), uses an O(1) guard so normal
 * reviews and submissions incur near-zero overhead until maintenance is actually due.
 */
export async function runLearnerSrsMaintenance(
  repo: AppRepository,
  studentId: string,
  options?: { force?: boolean; nowIso?: string }
): Promise<LearnerSrsHealthSnapshot> {
  const force = options?.force === true;
  const nowIso = options?.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();

  const [prefs, flashLogs] = await Promise.all([
    repo.getLearnerPreferences(studentId),
    repo.listFlashcardReviewLogs(studentId, 5000),
  ]);

  if (!force && prefs?.srsHealth && !shouldAutoRunSrsMaintenance(prefs.srsHealth, flashLogs.length, nowMs)) {
    return prefs.srsHealth;
  }

  const [questionMemory, skillStates] = await Promise.all([
    repo.getQuestionMemory(studentId),
    repo.getSkillStates(studentId),
  ]);

  const flashcards = optimizeFlashcardFsrs(flashLogs, nowIso);
  const questionBank = evaluateQuestionBankSrsHealth(questionMemory, skillStates, nowIso);
  const snapshot: LearnerSrsHealthSnapshot = {
    flashcards,
    questionBank,
    updatedAtIso: nowIso,
  };

  await repo.saveLearnerPreferences(studentId, {
    ...(prefs ?? {}),
    srsHealth: snapshot,
    updatedAtIso: prefs?.updatedAtIso ?? nowIso,
  });

  return snapshot;
}

/** Fire-and-forget automatic SRS maintenance hook; never fails the caller's request. */
export function triggerAutoSrsMaintenance(repo: AppRepository, studentId: string): void {
  void runLearnerSrsMaintenance(repo, studentId, { force: false }).catch((err) => {
    console.warn(`Auto SRS maintenance skipped for ${studentId}:`, err);
  });
}
