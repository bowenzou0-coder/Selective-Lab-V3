import crypto from 'node:crypto';
import { ThinkingLevel, Type } from '@google/genai';
import type {
  AnswerOption,
  PracticeVariantItem,
  PracticeVariantsResponse,
  QuestionItem,
  VisualSpec,
} from '../shared/contracts.ts';
import { SKILLS_TAXONOMY } from '../shared/skills.ts';
import {
  createGeminiClient,
  GeminiServiceError,
  getGeminiPracticeGenFallbackModel,
  getGeminiPracticeGenModel,
  normalizeGeminiError,
} from './geminiClient.ts';

const SKILL_NAME_BY_ID = new Map(SKILLS_TAXONOMY.map((s) => [s.skillId, s.displayName]));

const MATH_OPTION_KEYS = ['A', 'B', 'C', 'D', 'E'] as const;
const THINK_OPTION_KEYS = ['A', 'B', 'C', 'D'] as const;

export const DEFAULT_PRACTICE_VARIANT_COUNT = 5;
export const MIN_PRACTICE_VARIANT_COUNT = 3;
export const MAX_PRACTICE_VARIANT_COUNT = 5;

export function isQuestionEligibleForPracticeVariants(question: QuestionItem): boolean {
  if (question.section !== 'MATH' && question.section !== 'THINK') return false;
  if (question.formatType !== 'MATH_MCQ_5' && question.formatType !== 'THINK_MCQ_4') return false;
  return Array.isArray(question.parts) && question.parts.length === 1;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function normalizeComparableText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,;:]+$/g, '')
    .trim();
}

/** Clean accidental markdown bold, escaped newlines, and plain unit powers so stems match Selective Lab typography. */
function cleanAuthoringText(text: string): string {
  return text
    .replace(/\\n/g, '\n')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\b(mm|cm|m|km)2\b/g, '$1²')
    .replace(/\b(mm|cm|m|km)3\b/g, '$1³')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sanitizeTableData(
  raw: unknown
): VisualSpec | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { caption?: unknown; headers?: unknown; rows?: unknown };
  if (!Array.isArray(candidate.headers) || !Array.isArray(candidate.rows)) return undefined;
  const headers = candidate.headers
    .map((h) => (typeof h === 'string' || typeof h === 'number' ? String(h).trim() : ''))
    .filter((h) => h.length > 0)
    .slice(0, 6);
  if (headers.length < 2) return undefined;

  const rows: (string | number)[][] = [];
  for (const r of candidate.rows.slice(0, 8)) {
    if (!Array.isArray(r) || r.length !== headers.length) continue;
    const cleaned = r.map((cell) => {
      if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
      if (typeof cell === 'string') return cell.trim();
      return String(cell ?? '').trim();
    });
    if (cleaned.every((c) => String(c).length === 0)) continue;
    rows.push(cleaned);
  }
  if (rows.length === 0) return undefined;

  const caption =
    typeof candidate.caption === 'string' && candidate.caption.trim().length > 0
      ? candidate.caption.trim().slice(0, 140)
      : undefined;

  return {
    visualType: 'structured_table',
    altText: caption || 'Practice data table',
    tableData: {
      headers,
      rows,
      ...(caption ? { caption } : {}),
    },
  };
}

interface RawVariantInput {
  stemPrefix?: unknown;
  promptText?: unknown;
  tableData?: unknown;
  workedExplanation?: unknown;
  correctAnswerText?: unknown;
  options?: unknown;
  correctAnswerKey?: unknown;
  distractorNote?: unknown;
}

