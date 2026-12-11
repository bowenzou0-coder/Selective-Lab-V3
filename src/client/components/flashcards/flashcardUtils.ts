import {
  extractClozeOrdinals,
  type FlashcardDeckSummary,
  type FlashcardSection,
  type FlashcardSpotCheck,
  type FlashcardWithState,
} from '../../../shared/flashcards';
import type { FsrsRating } from '../../../shared/fsrs';
import type { MarkingResult, SectionCode, StudentQuestionView, VisualSpec } from '../../../shared/contracts';

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** `/flashcards/study` and `/flashcards/study/:deckId`: the full-viewport review room. */
export function parseFlashcardsStudyPath(path: string): { deckId?: string } | null {
  const match = /^\/flashcards\/study(?:\/([^/]+))?\/?$/.exec(path);
  if (!match) return null;
  try {
    return { deckId: match[1] ? decodeURIComponent(match[1]) : undefined };
  } catch {
    return { deckId: match[1] };
  }
}

// ---------------------------------------------------------------------------
// Study queue
// ---------------------------------------------------------------------------

export type QueueBucket = 'new' | 'learning' | 'due';

/** Which header count a queued card belongs to (Anki's New / Learning / Due). */
export function queueBucket(item: FlashcardWithState): QueueBucket {
  const s = item.state.state;
  if (s === 'new') return 'new';
  if (s === 'learning' || s === 'relearning') return 'learning';
  return 'due';
}

/** Anki's learn-ahead limit: a card coming back within 20 minutes stays in this session. */
export const LEARN_AHEAD_MS = 20 * 60_000;

export function shouldRequeue(item: FlashcardWithState, rating: FsrsRating): boolean {
  const preview = item.previews?.[rating];
  return Boolean(preview) && (preview as { intervalMs: number }).intervalMs <= LEARN_AHEAD_MS;
}

export interface QueueCounts {
  new: number;
  learning: number;
  due: number;
}

/** Counts after rating `item`: it leaves its bucket and, if it comes back soon, joins Learning. */
export function countsAfterRating(counts: QueueCounts, item: FlashcardWithState, requeued: boolean): QueueCounts {
  const bucket = queueBucket(item);
  const next = { ...counts, [bucket]: Math.max(0, counts[bucket] - 1) };
  if (requeued) next.learning += 1;
  return next;
}

/** Reverses `countsAfterRating` when a save fails and the card returns to the front. */
export function countsRestored(counts: QueueCounts, item: FlashcardWithState, requeued: boolean): QueueCounts {
  const bucket = queueBucket(item);
  const next = { ...counts, [bucket]: counts[bucket] + 1 };
  if (requeued) next.learning = Math.max(0, next.learning - 1);
  return next;
}

/** Counts after a card is removed from the session (bury, suspend, delete). */
export function countsWithout(counts: QueueCounts, item: FlashcardWithState): QueueCounts {
  const bucket = queueBucket(item);
  return { ...counts, [bucket]: Math.max(0, counts[bucket] - 1) };
}

/** "10m" / "3d" / "1.5mo" from the scheduler, in the active language. */
export function localizeInterval(label: string, isZh: boolean): string {
  if (!isZh) return label;
  const match = /^([\d.]+)(mo|m|h|d|y)$/.exec(label);
  if (!match) return label;
  const unit = { m: '分钟', h: '小时', d: '天', mo: '个月', y: '年' }[match[2] as 'm' | 'h' | 'd' | 'mo' | 'y'];
  return `${match[1]}${unit}`;
}

// ---------------------------------------------------------------------------
// Deck tree (Parent::Child)
// ---------------------------------------------------------------------------

export interface DeckTreeRow {
  /** Full deck name, unique per row. */
  name: string;
  /** Last `::` segment, shown in the row. */
  label: string;
  depth: number;
  /** Null for a parent that only exists as a name prefix (no deck record yet). */
  deck: FlashcardDeckSummary | null;
  section: FlashcardSection;
  newCount: number;
  learningCount: number;
  dueCount: number;
  totalCards: number;
  hasChildren: boolean;
}

/** Last `::` segment of a deck name ("Selective::Mathematics" -> "Mathematics"). */
export function deckLabel(name: string): string {
  const cut = name.lastIndexOf('::');
  return cut < 0 ? name : name.slice(cut + 2) || name;
}

interface TreeNode {
  name: string;
  deck: FlashcardDeckSummary | null;
  children: TreeNode[];
}

/**
 * Flattens decks into an indented, depth-first list. Real decks keep the server's counts (which
 * already include subdecks); parents with no record sum their direct children.
 */
