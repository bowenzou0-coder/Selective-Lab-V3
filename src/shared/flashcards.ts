import type { SectionCode, VisualSpec } from './contracts.ts';
import type { FsrsCardState, FsrsMemoryState, FsrsRating, FsrsRatingPreviews } from './fsrs.ts';

/**
 * Flashcards access is currently gated to Joy Zou and admins.
 * Curated starter decks/cards live under SHARED_FLASHCARD_OWNER_ID so every
 * authorised learner shares the curated pool while keeping FSRS memory states,
 * review logs, flags/suspensions, and personal cards strictly per-user.
 */
export const SHARED_FLASHCARD_OWNER_ID = '__shared__';
export const JOY_FLASHCARD_OWNER_ID = 'google_118256779606068039729';
export const JOY_FLASHCARD_EMAIL = 'joyzou846@gmail.com';

export type FlashcardType = 'basic' | 'cloze';
export type FlashcardFlagColor = 'none' | 'red' | 'orange' | 'green' | 'blue';
export type FlashcardSection = SectionCode | 'GENERAL';
export type FlashcardSpotCheckOutcome = 'passed' | 'failed';

/** Concrete 4-option verification check shown unpredictably on Good/Easy ratings. */
export interface FlashcardSpotCheck {
  prompt: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation?: string;
}

export interface FlashcardDeckConfig {
  newPerDay: number;
  reviewPerDay: number;
  desiredRetention: number;
  leechThreshold: number;
  autoSuspendLeeches: boolean;
  learningStepsMin: number[];
  relearningStepsMin: number[];
}

export const DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT = 15;
export const MAX_FLASHCARDS_DAILY_NEW_LIMIT = 100;

export function clampFlashcardsDailyNewLimit(
  value: unknown,
  fallback = DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT
): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(MAX_FLASHCARDS_DAILY_NEW_LIMIT, Math.round(n)));
}

export const DEFAULT_FLASHCARD_DECK_CONFIG: FlashcardDeckConfig = {
  newPerDay: DEFAULT_FLASHCARDS_DAILY_NEW_LIMIT,
  reviewPerDay: 200,
  desiredRetention: 0.94,
  leechThreshold: 8,
  autoSuspendLeeches: false,
  learningStepsMin: [1, 10],
  relearningStepsMin: [10],
};

export interface FlashcardDeckRecord {
  deckId: string;
  ownerId: string;
  name: string;
  description: string;
  section: FlashcardSection;
  config: FlashcardDeckConfig;
  sortOrder: number;
  archived: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface FlashcardDeckSummary extends FlashcardDeckRecord {
  totalCards: number;
  newCount: number;
  learningCount: number;
  dueCount: number;
  suspendedCount: number;
  leechCount: number;
  masteredCount: number;
  canEdit?: boolean;
}

export interface FlashcardCardRecord {
  cardId: string;
  deckId: string;
  ownerId: string;
  cardType: FlashcardType;
  front: string;
  back: string;
  extra: string;
  visual?: VisualSpec;
  backVisual?: VisualSpec;
  check?: FlashcardSpotCheck;
  tags: string[];
  sourceQuestionId?: string | null;
  suspended: boolean;
  buriedUntilIso: string | null;
  flagColor: FlashcardFlagColor;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface FlashcardStateRecord extends FsrsMemoryState {
  cardId: string;
  ownerId: string;
  updatedAtIso: string;
  /** Per-user overrides for shared-pool cards (never mutate the shared card record). */
  suspended?: boolean;
  buriedUntilIso?: string | null;
  flagColor?: FlashcardFlagColor;
}

export interface FlashcardReviewLogRecord {
  logId: string;
  cardId: string;
  ownerId: string;
  rating: FsrsRating;
  stateBefore: FsrsCardState;
  stateAfter: FsrsCardState;
  prevState: FsrsMemoryState;
  durationMs: number;
  reviewedAtIso: string;
  spotCheck?: FlashcardSpotCheckOutcome;
  requestedRating?: FsrsRating;
}

export interface FlashcardWithState {
  card: FlashcardCardRecord;
  state: FlashcardStateRecord;
  deckName: string;
  deckSection: FlashcardSection;
  isLeech: boolean;
  canEdit?: boolean;
  previews?: FsrsRatingPreviews;
}

export interface FlashcardQueueResponse {
  deck: FlashcardDeckSummary | null;
  counts: {
    new: number;
    learning: number;
    due: number;
    totalRemaining: number;
    bySection?: Partial<Record<FlashcardSection, number>>;
  };
  todayReviewed: number;
  items: FlashcardWithState[];
  canUndo: boolean;
  serverTimeIso: string;
}

export interface FlashcardHeatmapDay {
  date: string; // YYYY-MM-DD in Australia/Sydney or UTC
  count: number;
}

export interface FlashcardForecastDay {
  date: string;
  label: string;
  dueCount: number;
}

export interface FlashcardStatsResponse {
  todayReviewed: number;
  streakDays: number;
  retentionRate30d: number | null;
  totalCards: number;
  masteredCards: number;
  learningCards: number;
  newCards: number;
  suspendedCards: number;
  leechCards: number;
  heatmap: FlashcardHeatmapDay[];
  forecast7d: FlashcardForecastDay[];
  medianDurationSec?: number | null;
  spotCheckTotal30d?: number;
  spotCheckPassed30d?: number;
}

export interface FlashcardImportDeckInput {
  deckId?: string;
  name: string;
  description?: string;
  section?: FlashcardSection;
  config?: Partial<FlashcardDeckConfig>;
}

export interface FlashcardImportCardInput {
  cardId: string;
  deck: string;
  cardType?: FlashcardType;
  front: string;
  back?: string;
  extra?: string;
  visual?: VisualSpec;
  backVisual?: VisualSpec;
  check?: FlashcardSpotCheck;
  tags?: string[];
  sourceQuestionId?: string | null;
  suspended?: boolean;
  flagColor?: FlashcardFlagColor;
}

export interface FlashcardImportManifest {
  decks?: FlashcardImportDeckInput[];
  cards: FlashcardImportCardInput[];
}

export interface FlashcardImportResult {
  dryRun: boolean;
  decksCreated: number;
  decksUpdated: number;
  cardsCreated: number;
  cardsUpdated: number;
  cardsPruned: number;
  warnings: string[];
  errors: string[];
}

// ---------------------------------------------------------------------------
// Cloze helpers: {{c1::answer}} or {{c1::answer::hint}}
// ---------------------------------------------------------------------------

export interface ClozeSegment {
  kind: 'text' | 'cloze';
  text: string;
  ordinal?: number;
  hint?: string;
}

const CLOZE_REGEX = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

export function hasClozeSyntax(text: string): boolean {
  CLOZE_REGEX.lastIndex = 0;
  return CLOZE_REGEX.test(text);
}

export function extractClozeOrdinals(text: string): number[] {
  const ordinals = new Set<number>();
  CLOZE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CLOZE_REGEX.exec(text)) !== null) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > 0) ordinals.add(num);
  }
  return Array.from(ordinals).sort((a, b) => a - b);
}