export function normalizeGeneratedPracticeVariants(input: {
  rawJsonText: string;
  seedQuestion: QuestionItem;
  targetCount: number;
}): PracticeVariantItem[] {
  const cleaned = stripJsonFences(input.rawJsonText);
  let parsed: { variants?: unknown };
  try {
    parsed = JSON.parse(cleaned) as { variants?: unknown };
  } catch {
    throw new GeminiServiceError(502, 'Gemini returned malformed JSON for practice variants.');
  }

  const rawList = Array.isArray(parsed?.variants) ? parsed.variants : [];
  const section = input.seedQuestion.section as 'MATH' | 'THINK';
  const formatType = input.seedQuestion.formatType as 'MATH_MCQ_5' | 'THINK_MCQ_4';
  const expectedKeys = formatType === 'MATH_MCQ_5' ? MATH_OPTION_KEYS : THINK_OPTION_KEYS;
  const seedPart = input.seedQuestion.parts[0];
  const seedPromptNorm = normalizeComparableText(seedPart?.promptText || '');
  const seenPrompts = new Set<string>([seedPromptNorm]);
  const batchId = crypto.randomUUID().slice(0, 8);
  const valid: PracticeVariantItem[] = [];

  for (const entry of rawList) {
    if (valid.length >= input.targetCount) break;
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as RawVariantInput;

    const promptText = typeof raw.promptText === 'string' ? cleanAuthoringText(raw.promptText) : '';
    const workedExplanation =
      typeof raw.workedExplanation === 'string' ? cleanAuthoringText(raw.workedExplanation) : '';
    if (promptText.length < 12 || workedExplanation.length < 12) continue;

    const promptNorm = normalizeComparableText(promptText);
    if (seenPrompts.has(promptNorm)) continue;

    if (!Array.isArray(raw.options) || raw.options.length !== expectedKeys.length) continue;

    // Re-key options in A..E / A..D order
    const byKey = new Map<string, string>();
    let malformedOption = false;
    for (let i = 0; i < raw.options.length; i++) {
      const opt = raw.options[i] as { key?: unknown; text?: unknown };
      const key = typeof opt?.key === 'string' ? opt.key.trim().toUpperCase() : expectedKeys[i];
      const text = typeof opt?.text === 'string' ? cleanAuthoringText(opt.text) : '';
      if (!expectedKeys.includes(key as never) || !text || byKey.has(key)) {
        malformedOption = true;
        break;
      }
      byKey.set(key, text);
    }
    if (malformedOption || byKey.size !== expectedKeys.length) continue;

    const options: AnswerOption[] = expectedKeys.map((k) => ({ key: k, text: byKey.get(k)! }));
    // Ensure all option values are pairwise distinct
    const distinctOptionTexts = new Set(options.map((o) => normalizeComparableText(o.text)));
    if (distinctOptionTexts.size !== options.length) continue;

    let correctAnswerKey =
      typeof raw.correctAnswerKey === 'string' ? raw.correctAnswerKey.trim().toUpperCase() : '';
    const correctAnswerText =
      typeof raw.correctAnswerText === 'string' ? cleanAuthoringText(raw.correctAnswerText) : '';
    const answerTextNorm = normalizeComparableText(correctAnswerText);

    // Cross-check correctAnswerKey against solve-first correctAnswerText
    if (answerTextNorm) {
      const keyedOpt = options.find((o) => o.key === correctAnswerKey);
      const keyedMatches = keyedOpt && normalizeComparableText(keyedOpt.text) === answerTextNorm;
      if (!keyedMatches) {
        const matchedOpt = options.find((o) => normalizeComparableText(o.text) === answerTextNorm);
        if (matchedOpt) {
          correctAnswerKey = matchedOpt.key;
        } else if (!keyedOpt) {
          continue;
        }
      }
    }

    if (!expectedKeys.includes(correctAnswerKey as never)) continue;

    const stemPrefix =
      typeof raw.stemPrefix === 'string' && raw.stemPrefix.trim().length > 0
        ? cleanAuthoringText(raw.stemPrefix)
        : undefined;
    const distractorNote =
      typeof raw.distractorNote === 'string' && raw.distractorNote.trim().length > 0
        ? cleanAuthoringText(raw.distractorNote)
        : undefined;
    const visual = sanitizeTableData(raw.tableData);

    const idx = valid.length + 1;
    seenPrompts.add(promptNorm);
    valid.push({
      variantId: `ephem_${batchId}_${idx}`,
      partId: `ephem_${batchId}_${idx}_p1`,
      section,
      formatType,
      skillId: seedPart.skillId,
      ...(stemPrefix ? { stemPrefix } : {}),
      ...(visual ? { visual } : {}),
      promptText,
      options,
      correctAnswerKey,
      workedExplanation,
      ...(distractorNote ? { distractorNote } : {}),
    });
  }

  if (valid.length === 0) {
    throw new GeminiServiceError(
      502,
      'Generated practice questions did not pass answer-key verification. Please try again.'
    );
  }

  return valid;
}