export function buildDeckTree(decks: readonly FlashcardDeckSummary[]): DeckTreeRow[] {
  const nodes = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];
  const ensure = (name: string): TreeNode => {
    const existing = nodes.get(name);
    if (existing) return existing;
    const node: TreeNode = { name, deck: null, children: [] };
    nodes.set(name, node);
    const cut = name.lastIndexOf('::');
    if (cut > 0) ensure(name.slice(0, cut)).children.push(node);
    else roots.push(node);
    return node;
  };
  for (const deck of decks) ensure(deck.name.trim()).deck = deck;

  const sortNodes = (list: TreeNode[]) =>
    list.sort(
      (a, b) =>
        (a.deck?.sortOrder ?? 0) - (b.deck?.sortOrder ?? 0) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );

  const rows: DeckTreeRow[] = [];
  const visit = (node: TreeNode, depth: number): DeckTreeRow => {
    const row: DeckTreeRow = {
      name: node.name,
      label: deckLabel(node.name),
      depth,
      deck: node.deck,
      section: node.deck?.section ?? 'GENERAL',
      newCount: node.deck?.newCount ?? 0,
      learningCount: node.deck?.learningCount ?? 0,
      dueCount: node.deck?.dueCount ?? 0,
      totalCards: node.deck?.totalCards ?? 0,
      hasChildren: node.children.length > 0,
    };
    rows.push(row);
    const childRows = sortNodes(node.children).map((child) => visit(child, depth + 1));
    if (!node.deck) {
      for (const child of childRows) {
        row.newCount += child.newCount;
        row.learningCount += child.learningCount;
        row.dueCount += child.dueCount;
        row.totalCards += child.totalCards;
      }
      const sections = new Set(childRows.map((c) => c.section));
      row.section = sections.size === 1 ? childRows[0].section : 'GENERAL';
    }
    return row;
  };
  for (const root of sortNodes(roots)) visit(root, 0);
  return rows;
}

/** Totals across top-level rows only, so nested decks are never counted twice. */
export function deckTreeTotals(rows: readonly DeckTreeRow[]): QueueCounts {
  return rows
    .filter((r) => r.depth === 0)
    .reduce(
      (acc, r) => ({ new: acc.new + r.newCount, learning: acc.learning + r.learningCount, due: acc.due + r.dueCount }),
      { new: 0, learning: 0, due: 0 }
    );
}

// ---------------------------------------------------------------------------
// Card status & text
// ---------------------------------------------------------------------------

export type CardStatus = 'suspended' | 'leech' | 'new' | 'learning' | 'due' | 'review';

export function cardStatus(item: FlashcardWithState, nowMs: number): CardStatus {
  if (item.card.suspended) return 'suspended';
  if (item.isLeech) return 'leech';
  const s = item.state.state;
  if (s === 'new') return 'new';
  if (s === 'learning' || s === 'relearning') return 'learning';
  const due = Date.parse(item.state.dueAtIso);
  return !Number.isFinite(due) || due <= nowMs ? 'due' : 'review';
}

export const CARD_STATUS_TEXT: Record<CardStatus, string> = {
  suspended: 'text-ink-muted',
  leech: 'text-repair-text',
  new: 'text-thinking-text',
  learning: 'text-reading-text',
  due: 'text-mastered-text',
  review: 'text-ink-soft',
};

const CLOZE_MARKUP = /\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g;

/** Plain text for list snippets: cloze answers inline, bold/italic markers dropped. */
export function plainCardText(text: string): string {
  return text
    .replace(CLOZE_MARKUP, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\s][^*]*)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nextClozeOrdinal(text: string): number {
  const ordinals = extractClozeOrdinals(text);
  return ordinals.length ? ordinals[ordinals.length - 1] + 1 : 1;
}

/** Wraps the selected range in `{{cN::…}}`; with no selection, inserts an empty cloze. */
export function wrapCloze(text: string, start: number, end: number): { text: string; selectionStart: number; selectionEnd: number } {
  const n = nextClozeOrdinal(text);
  const from = Math.max(0, Math.min(start, end));
  const to = Math.min(text.length, Math.max(start, end));
  const open = `{{c${n}::`;
  const inner = text.slice(from, to);
  const next = `${text.slice(0, from)}${open}${inner}}}${text.slice(to)}`;
  return { text: next, selectionStart: from + open.length, selectionEnd: from + open.length + inner.length };
}

export function parseTags(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[,，\n]/)
        .map((t) => t.trim())
        .filter(Boolean)
    )
  );
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export interface HeatmapCell {
  date: string;
  count: number;
}

function dayKeyToUtcMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function utcMsToDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Week columns (Monday first) for the last `weeks` weeks ending on `todayKey`.
 * Days after today are `null` so the grid keeps its shape.
 */
export function heatmapWeeks(days: readonly HeatmapCell[], todayKey: string, weeks = 12): (HeatmapCell | null)[][] {
  const counts = new Map(days.map((d) => [d.date, d.count]));
  const todayMs = dayKeyToUtcMs(todayKey);
  const weekday = (new Date(todayMs).getUTCDay() + 6) % 7; // Monday = 0
  const startMs = todayMs - (weekday + (weeks - 1) * 7) * 86_400_000;
  const columns: (HeatmapCell | null)[][] = [];
  for (let w = 0; w < weeks; w++) {
    const column: (HeatmapCell | null)[] = [];
    for (let d = 0; d < 7; d++) {
      const ms = startMs + (w * 7 + d) * 86_400_000;
      if (ms > todayMs) column.push(null);
      else {
        const date = utcMsToDayKey(ms);
        column.push({ date, count: counts.get(date) ?? 0 });
      }
    }
    columns.push(column);
  }
  return columns;
}