export function parseClozeSegments(text: string): ClozeSegment[] {
  const segments: ClozeSegment[] = [];
  CLOZE_REGEX.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CLOZE_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    segments.push({
      kind: 'cloze',
      ordinal: Number(match[1]),
      text: match[2],
      hint: match[3],
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIndex) });
  }
  return segments;
}

/** Deterministic slug for deck names like "Maths::Fractions" -> "maths__fractions". */
export function slugifyDeckId(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/::/g, '__')
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'default';
}

export function normalizeDeckConfig(partial?: Partial<FlashcardDeckConfig>): FlashcardDeckConfig {
  const d = DEFAULT_FLASHCARD_DECK_CONFIG;
  return {
    newPerDay: clampInt(partial?.newPerDay, 0, 999, d.newPerDay),
    reviewPerDay: clampInt(partial?.reviewPerDay, 1, 9999, d.reviewPerDay),
    desiredRetention: clampFloat(partial?.desiredRetention, 0.7, 0.99, d.desiredRetention),
    leechThreshold: clampInt(partial?.leechThreshold, 2, 50, d.leechThreshold),
    autoSuspendLeeches: typeof partial?.autoSuspendLeeches === 'boolean' ? partial.autoSuspendLeeches : d.autoSuspendLeeches,
    learningStepsMin: normalizeSteps(partial?.learningStepsMin, d.learningStepsMin),
    relearningStepsMin: normalizeSteps(partial?.relearningStepsMin, d.relearningStepsMin),
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

function normalizeSteps(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) return [...fallback];
  const valid = value.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 1440);
  return valid.length > 0 ? valid.map((n) => Math.round(n)) : [...fallback];
}

const VALID_SECTIONS = new Set<FlashcardSection>(['READ', 'MATH', 'THINK', 'WRIT', 'GENERAL']);
const VALID_FLAGS = new Set<FlashcardFlagColor>(['none', 'red', 'orange', 'green', 'blue']);

export function normalizeFlashcardSection(section?: unknown): FlashcardSection {
  if (typeof section === 'string' && VALID_SECTIONS.has(section as FlashcardSection)) {
    return section as FlashcardSection;
  }
  return 'GENERAL';
}

export function normalizeFlashcardFlag(flag?: unknown): FlashcardFlagColor {
  if (typeof flag === 'string' && VALID_FLAGS.has(flag as FlashcardFlagColor)) {
    return flag as FlashcardFlagColor;
  }
  return 'none';
}

export function normalizeFlashcardSpotCheck(raw: unknown): FlashcardSpotCheck | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
  const options = Array.isArray(obj.options)
    ? obj.options.map((o) => (typeof o === 'string' ? o.trim() : '')).filter(Boolean)
    : [];
  const correctIndex = Number(obj.correctIndex);
  if (!prompt || options.length !== 4 || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
    return undefined;
  }
  const explanation = typeof obj.explanation === 'string' && obj.explanation.trim() ? obj.explanation.trim() : undefined;
  return {
    prompt,
    options: [options[0], options[1], options[2], options[3]],
    correctIndex,
    ...(explanation ? { explanation } : {}),
  };
}