async function callPracticeGenModelOnce(
  modelId: string,
  systemInstruction: string,
  prompt: string,
  expectedKeys: readonly string[],
  thinkingLevel: ThinkingLevel
): Promise<string> {
  // One upstream call per model attempt. No client-side abort: reasoning models need the time,
  // and the function's maxDuration (vercel.json) still bounds the request.
  try {
    const ai = await createGeminiClient();
    const response = await ai.models.generateContent({
      model: modelId,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            variants: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  stemPrefix: {
                    type: Type.STRING,
                    description: 'Optional concise boxed rule/setup text if the seed archetype uses one.',
                  },
                  promptText: {
                    type: Type.STRING,
                    description: 'Complete, self-contained question stem in clear Australian English.',
                  },
                  tableData: {
                    type: Type.OBJECT,
                    description:
                      'Optional structured table ONLY if the archetype naturally uses a data table; omit otherwise.',
                    properties: {
                      caption: { type: Type.STRING },
                      headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                      rows: {
                        type: Type.ARRAY,
                        items: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                    },
                    required: ['headers', 'rows'],
                  },
                  workedExplanation: {
                    type: Type.STRING,
                    description:
                      'Step-by-step verified calculation/deduction showing EVERY arithmetic step BEFORE writing options.',
                  },
                  correctAnswerText: {
                    type: Type.STRING,
                    description: 'Exact final answer text matching the verified workedExplanation.',
                  },
                  options: {
                    type: Type.ARRAY,
                    description: `Exactly ${expectedKeys.length} distinct options (${expectedKeys.join(', ')}), one matching correctAnswerText and the rest plausible single-mistake distractors.`,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        key: { type: Type.STRING },
                        text: { type: Type.STRING },
                      },
                      required: ['key', 'text'],
                    },
                  },
                  correctAnswerKey: {
                    type: Type.STRING,
                    description: `Exact option letter (${expectedKeys.join('/')}) whose text equals correctAnswerText.`,
                  },
                  distractorNote: {
                    type: Type.STRING,
                    description: 'One short sentence explaining the most common mistake students make on this archetype.',
                  },
                },
                required: [
                  'promptText',
                  'workedExplanation',
                  'correctAnswerText',
                  'options',
                  'correctAnswerKey',
                ],
              },
            },
          },
          required: ['variants'],
        },
      },
    });
    return (response.text ?? '').trim();
  } catch (err) {
    throw normalizeGeminiError(err, modelId);
  }
}

