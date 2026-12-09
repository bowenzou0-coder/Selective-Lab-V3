import type {
  MarkingResult,
  PracticeVariantItem,
  PracticeVariantsResponse,
  StudentQuestionView,
} from '../../../shared/contracts';

const STORAGE_PREFIX = 'selective_lab_similar_drill_v1:';

export interface StoredSimilarDrillState {
  sessionId: string;
  seedQuestionId: string;
  drill: PracticeVariantsResponse;
  currentIndex: number;
  answersByPartId: Record<string, string | null>;
  eliminatedByPartId: Record<string, string[]>;
  checkedVariantIds: string[];
  finished: boolean;
  /** Prompt snippets from previous rounds on this seed question so "5 more" avoids repeats. */
  previousPrompts: string[];
}

export function isStudentQuestionEligibleForSimilar(
  question: Pick<StudentQuestionView, 'section' | 'formatType' | 'parts'> | null | undefined
): boolean {
  if (!question) return false;
  if (question.section !== 'MATH' && question.section !== 'THINK') return false;
  if (question.formatType !== 'MATH_MCQ_5' && question.formatType !== 'THINK_MCQ_4') return false;
  return Array.isArray(question.parts) && question.parts.length === 1;
}

export function variantToStudentQuestionView(item: PracticeVariantItem): StudentQuestionView {
  return {
    questionId: item.variantId,
    section: item.section,
    formatType: item.formatType,
    ...(item.stemPrefix ? { stemPrefix: item.stemPrefix } : {}),
    ...(item.visual ? { visual: item.visual } : {}),
    parts: [
      {
        partId: item.partId,
        partIndex: 0,
        promptText: item.promptText,
        skillId: item.skillId,
        difficultyInitial: 3,
        targetTimeSec: 60,
        cognitiveDemand: 'apply_procedural',
        options: item.options,
      },
    ],
  };
}

export function gradePracticeVariant(
  item: PracticeVariantItem,
  selectedAnswer: string | null | undefined
): MarkingResult {
  const picked = selectedAnswer ?? null;
  const isCorrect = picked !== null && picked === item.correctAnswerKey;
  return {
    partId: item.partId,
    isCorrect,
    selectedAnswer: picked,
    correctAnswerKey: item.correctAnswerKey,
    workedExplanation: item.workedExplanation,
    ...(!isCorrect && picked !== null && item.distractorNote
      ? { distractorRationale: item.distractorNote }
      : {}),
  };
}

export function scorePracticeVariants(
  items: readonly PracticeVariantItem[],
  answersByPartId: Record<string, string | null>
): { correct: number; total: number; accuracyPct: number } {
  let correct = 0;
  for (const item of items) {
    if (answersByPartId[item.partId] === item.correctAnswerKey) {
      correct += 1;
    }
  }
  const total = items.length;
  const accuracyPct = total > 0 ? Math.round((correct / total) * 100) : 0;
  return { correct, total, accuracyPct };
}

function getStorageKey(sessionId: string, seedQuestionId: string): string {
  return `${STORAGE_PREFIX}${sessionId}:${seedQuestionId}`;
}

export function readStoredSimilarDrill(
  sessionId: string,
  seedQuestionId: string
): StoredSimilarDrillState | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(getStorageKey(sessionId, seedQuestionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSimilarDrillState;
    if (!parsed?.drill?.items?.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredSimilarDrill(state: StoredSimilarDrillState): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(
      getStorageKey(state.sessionId, state.seedQuestionId),
      JSON.stringify(state)
    );
  } catch {
    // ignore storage quota errors
  }
}
