/**
 * Self-contained 4-section sample exam used by the interactive Guided Exam Walkthrough.
 * Covers every NSW Selective format (Reading Gapped Text, 5-option Maths with inline SVG,
 * 4-option Thinking Skills, and Writing Sprint) plus worked explanations, distractor rationales,
 * clickable evidence citations, sample dwell times, and a banded Writing critique + exemplar.
 *
 * Pure and network-free so running the sample exam never mutates real learner stats or locks sessions.
 */
import type {
  MarkingResult,
  QuestionItem,
  SessionSubmissionPayload,
  StimulusGroup,
  StudentQuestionView,
  WritingDeterministicMetrics,
  WritingEvaluationRecord,
} from '../../../shared/contracts.ts';
import { computeWritingMetrics, gradeSubmission, toStudentQuestionView } from '../../../shared/engine.ts';

const SAMPLE_READ_TEXT =
  'At low tide, the sandstone steps behind the old boatshed emerged from the harbour mist. {{gap:1}} For nearly thirty years, nobody had bothered to clear the barnacles from the lower landing.\n\nWhen Mara crouched beside the third step, her torch caught a dull glint wedged beneath an iron ring. {{gap:2}} She slipped the brass key into her coat pocket and hurried back toward the lighthouse path before the water returned.';

const SAMPLE_READ_STIMULUS: StimulusGroup = {
  stimulusId: 'stim_tutorial_read_1',
  stimulusFamilyId: 'stim_tutorial_read',
  version: 1,
  section: 'READ',
  genreOrTextType: 'gapped_text',
  title: 'The Low-Tide Steps',
  preamble: 'Read the short extract below. Choose the best sentence from Extracts A–C to fill each gap. One extract is a decoy.',
  mainTextMarkdown: SAMPLE_READ_TEXT,
  extracts: [
    {
      label: 'A',
      bodyMarkdown: 'Salt water still trickled across the grooves where timber skiffs had once been hauled ashore.',
      isDecoy: false,
    },
    {
      label: 'B',
      bodyMarkdown: 'On Saturday mornings, tourists queued outside the bakery on the main highway for cinnamon buns.',
      isDecoy: true,
    },
    {
      label: 'C',
      bodyMarkdown: 'Prying away a strip of wet kelp, she uncovered a tarnished key stamped with the keeper’s initials.',
      isDecoy: false,
    },
  ],
  sourceType: 'human_authored',
};

const SAMPLE_WRIT_STIMULUS: StimulusGroup = {
  stimulusId: 'stim_tutorial_writ_1',
  stimulusFamilyId: 'stim_tutorial_writ',
  version: 1,
  section: 'WRIT',
  genreOrTextType: 'narrative',
  title: 'The Forgotten Key',
  preamble:
    'Write a vivid narrative scene inspired by discovering an unexpected key hidden near your neighbourhood. Focus on sensory detail, tension, and a clear turning point.',
  sourceType: 'human_authored',
};

const SAMPLE_MATH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 170" width="320" height="170" role="img" aria-label="L-shaped courtyard garden with outer width 10 m, outer height 8 m, and a 4 m by 3 m corner cut out">
  <rect x="0" y="0" width="320" height="170" fill="#FAF9F7" rx="10" />
  <path d="M 60 30 L 180 30 L 180 75 L 260 75 L 260 140 L 60 140 Z" fill="#F3F2EE" stroke="#1F1E1D" stroke-width="2.2" stroke-linejoin="round" />
  <line x1="180" y1="30" x2="260" y2="30" stroke="#B4B0A8" stroke-width="1.4" stroke-dasharray="4 4" />
  <line x1="260" y1="30" x2="260" y2="75" stroke="#B4B0A8" stroke-width="1.4" stroke-dasharray="4 4" />
  <text x="160" y="158" text-anchor="middle" font-family="AnthropicSansText, sans-serif" font-size="13" font-weight="600" fill="#1F1E1D">10 m</text>
  <text x="42" y="90" text-anchor="middle" font-family="AnthropicSansText, sans-serif" font-size="13" font-weight="600" fill="#1F1E1D">8 m</text>
  <text x="220" y="24" text-anchor="middle" font-family="AnthropicSansText, sans-serif" font-size="12" fill="#5E5C57">4 m</text>
  <text x="278" y="56" text-anchor="middle" font-family="AnthropicSansText, sans-serif" font-size="12" fill="#5E5C57">3 m</text>
  <text x="160" y="12" text-anchor="middle" font-family="AnthropicSansText, sans-serif" font-size="10.5" fill="#696761">[Diagram not to scale]</text>