export async function generatePracticeVariantsWithGemini(input: {
  seedQuestion: QuestionItem;
  count?: number;
  avoidPrompts?: string[];
  generateTextFn?: (promptJson: string, modelId?: string) => Promise<string>;
}): Promise<PracticeVariantsResponse> {
  if (!isQuestionEligibleForPracticeVariants(input.seedQuestion)) {
    throw new GeminiServiceError(
      400,
      'Instant similar-question drills are supported for Mathematical Reasoning and Thinking Skills questions.'
    );
  }

  const count = Math.max(
    MIN_PRACTICE_VARIANT_COUNT,
    Math.min(MAX_PRACTICE_VARIANT_COUNT, Math.round(input.count ?? DEFAULT_PRACTICE_VARIANT_COUNT))
  );
  const section = input.seedQuestion.section as 'MATH' | 'THINK';
  const formatType = input.seedQuestion.formatType as 'MATH_MCQ_5' | 'THINK_MCQ_4';
  const expectedKeys = formatType === 'MATH_MCQ_5' ? MATH_OPTION_KEYS : THINK_OPTION_KEYS;
  const seedPart = input.seedQuestion.parts[0];
  const skillName = SKILL_NAME_BY_ID.get(seedPart.skillId) || seedPart.skillId;

  const hasDiagramSeed =
    input.seedQuestion.visual &&
    (input.seedQuestion.visual.visualType === 'inline_svg' ||
      input.seedQuestion.visual.visualType === 'image_asset');

  const sectionCraftRules =
    section === 'MATH'
      ? [
          '- Stage 3 Maths craft: paper-solvable with no calculator, clean integers/fractions/units, zero high-school algebra (no quadratics, trig, logs, or formal nCr/nPr).',
          '- workedExplanation: numbered Year 6 steps 1), 2), 3) with units, a quick sanity check, ending on the exact final value and answer letter.',
        ]
      : [
          '- Year 6 Thinking craft: crisp everyday reasoning in plain English — zero Latin fallacy jargon (no "modus tollens" or "ad hominem"). Preserve the seed structure (e.g. boxed rules in stemPrefix and "A <Name1> only / B <Name2> only / C Both / D Neither" when the seed asks whose reasoning is correct).',
          '- workedExplanation: walk the rule chain or concrete counter-example clearly in plain Year 6 English, ending on why the correct letter holds.',
        ];

  const systemInstruction = [
    'You are an NSW Selective High School (Year 5–6) question writer crafting exam-grade isomorphic practice.',
    `Generate EXACTLY ${count} fresh questions drilling the EXACT SAME underlying method, reasoning bridge, and depth as the seed question.`,
    'Craft & taste:',
    '- Give each question a distinct, grounded everyday Australian scenario (e.g. ferry timetable, school carnival, bakery tray, bushwalk, library shelf) — never dry generic filler, and never reuse names, numbers, or phrasing across variants or from the seed.',
    '- Ramp smoothly from Q1 (clean direct rep of the seed method) up to Q5 (full seed-level sharpness).',
    '- Scannable layout: split multi-condition stems into short \\n\\n paragraphs (context -> conditions/list -> closing question). Put every "• " bullet or numbered statement on its own line with blank lines around lists. Put boxed premises in stemPrefix if the seed uses one.',
    '- Typography: Australian spelling (colour, metre, litre), Unicode units (cm², m³, km², ×, ÷, °), zero raw **bold** markdown (use plain text or occasional ALL-CAPS like NOT, MUST, SMALLEST).',
    ...sectionCraftRules,
    'Verification & answer hygiene:',
    `- SOLVE FIRST: finish and double-check workedExplanation BEFORE choosing correctAnswerText, options, and correctAnswerKey.`,
    `- Exactly ${expectedKeys.length} unique options (${expectedKeys.join(', ')}); no "all/none of the above"; keep option lengths balanced so the correct choice never telegraphs itself.`,
    `- Spread correctAnswerKey naturally across ${expectedKeys.join(', ')} (no letter >2 times, never 3 identical letters in a row). Every distractor must come from a real Year 6 slip on this exact method, with zero second valid answers.`,
    hasDiagramSeed
      ? '- The seed had a diagram: DO NOT emit SVG or refer to an unseen picture. Express every geometric/spatial constraint cleanly in self-contained text (plus a compact tableData only if helpful).'
      : '- Include optional tableData only when a compact table genuinely mirrors the seed structure.',
  ].join('\n');

  const seedPayload: Record<string, unknown> = {
    section,
    formatType,
    skillId: seedPart.skillId,
    skillName,
    targetCount: count,
    optionKeys: expectedKeys,
    seed: {
      ...(input.seedQuestion.stemPrefix ? { stemPrefix: input.seedQuestion.stemPrefix } : {}),
      promptText: seedPart.promptText,
      ...(input.seedQuestion.visual?.visualType === 'structured_table' && input.seedQuestion.visual.tableData
        ? { tableData: input.seedQuestion.visual.tableData }
        : input.seedQuestion.visual && input.seedQuestion.visual.visualType !== 'none'
          ? {
              visualDescription: [input.seedQuestion.visual.altText, input.seedQuestion.visual.caption]
                .filter(Boolean)
                .join(' — '),
            }
          : {}),
      options: seedPart.options.map((o) => ({ key: o.key, text: o.text })),
      correctAnswerKey: seedPart.correctAnswerKey,
      workedExplanation: seedPart.workedExplanation,
    },
  };

  if (input.avoidPrompts && input.avoidPrompts.length > 0) {
    seedPayload.avoidRepeatingStems = input.avoidPrompts
      .map((s) => s.trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 10);
  }

  const prompt = JSON.stringify(seedPayload);
  const primaryModel = getGeminiPracticeGenModel();
  const fallbackModel = getGeminiPracticeGenFallbackModel();
  let usedModel = primaryModel;
  let rawText: string;

  const invokeModel = async (modelId: string): Promise<string> => {
    if (input.generateTextFn) {
      return input.generateTextFn(prompt, modelId);
    }
    return callPracticeGenModelOnce(modelId, systemInstruction, prompt, expectedKeys, ThinkingLevel.MEDIUM);
  };

  try {
    rawText = await invokeModel(primaryModel);
  } catch (err) {
    const normalized = normalizeGeminiError(err, primaryModel);
    const shouldFallback =
      Boolean(fallbackModel) &&
      fallbackModel !== primaryModel &&
      [404, 502, 503, 504].includes(normalized.statusCode);
    if (!shouldFallback || !fallbackModel) {
      throw normalized;
    }
    usedModel = fallbackModel;
    try {
      rawText = await invokeModel(fallbackModel);
    } catch (fallbackErr) {
      throw normalizeGeminiError(fallbackErr, fallbackModel);
    }
  }

  if (!rawText) {
    throw new GeminiServiceError(502, 'Gemini returned an empty response while generating practice questions.');
  }

  const items = normalizeGeneratedPracticeVariants({
    rawJsonText: rawText,
    seedQuestion: input.seedQuestion,
    targetCount: count,
  });

  return {
    ok: true,
    seedQuestionId: input.seedQuestion.questionId,
    section,
    skillId: seedPart.skillId,
    modelId: usedModel,
    generatedAtIso: new Date().toISOString(),
    items,
  };
}
