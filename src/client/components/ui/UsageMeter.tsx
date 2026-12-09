export interface UsageSegment {
  key: string;
  /** Raw amount; segments grow in proportion to it. */
  value: number;
  /** Background utility for the bar and legend swatch, e.g. `bg-reading`. */
  swatch: string;
  label: string;
  /** Formatted value for the legend, e.g. `6m` or `142`. */
  display: string;
}

interface UsageMeterProps {
  segments: UsageSegment[];
  /** Scale of the full bar. Defaults to the sum of segments plus `remainder`. */
  total?: number;
  /** Neutral track left at the end (e.g. minutes still to go). */
  remainder?: { label: string; display: string; value: number };
  height?: number;
  className?: string;
  ariaLabel: string;
}

/**
 * Storage-meter style composition bar with a wrapping legend. Hues follow the spectrum
 * tokens, so a segment's colour always means the same thing across the app.
 */
export function UsageMeter({ segments, total, remainder, height = 14, className = '', ariaLabel }: UsageMeterProps) {
  const shown = segments.filter((s) => s.value > 0);
  const remainderValue = Math.max(0, remainder?.value ?? 0);
  const scale = Math.max(total ?? 0, shown.reduce((acc, s) => acc + s.value, 0) + remainderValue, 1);
  const filled = shown.reduce((acc, s) => acc + s.value, 0);
  const trackValue = Math.max(0, scale - filled);
  return (
    <div className={className} role="group" aria-label={ariaLabel}>
      <div className="flex w-full gap-[2px] overflow-hidden rounded-full" style={{ height }} aria-hidden="true">
        {shown.map((s) => (
          <span key={s.key} className={`${s.swatch} block h-full min-w-[3px]`} style={{ flexGrow: s.value, flexBasis: 0 }} />
        ))}
        {trackValue > 0 && <span className="block h-full bg-track" style={{ flexGrow: trackValue, flexBasis: 0 }} />}
      </div>
      <ul className="mt-2.5 flex flex-wrap items-center gap-x-[18px] gap-y-1.5 text-[13px] text-ink-soft">
        {shown.map((s) => (
          <li key={s.key} className="inline-flex items-center gap-[7px] whitespace-nowrap">
            <span className={`${s.swatch} h-2.5 w-2.5 shrink-0 rounded-[3px]`} aria-hidden="true" />
            <span>{s.label}</span>
            <b className="font-semibold text-ink tabular-nums">{s.display}</b>
          </li>
        ))}
        {remainder && remainderValue > 0 && (
          <li className="ml-auto inline-flex items-center gap-[7px] whitespace-nowrap">
            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] bg-track shadow-[inset_0_0_0_1px_var(--border-strong)]" aria-hidden="true" />
            <span>{remainder.label}</span>
            <b className="font-semibold text-ink tabular-nums">{remainder.display}</b>
          </li>
        )}
      </ul>
    </div>
  );
}