/** 0 = no reviews, 1–4 = rising green intensity. */
export function heatmapLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count < 10) return 1;
  if (count < 25) return 2;
  if (count < 50) return 3;
  return 4;
}

export const HEATMAP_LEVEL_CLASS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-track',
  1: 'bg-mastered-bg shadow-[inset_0_0_0_1px_rgba(63,163,98,0.22)]',
  2: 'bg-mastered/45',
  3: 'bg-mastered',
  4: 'bg-mastered-text',
};

export function formatDayKey(key: string, locale: string, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(new Date(dayKeyToUtcMs(key)));
  } catch {
    return key;
  }
}

// ---------------------------------------------------------------------------
// Save to flashcards (from a reviewed Selective question)
// ---------------------------------------------------------------------------

const SELECTIVE_DECK_LABEL: Record<SectionCode, string> = {
  READ: 'Reading',
  MATH: 'Mathematics',
  THINK: 'Thinking',
  WRIT: 'Writing',
};

export function selectiveDeckName(section: SectionCode): string {
  return `Selective::${SELECTIVE_DECK_LABEL[section] ?? 'Mistakes'}`;
}

export interface FlashcardDraft {
  cardId?: string;
  deckId?: string;
  deckName?: string;
  deckSection?: FlashcardSection;
  cardType: 'basic' | 'cloze';
  front: string;
  back: string;
  extra: string;
  tags: string[];
  visual?: VisualSpec;
  sourceQuestionId?: string | null;
}

/** Front = the prompt, back = the correct option plus the worked explanation (first missed part first). */
export function buildSelectiveFlashcardDraft(
  question: StudentQuestionView,
  results: readonly MarkingResult[]
): FlashcardDraft {
  const missed = results.find((r) => !r.isCorrect);
  const result = missed ?? results[0];
  const part = (result && question.parts.find((p) => p.partId === result.partId)) || question.parts[0];
  const stem = [question.stemPrefix, part?.promptText].map((s) => s?.trim()).filter(Boolean).join('\n\n');
  const option = result && part?.options.find((o) => o.key === result.correctAnswerKey);
  const answerLine = option ? `**${option.key}. ${option.text.trim()}**` : result?.correctAnswerKey ? `**${result.correctAnswerKey}**` : '';
  const back = [answerLine, result?.workedExplanation?.trim()].filter(Boolean).join('\n\n');
  const tags = [question.section.toLowerCase(), part?.skillId].filter((t): t is string => Boolean(t));
  return {
    deckName: selectiveDeckName(question.section),
    deckSection: question.section,
    cardType: 'basic',
    front: stem,
    back,
    extra: '',
    tags: Array.from(new Set(tags)),
    visual: question.visual,
    sourceQuestionId: question.questionId,
  };
}

// ---------------------------------------------------------------------------
// Quick-check verification (anti-gaming gate on Good / Easy)
// ---------------------------------------------------------------------------

export const THINK_PAUSE_MS = 1200;
export const RATE_GUARD_MS = 500;

export interface ShuffledSpotCheckOption {
  key: 'A' | 'B' | 'C' | 'D';
  text: string;
  isCorrect: boolean;
}

export interface ShuffledSpotCheck {
  prompt: string;
  options: ShuffledSpotCheckOption[];
  explanation?: string;
}

/**
 * Decides whether a Good/Easy tap should pause for a quick verification check.
 * - Never triggers on Again/Hard (honesty keeps zero extra friction).
 * - Always triggers on Easy, or when a card graduates to a >= 7 day interval.
 * - Unpredictably triggers on ~30% of Good taps, and forces one after 3 unchecked Good taps.
 */
export function shouldTriggerSpotCheck(input: {
  item: FlashcardWithState;
  rating: FsrsRating;
  uncheckedGoodCount: number;
  randomValue?: number;
}): boolean {
  const { item, rating, uncheckedGoodCount } = input;
  if (!item.card.check) return false;
  if (rating === 1 || rating === 2) return false;
  if (rating === 4) return true;
  const intervalMs = item.previews?.[rating]?.intervalMs ?? 0;
  if (intervalMs >= 7 * 86_400_000) return true;
  if (uncheckedGoodCount >= 3) return true;
  const roll = input.randomValue ?? Math.random();
  return roll < 0.3;
}

const CHECK_KEYS = ['A', 'B', 'C', 'D'] as const;

export function buildShuffledSpotCheck(check: FlashcardSpotCheck, rng: () => number = Math.random): ShuffledSpotCheck {
  const indices = [0, 1, 2, 3];
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return {
    prompt: check.prompt,
    options: indices.map((origIdx, pos) => ({
      key: CHECK_KEYS[pos],
      text: check.options[origIdx],
      isCorrect: origIdx === check.correctIndex,
    })),
    explanation: check.explanation,
  };
}

export function estimateSessionMinutes(cardCount: number): number {
  if (cardCount <= 0) return 0;
  return Math.max(1, Math.round((cardCount * 18) / 60));
}