export function validateFlashcardManifest(raw: unknown): {
  valid: boolean;
  manifest: FlashcardImportManifest | null;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object') {
    return { valid: false, manifest: null, errors: ['Manifest must be a JSON object.'], warnings };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.cards)) {
    return { valid: false, manifest: null, errors: ['Manifest must contain a "cards" array.'], warnings };
  }

  const decks: FlashcardImportDeckInput[] = [];
  if (obj.decks !== undefined) {
    if (!Array.isArray(obj.decks)) {
      errors.push('"decks" must be an array when provided.');
    } else {
      for (let i = 0; i < obj.decks.length; i++) {
        const d = obj.decks[i] as Record<string, unknown>;
        const name = typeof d?.name === 'string' ? d.name.trim() : '';
        if (!name) {
          errors.push(`decks[${i}]: "name" is required.`);
          continue;
        }
        decks.push({
          deckId: typeof d.deckId === 'string' && d.deckId.trim() ? d.deckId.trim() : undefined,
          name,
          description: typeof d.description === 'string' ? d.description.trim() : '',
          section: normalizeFlashcardSection(d.section),
          config: d.config && typeof d.config === 'object' ? (d.config as Partial<FlashcardDeckConfig>) : undefined,
        });
      }
    }
  }

  const seenIds = new Set<string>();
  const cards: FlashcardImportCardInput[] = [];
  for (let i = 0; i < obj.cards.length; i++) {
    const c = obj.cards[i] as Record<string, unknown>;
    const cardId = typeof c?.cardId === 'string' ? c.cardId.trim() : '';
    const deck = typeof c?.deck === 'string' ? c.deck.trim() : '';
    const front = typeof c?.front === 'string' ? c.front.trim() : '';
    const back = typeof c?.back === 'string' ? c.back.trim() : '';
    const cardType: FlashcardType = c?.cardType === 'cloze' || (!c?.cardType && hasClozeSyntax(front)) ? 'cloze' : 'basic';

    if (!cardId) errors.push(`cards[${i}]: "cardId" is required.`);
    else if (seenIds.has(cardId)) errors.push(`cards[${i}]: duplicate cardId "${cardId}".`);
    else seenIds.add(cardId);

    if (!deck) errors.push(`cards[${i}]: "deck" name is required.`);
    if (!front) errors.push(`cards[${i}]: "front" is required.`);
    if (cardType === 'basic' && !back) errors.push(`cards[${i}] (${cardId || i}): basic card requires "back".`);
    if (cardType === 'cloze' && !hasClozeSyntax(front)) {
      errors.push(`cards[${i}] (${cardId || i}): cloze card "front" must include {{c1::...}} syntax.`);
    }

    const tags = Array.isArray(c?.tags)
      ? Array.from(new Set(c.tags.map((t) => String(t).trim()).filter(Boolean)))
      : [];

    let check: FlashcardSpotCheck | undefined;
    if (c?.check !== undefined) {
      check = normalizeFlashcardSpotCheck(c.check);
      if (!check) {
        errors.push(`cards[${i}] (${cardId || i}): "check" must have prompt, 4 non-empty options, and correctIndex 0..3.`);
      }
    }

    const parseVisualField = (rawVisual: unknown, fieldName: 'visual' | 'backVisual'): VisualSpec | undefined => {
      if (rawVisual === undefined) return undefined;
      const v = rawVisual as Record<string, unknown>;
      const vt = typeof v?.visualType === 'string' ? v.visualType : '';
      const validVt = vt === 'inline_svg' || vt === 'image_asset' || vt === 'structured_table' || vt === 'none';
      if (!v || typeof v !== 'object' || !validVt) {
        errors.push(`cards[${i}] (${cardId || i}): "${fieldName}" must specify visualType ("inline_svg" | "image_asset" | "structured_table" | "none").`);
        return undefined;
      }
      if (vt === 'inline_svg' && (typeof v.svgMarkup !== 'string' || !v.svgMarkup.trim())) {
        errors.push(`cards[${i}] (${cardId || i}): inline_svg ${fieldName} requires non-empty "svgMarkup".`);
        return undefined;
      }
      return v as unknown as VisualSpec;
    };

    const visual = parseVisualField(c?.visual, 'visual');
    const backVisual = parseVisualField(c?.backVisual, 'backVisual');

    cards.push({
      cardId,
      deck,
      cardType,
      front,
      back,
      extra: typeof c?.extra === 'string' ? c.extra.trim() : '',
      visual,
      backVisual,
      check,
      tags,
      sourceQuestionId: typeof c?.sourceQuestionId === 'string' && c.sourceQuestionId.trim() ? c.sourceQuestionId.trim() : null,
      suspended: typeof c?.suspended === 'boolean' ? c.suspended : undefined,
      flagColor: c?.flagColor !== undefined ? normalizeFlashcardFlag(c.flagColor) : undefined,
    });
  }

  return {
    valid: errors.length === 0,
    manifest: errors.length === 0 ? { decks, cards } : null,
    errors,
    warnings,
  };
}