</svg>`;

const QUOTE_STEP_1 = 'the sandstone steps behind the old boatshed emerged from the harbour mist.';
const QUOTE_STEP_2 = 'her torch caught a dull glint wedged beneath an iron ring.';

export const SAMPLE_EXAM_STIMULI: Record<string, StimulusGroup> = {
  [SAMPLE_READ_STIMULUS.stimulusId]: SAMPLE_READ_STIMULUS,
  [SAMPLE_WRIT_STIMULUS.stimulusId]: SAMPLE_WRIT_STIMULUS,
};

export const SAMPLE_EXAM_QUESTIONS: QuestionItem[] = [
  {
    questionId: 'tutorial_sample_read_1',
    questionFamilyId: 'tutorial_sample_read',
    version: 1,
    section: 'READ',
    formatType: 'READ_GAPPED_TEXT',
    poolType: 'practice',
    qcStatus: 'active',
    stimulusId: SAMPLE_READ_STIMULUS.stimulusId,
    sharedPoolConfig: { reuseAllowed: false, poolKeys: ['A', 'B', 'C'] },
    parts: [
      {
        partId: 'tut_read_gap_1',
        partIndex: 0,
        slotRef: '1',
        promptText: 'Choose the sentence that best fits Gap 1.',
        skillId: 'READ.GAP.COHESIVE_BRIDGE',
        difficultyInitial: 4.1,
        targetTimeSec: 60,
        cognitiveDemand: 'analyze_infer',
        options: [],
        correctAnswerKey: 'A',
        workedExplanation:
          'Gap 1 follows the sandstone steps emerging at low tide. Extract A links directly to the receding salt water and the boatshed skiffs, whereas Extract B shifts abruptly to a highway bakery.',
        distractorRationales: {
          B: 'Extract B introduces an unrelated bakery setting and breaks the harbour scene.',
          C: 'Extract C mentions the tarnished key too early, before Mara shines her torch in paragraph 2.',
        },
        evidenceRefs: [
          {
            refId: 'E1',
            stimulusRevision: 1,
            targetKind: 'mainText',
            startOffset: SAMPLE_READ_TEXT.indexOf(QUOTE_STEP_1),
            endOffset: SAMPLE_READ_TEXT.indexOf(QUOTE_STEP_1) + QUOTE_STEP_1.length,
            quote: QUOTE_STEP_1,
          },
        ],
      },
      {
        partId: 'tut_read_gap_2',
        partIndex: 1,
        slotRef: '2',
        promptText: 'Choose the sentence that best fits Gap 2.',
        skillId: 'READ.GAP.REFERENTIAL_PRONOUN_LINK',
        difficultyInitial: 4.2,
        targetTimeSec: 60,
        cognitiveDemand: 'analyze_infer',
        options: [],
        correctAnswerKey: 'C',
        workedExplanation:
          'Immediately after Gap 2, Mara slips "the brass key" into her pocket. Extract C introduces that exact tarnished key after her torch catches the dull glint beneath the iron ring.',
        distractorRationales: {
          A: 'Extract A describes water trickling down the steps and never introduces the brass key referenced in the next sentence.',
          B: 'Extract B is a decoy unrelated to the harbour scene.',
        },
        evidenceRefs: [
          {
            refId: 'E2',
            stimulusRevision: 1,
            targetKind: 'mainText',
            startOffset: SAMPLE_READ_TEXT.indexOf(QUOTE_STEP_2),
            endOffset: SAMPLE_READ_TEXT.indexOf(QUOTE_STEP_2) + QUOTE_STEP_2.length,
            quote: QUOTE_STEP_2,
          },
        ],
      },
    ],
    provenance: { sourceType: 'human_authored', verifierAgreed: true, auditorReviewed: true },
  },
  {
    questionId: 'tutorial_sample_math_1',
    questionFamilyId: 'tutorial_sample_math',
    version: 1,
    section: 'MATH',
    formatType: 'MATH_MCQ_5',
    poolType: 'practice',
    qcStatus: 'active',
    visual: {
      visualType: 'inline_svg',
      altText: 'L-shaped garden formed by removing a 4 m by 3 m corner from a 10 m by 8 m rectangle.',
      svgMarkup: SAMPLE_MATH_SVG,
    },
    parts: [
      {
        partId: 'tut_math_p1',
        partIndex: 0,
        promptText:
          'An L-shaped courtyard garden is formed by cutting a 4 m × 3 m rectangular corner out of a 10 m × 8 m rectangle.\n\nWhat is the area of the shaded garden in m²?',
        skillId: 'MATH.GEO2D.COMPOSITE_AREA',
        difficultyInitial: 4.2,
        targetTimeSec: 65,
        cognitiveDemand: 'apply_procedural',
        trapTags: ['composite_cutout_addition_slip'],
        options: [
          { key: 'A', text: '56 m²' },
          { key: 'B', text: '68 m²' },
          { key: 'C', text: '72 m²' },
          { key: 'D', text: '80 m²' },
          { key: 'E', text: '92 m²' },
        ],
        correctAnswerKey: 'B',
        workedExplanation:
          'Compute the full outer rectangle first: 10 m × 8 m = 80 m². Subtract the cut-out corner: 4 m × 3 m = 12 m². Therefore the shaded area is 80 − 12 = 68 m².',
        distractorRationales: {
          A: 'Subtracting 24 m² doubles the cut-out corner by mistake.',
          C: 'Subtracting 8 m² uses only one side of the cut-out instead of 4 × 3 = 12 m².',
          D: '80 m² is the full outer rectangle before removing the 4 m × 3 m corner.',
          E: '92 m² adds the 12 m² cut-out instead of subtracting it.',
        },
      },
    ],
    provenance: { sourceType: 'human_authored', verifierAgreed: true, auditorReviewed: true },
  },
  {
    questionId: 'tutorial_sample_think_1',
    questionFamilyId: 'tutorial_sample_think',
    version: 1,
    section: 'THINK',
    formatType: 'THINK_MCQ_4',
    poolType: 'practice',
    qcStatus: 'active',
    stemPrefix: 'Rule: Every student who joins the Robotics Finals must have passed the safety check.',
    parts: [
      {
        partId: 'tut_think_p1',
        partIndex: 0,
        promptText:
          'Four students make statements about the Robotics Finals. If the rule above is true, which statement MUST also be true?',
        skillId: 'THINK.DEDUCT.CONDITIONAL_CHAINS',
        difficultyInitial: 4.3,
        targetTimeSec: 60,
        cognitiveDemand: 'evaluate_transfer',
        trapTags: ['converse_confusion'],
        options: [
          { key: 'A', text: 'If Liam passed the safety check, he joined the Robotics Finals.' },
          { key: 'B', text: 'If Priya did not pass the safety check, she did not join the Robotics Finals.' },
          { key: 'C', text: 'If Noah did not join the Robotics Finals, he failed the safety check.' },
          { key: 'D', text: 'Most students who passed the safety check joined the Robotics Finals.' },
        ],
        correctAnswerKey: 'B',
        workedExplanation:
          'The rule says: Finals → Safety check. Its logically equivalent contrapositive is: NOT Safety check → NOT Finals. That matches statement B exactly.',
        distractorRationales: {
          A: 'Converse trap: passing the safety check is necessary, not sufficient, to join the Finals.',
          C: 'Inverse trap: Noah could have passed the safety check and chosen not to enter.',
          D: 'The rule gives no proportion or majority ("most") information.',
        },
      },
    ],
    provenance: { sourceType: 'human_authored', verifierAgreed: true, auditorReviewed: true },
  },
  {
    questionId: 'tutorial_sample_writ_1',
    questionFamilyId: 'tutorial_sample_writ',
    version: 1,
    section: 'WRIT',
    formatType: 'WRIT_TYPED_TASK',
    poolType: 'practice',
    qcStatus: 'active',
    stimulusId: SAMPLE_WRIT_STIMULUS.stimulusId,
    writingSpec: {
      genre: 'Narrative',
      audience: 'Selective exam markers',
      purpose: 'Engage the reader with controlled pacing and vivid imagery',
      bulletSuggestions: [
        'Establish the setting using two specific sensory details',
        'Build a brief moment of hesitation before picking up the key',
        'End with a hint of what the key might unlock next',
      ],
      recommendedWordRange: [220, 400],
      timeLimitSec: 1800,
    },
    parts: [
      {
        partId: 'tut_writ_p1',
        partIndex: 0,
        promptText: 'Write a short opening or plan for "The Forgotten Key". (In this sample walkthrough, even a couple of sentences is plenty!)',
        skillId: 'WRIT.CRIT.IDEAS_CREATIVITY',
        difficultyInitial: 4.2,
        targetTimeSec: 1800,
        cognitiveDemand: 'evaluate_transfer',
        options: [],
        correctAnswerKey: '',
        workedExplanation: '',
      },
    ],
    provenance: { sourceType: 'human_authored', verifierAgreed: true, auditorReviewed: true },
  },
];

export const SAMPLE_STUDENT_VIEWS: StudentQuestionView[] = SAMPLE_EXAM_QUESTIONS.map((q) =>
  toStudentQuestionView(q, q.stimulusId ? SAMPLE_EXAM_STIMULI[q.stimulusId] : undefined, false)
);

export const SAMPLE_REVIEW_VIEWS: StudentQuestionView[] = SAMPLE_EXAM_QUESTIONS.map((q) =>
  toStudentQuestionView(q, q.stimulusId ? SAMPLE_EXAM_STIMULI[q.stimulusId] : undefined, true)
);

const FALLBACK_SAMPLE_ESSAY =
  'Rain tapped steadily against the corrugated roof of the old boatshed as I crouched near the loose sandstone step.\n\nWedged beneath a rusted iron ring lay a small brass key, cold and surprisingly heavy against my palm. Someone had hidden it where the rising tide would erase every footprint.\n\nBefore the water reached my shoes, I slipped the key into my pocket and glanced up toward the dark glass of the headland lighthouse.';

function buildSampleWritingEvaluation(responseText: string): WritingEvaluationRecord {
  return {
    evaluationId: 'eval_tutorial_sample_1',
    submissionId: 'wsub_tutorial_sample_1',
    evaluatorType: 'ai',
    modelId: 'sample-walkthrough',
    topicAdherencePass: true,
    overallBandEstimate: 'strong',
    overallBand: 'B',
    overallBandDescriptor: 'Thorough — Strong',
    overallVerdict:
      'Sample AI rubric critique: clear atmospheric opening and tight scene focus. Expanding the middle beat with a sharper sensory contrast lifts this into Band A.',
    totalMarks: 15,
    maxTotalMarks: 20,
    criteriaScores: [
      {
        criterionSkillId: 'WRIT.CRIT.TOPIC_PROMPT_ADHERENCE',
        score: 3,
        maxMarks: 4,
        band: 'B',
        comment: 'Directly engages with the hidden key prompt and keeps tension anchored in the setting.',
      },
      {
        criterionSkillId: 'WRIT.CRIT.IDEAS_CREATIVITY',
        score: 3,
        maxMarks: 4,
        band: 'B',
        comment: 'Strong mystery hook connecting the tide, the boatshed, and the headland lighthouse.',
      },
      {
        criterionSkillId: 'WRIT.CRIT.PURPOSE_AUDIENCE_VOICE',
        score: 2,
        maxMarks: 3,
        band: 'B',
        comment: 'Authentic Year 6 narrative voice with steady suspense.',
      },
      {
        criterionSkillId: 'WRIT.CRIT.STRUCTURE_LAYOUT',
        score: 2,
        maxMarks: 3,
        band: 'B',
        comment: 'Clean paragraph progression from discovery to turning point.',
      },
      {
        criterionSkillId: 'WRIT.CRIT.STYLE_VOCABULARY',
        score: 3,
        maxMarks: 3,
        band: 'A',
        comment: 'Precise tactile choices ("corrugated roof", "tarnished brass", "rising tide").',
      },
      {
        criterionSkillId: 'WRIT.CRIT.GRAMMAR_SPELLING_PUNCT',
        score: 2,
        maxMarks: 3,
        band: 'B',
        comment: 'Accurate punctuation and varied sentence openings.',
      },
    ],
    topStrengths: [
      'Concrete sensory grounding from the opening sentence',
      'Clean cliffhanger linking the key to the headland lighthouse',
    ],
    priorityFixes: [
      'Slow down the moment of hesitation right before picking up the key',
      'Add one contrasting sound or internal thought to deepen tension',
    ],
    annotations: responseText.includes('corrugated roof')
      ? [
          {
            id: 'tut_ann_1',
            kind: 'strength',
            quote: 'Rain tapped steadily against the corrugated roof',
            tag: 'Sensory opener',
            comment: 'Sound detail establishes place immediately without over-explaining.',
            criterionSkillId: 'WRIT.CRIT.STYLE_VOCABULARY',
          },
          {
            id: 'tut_ann_2',
            kind: 'suggestion',
            quote: 'I slipped the key into my pocket',
            tag: 'Pacing beat',
            comment: 'Pause for one line of hesitation here to heighten suspense before moving.',
            rewrite: 'My fingers hovered over the cold teeth of the key before I closed my fist around it.',
            criterionSkillId: 'WRIT.CRIT.IDEAS_CREATIVITY',
          },
        ]
      : [],
    exemplar: {
      title: 'The Brass Teeth Beneath the Step',
      text: 'Low tide smelled of wet kelp and rusted chain. Beneath the third sandstone step, salt water slid out of a hairline crack, revealing a brass bow no wider than my thumb.\n\nI listened first—only gulls wheeling above the empty slipway—before prying the key free. Its cold weight felt deliberate, as though whoever tucked it beneath the iron ring expected only one person to return before the harbour rose again.\n\nFarther up the headland, the shuttered watch-room door rattled once in the wind.',
      keyTakeaway: 'Notice how every paragraph advances tension through physical detail rather than telling the reader "I felt scared."',
      annotations: [
        {
          id: 'tut_ex_1',
          quote: 'Low tide smelled of wet kelp and rusted chain.',
          tag: 'Immediate immersion',
          explanation: 'Anchors the reader in smell and texture in nine words.',
        },
        {
          id: 'tut_ex_2',
          quote: 'the shuttered watch-room door rattled once in the wind.',
          tag: 'Restrained ending',
          explanation: 'Points forward to what the key unlocks without rushing the plot.',
        },
      ],
    },
    createdAt: new Date().toISOString(),
  };
}

export function gradeSampleQuestion(
  questionId: string,
  answersByPartId: Record<string, string | null>
): MarkingResult[] {
  const q = SAMPLE_EXAM_QUESTIONS.find((item) => item.questionId === questionId);
  if (!q || q.formatType === 'WRIT_TYPED_TASK') return [];
  return gradeSubmission(q, answersByPartId).results;
}

export function gradeSampleExam(input: {
  answersByPartId: Record<string, string | null>;
  writingDraft: { planNotes: string; responseText: string };
  questionTimeSecById: Record<string, number>;
}): {
  correctSlots: number;
  totalSlots: number;
  reviewResults: Record<string, MarkingResult[]>;
  questionTimeSecById: Record<string, number>;
  sessionImpact: NonNullable<SessionSubmissionPayload['sessionImpact']>;
  writingReview: {
    submissionId: string;
    questionId: string;
    metrics: WritingDeterministicMetrics;
    evaluations: WritingEvaluationRecord[];
    responseText: string;
    planNotes: string;
  }[];
} {
  const reviewResults: Record<string, MarkingResult[]> = {};
  let totalSlots = 0;
  let correctSlots = 0;
  let timeTrapCount = 0;
  let rushedMissCount = 0;

  // Ensure every objective question has a realistic dwell time for the timing-badge demo
  const effectiveTimes: Record<string, number> = {
    tutorial_sample_read_1: Math.max(25, input.questionTimeSecById.tutorial_sample_read_1 ?? 48),
    tutorial_sample_math_1: Math.max(12, input.questionTimeSecById.tutorial_sample_math_1 ?? 52),
    tutorial_sample_think_1: Math.max(10, input.questionTimeSecById.tutorial_sample_think_1 ?? 34),
    tutorial_sample_writ_1: Math.max(15, input.questionTimeSecById.tutorial_sample_writ_1 ?? 40),
  };

  for (const q of SAMPLE_EXAM_QUESTIONS) {
    if (q.formatType === 'WRIT_TYPED_TASK') {
      reviewResults[q.questionId] = [];
      continue;
    }
    const { results } = gradeSubmission(q, input.answersByPartId);
    reviewResults[q.questionId] = results;
    for (const r of results) {
      totalSlots++;
      if (r.isCorrect) correctSlots++;
    }
    const allClean = results.every((r) => r.isCorrect);
    const dwell = effectiveTimes[q.questionId] ?? 0;
    const targetSum = q.parts.reduce((s, p) => s + (p.targetTimeSec || 60), 0);
    if (!allClean) {
      if (dwell >= Math.max(90, targetSum * 1.8)) timeTrapCount++;
      else if (dwell <= 15 && results.some((r) => r.selectedAnswer !== null)) rushedMissCount++;
    }
  }

  const writQ = SAMPLE_EXAM_QUESTIONS.find((q) => q.formatType === 'WRIT_TYPED_TASK')!;
  const responseText =
    input.writingDraft.responseText.trim().split(/\s+/).filter(Boolean).length >= 12
      ? input.writingDraft.responseText
      : FALLBACK_SAMPLE_ESSAY;
  const planNotes =
    input.writingDraft.planNotes.trim() ||
    '1. Boatshed steps at low tide\n2. Find brass key under iron ring\n3. Look toward headland lighthouse';
  const metrics = computeWritingMetrics(writQ.writingSpec!, responseText);

  return {
    correctSlots,
    totalSlots,
    reviewResults,
    questionTimeSecById: effectiveTimes,
    sessionImpact: {
      repairsCleared: correctSlots > 0 ? 1 : 0,
      newRepairs: Math.max(0, totalSlots - correctSlots),
      timeTrapCount,
      rushedMissCount,
    },
    writingReview: [
      {
        submissionId: 'wsub_tutorial_sample_1',
        questionId: writQ.questionId,
        metrics,
        evaluations: [buildSampleWritingEvaluation(responseText)],
        responseText,
        planNotes,
      },
    ],
  };
}
