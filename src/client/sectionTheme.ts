import type { SectionCode } from '../shared/contracts';

/** Spectrum order: Reading orange, Maths yellow, Thinking blue, Writing purple (red and green are outcomes). */
export const SECTION_ORDER: SectionCode[] = ['READ', 'MATH', 'THINK', 'WRIT'];

export interface SectionTone {
  /** Solid mark (meter segment, dot). Always paired with a text label. */
  fill: string;
  /** AA text on white and on the pale tint. */
  text: string;
  /** Pale tint for tiles and chips. */
  bg: string;
}

/** Literal class names so Tailwind picks them up. */
export const SECTION_TONE: Record<SectionCode, SectionTone> = {
  READ: { fill: 'bg-reading', text: 'text-reading-text', bg: 'bg-reading-bg' },
  MATH: { fill: 'bg-maths', text: 'text-maths-text', bg: 'bg-maths-bg' },
  THINK: { fill: 'bg-thinking', text: 'text-thinking-text', bg: 'bg-thinking-bg' },
  WRIT: { fill: 'bg-writing', text: 'text-writing-text', bg: 'bg-writing-bg' },
};

export function isSectionCode(value: unknown): value is SectionCode {
  return value === 'READ' || value === 'MATH' || value === 'THINK' || value === 'WRIT';
}

/** Skill ids start with their section code (e.g. `READ.GAPPED...`). */
export function skillSection(skillId: string): SectionCode | null {
  const head = skillId.split('.')[0];
  return isSectionCode(head) ? head : null;
}
