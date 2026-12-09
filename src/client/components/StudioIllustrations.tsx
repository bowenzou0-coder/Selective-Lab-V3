import { BookOpen, Box, CalendarCheck, PenLine, Timer, Triangle, type LucideIcon } from 'lucide-react';
import type { SectionCode } from '../../shared/contracts';

/**
 * Isometric ink-drawn open book + floating star illustration for Today's Practice (Apricot card).
 */
export function IsometricBookStarIllustration({ className = 'w-28 h-24' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 132 108"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Subtle grounded shadow */}
      <ellipse cx="66" cy="92" rx="46" ry="7" fill="#1F1E1D" fillOpacity="0.09" />

      {/* Book cover base */}
      <path
        d="M16 58L64 81L114 58L114 66L64 89L16 66V58Z"
        fill="#D9D6CF"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />

      {/* Left open pages */}
      <path
        d="M18 52C31 44 49 45 64 56V80C49 69 31 68 18 75V52Z"
        fill="#FAF9F7"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      {/* Right open pages */}
      <path
        d="M112 52C99 44 81 45 64 56V80C81 69 99 68 112 75V52Z"
        fill="#FFFFFF"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />

      {/* Page ruled ink lines (left) */}
      <path d="M27 56C37 52 47 53 56 59" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />
      <path d="M27 63C37 59 47 60 56 66" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />

      {/* Page ruled ink lines (right) */}
      <path d="M103 56C93 52 83 53 74 59" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />
      <path d="M103 63C93 59 83 60 74 66" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />

      {/* Bookmark ribbon */}
      <path
        d="M64 56V87L69 83L74 87V54"
        fill="#1F1E1D"
        stroke="#1F1E1D"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />

      {/* Primary editorial four-point star */}
      <path
        d="M84 14C85.2 21.8 88.2 24.8 96 26C88.2 27.2 85.2 30.2 84 38C82.8 30.2 79.8 27.2 72 26C79.8 24.8 82.8 21.8 84 14Z"
        fill="#FAF9F7"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />

      {/* Secondary small star & sparkle */}
      <path
        d="M44 22C44.7 26.2 46.3 27.8 50.5 28.5C46.3 29.2 44.7 30.8 44 35C43.3 30.8 41.7 29.2 37.5 28.5C41.7 27.8 43.3 26.2 44 22Z"
        fill="#1F1E1D"
      />
      <circle cx="62" cy="36" r="2.2" fill="#1F1E1D" />
    </svg>
  );
}

/**
 * Isometric ink-drawn fountain pen + manuscript sheets for Writing Sprint (Warm Stone card).
 */
export function IsometricPenManuscriptIllustration({ className = 'w-24 h-20' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Grounded shadow */}
      <ellipse cx="60" cy="83" rx="40" ry="6" fill="#1F1E1D" fillOpacity="0.08" />

      {/* Bottom stacked sheet */}
      <path
        d="M22 61L66 43L98 59L54 78L22 61Z"
        fill="#E8E6E1"
        stroke="#1F1E1D"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />

      {/* Top manuscript sheet */}
      <path
        d="M22 53L66 34L98 51L54 70L22 53Z"
        fill="#FFFFFF"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />

      {/* Manuscript lines */}
      <path d="M36 52L64 40" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />
      <path d="M43 56L72 44" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />
      <path d="M50 61L74 51" stroke="#1F1E1D" strokeWidth="1.35" strokeLinecap="round" strokeOpacity="0.45" />

      {/* Diagonal fountain pen barrel */}
      <path
        d="M84 14L93 22L63 54L54 46L84 14Z"
        fill="#1F1E1D"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      {/* Gold/Pine ring */}
      <path d="M58 42L67 50" stroke="#1F1E1D" strokeWidth="2.5" strokeLinecap="round" />
      {/* Fountain pen nib */}
      <path
        d="M54 46L63 54L47 61L54 46Z"
        fill="#FAF9F7"
        stroke="#1F1E1D"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M54 54L47 61" stroke="#1F1E1D" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="55.5" cy="52.5" r="1.4" fill="#1F1E1D" />
    </svg>
  );
}

/**
 * Isometric ink-drawn geometry compass + timer for Official Mock (Soft Eucalyptus card).
 */
export function IsometricCompassTimerIllustration({ className = 'w-24 h-20' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Grounded shadow */}
      <ellipse cx="60" cy="83" rx="38" ry="6" fill="#1F1E1D" fillOpacity="0.08" />

      {/* Exam stopwatch body */}
      <circle
        cx="74"
        cy="54"
        r="21"
        fill="#FFFFFF"
        stroke="#1F1E1D"
        strokeWidth="1.75"
      />
      <circle cx="74" cy="54" r="16" stroke="#1F1E1D" strokeWidth="1.2" strokeOpacity="0.22" />
      {/* Stopwatch crown */}
      <path d="M70 33V28H78V33" fill="#F3F2EE" stroke="#1F1E1D" strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M67 28H81" stroke="#1F1E1D" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M89 39L93 35" stroke="#1F1E1D" strokeWidth="1.75" strokeLinecap="round" />
      {/* Stopwatch hands */}
      <path d="M74 54V43" stroke="#1F1E1D" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M74 54L82 58" stroke="#1F1E1D" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="74" cy="54" r="2.2" fill="#1F1E1D" />

      {/* Drafting compass */}
      <circle cx="38" cy="25" r="4.5" fill="#ECEAE5" stroke="#1F1E1D" strokeWidth="1.75" />
      <path d="M38 17V20.5" stroke="#1F1E1D" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M35.5 29L23 73" stroke="#1F1E1D" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M40.5 29L52 72" stroke="#1F1E1D" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M26 57C33 61 42 61 49 57" stroke="#1F1E1D" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="3 2.5" />
    </svg>
  );
}

const SECTION_TILE: Record<SectionCode | 'DAILY' | 'MOCK', { icon: LucideIcon; tone: string }> = {
  READ: { icon: BookOpen, tone: 'bg-reading-bg text-reading-text' },
  MATH: { icon: Triangle, tone: 'bg-maths-bg text-maths-text' },
  THINK: { icon: Box, tone: 'bg-thinking-bg text-thinking-text' },
  WRIT: { icon: PenLine, tone: 'bg-writing-bg text-writing-text' },
  DAILY: { icon: CalendarCheck, tone: 'bg-shell text-ink' },
  MOCK: { icon: Timer, tone: 'bg-shell text-ink' },
};

/**
 * Section tile for drill and session rows: dark section ink on its pale spectrum tint.
 * Daily sets and mocks mix sections, so they stay neutral.
 */
export function SectionThumbnail({
  kind,
  className = 'w-[38px] h-[38px]',
}: {
  kind: SectionCode | 'DAILY' | 'MOCK';
  className?: string;
}) {
  const { icon: Icon, tone } = SECTION_TILE[kind];
  return (
    <div className={`${className} ${tone} rounded-[12px] grid place-items-center shrink-0`} aria-hidden="true">
      <Icon className="w-[19px] h-[19px]" strokeWidth={1.9} />
    </div>
  );
}
