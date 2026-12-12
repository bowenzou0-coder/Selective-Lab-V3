import { memo, useMemo, useState, type KeyboardEvent } from 'react';
import type { FlashcardStatsResponse } from '../../../shared/flashcards';
import { useI18n } from '../../i18n';
import { formatDayKey, HEATMAP_LEVEL_CLASS, heatmapLevel, heatmapWeeks, type HeatmapCell } from './flashcardUtils';

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <p className="font-serif-display text-[30px] leading-[36px] tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 text-sm leading-5 text-ink-muted">{label}</p>
    </div>
  );
}

/** 12-week review heatmap with one roving focus stop; the caption line doubles as the tooltip. */
function ReviewHeatmap({ stats }: { stats: FlashcardStatsResponse }) {
  const { t, locale } = useI18n();
  const todayKey = stats.heatmap[stats.heatmap.length - 1]?.date ?? new Date().toISOString().slice(0, 10);
  const weeks = useMemo(() => heatmapWeeks(stats.heatmap, todayKey), [stats.heatmap, todayKey]);
  const cells = useMemo(() => weeks.flat().filter((c): c is HeatmapCell => c !== null), [weeks]);
  const [active, setActive] = useState<HeatmapCell | null>(null);
  const [focusIndex, setFocusIndex] = useState(-1);

  const describe = (cell: HeatmapCell) =>
    t(cell.count === 1 ? 'flash.heatmapDayOne' : 'flash.heatmapDayMany', {
      date: formatDayKey(cell.date, locale, { weekday: 'short', day: 'numeric', month: 'short' }),
      count: cell.count,
    });

  const total = cells.reduce((sum, c) => sum + c.count, 0);

  const moveFocus = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowRight: 7, ArrowLeft: -7, ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    const base = focusIndex < 0 ? cells.length - 1 : focusIndex;
    const next = Math.max(0, Math.min(cells.length - 1, base + delta));
    setFocusIndex(next);
    setActive(cells[next]);
  };

  return (
    <div className="min-w-0 space-y-3">
      <div
        role="img"
        tabIndex={0}
        aria-label={`${t('flash.heatmapAria', { count: total })}${active ? `. ${describe(active)}` : ''}`}
        onKeyDown={moveFocus}
        onFocus={() => {
          if (focusIndex < 0 && cells.length) {
            setFocusIndex(cells.length - 1);
            setActive(cells[cells.length - 1]);
          }
        }}
        onBlur={() => {
          setActive(null);
          setFocusIndex(-1);
        }}
        onPointerLeave={() => setActive(null)}
        className="grid w-max grid-flow-col grid-cols-[repeat(12,18px)] grid-rows-[repeat(7,18px)] gap-1 rounded-[6px] outline-offset-4"
      >
        {weeks.flatMap((column, w) =>
          column.map((cell, d) => {
            if (!cell) return <span key={`${w}-${d}`} aria-hidden="true" />;
            const isActive = active?.date === cell.date;
            return (
              <span
                key={cell.date}
                aria-hidden="true"
                onPointerEnter={() => setActive(cell)}
                className={`rounded-[4px] ${HEATMAP_LEVEL_CLASS[heatmapLevel(cell.count)]} ${
                  isActive ? 'shadow-[0_0_0_1.5px_var(--text-primary)]' : ''
                } ${cell.date === todayKey && !isActive ? 'shadow-[0_0_0_1px_var(--border-strong)]' : ''}`}
              />
            );
          })
        )}
      </div>
      <p aria-hidden="true" className="min-h-[18px] text-sm leading-5 tabular-nums text-ink-soft">
        {active ? describe(active) : t('flash.heatmapCaption', { count: total })}
      </p>
    </div>
  );
}

/** Seven hairline bars: today in ink, the rest in the practised grey. */
function DueForecast({ stats }: { stats: FlashcardStatsResponse }) {
  const { t, locale } = useI18n();
  const days = stats.forecast7d;
  const max = Math.max(1, ...days.map((d) => d.dueCount));
  const total = days.reduce((sum, d) => sum + d.dueCount, 0);
  return (
    <figure className="min-w-0" aria-label={t('flash.forecastAria', { count: total })}>
      <ol className="grid h-[140px] grid-cols-7 items-end gap-1 sm:gap-2">
        {days.map((day, i) => {
          const pct = day.dueCount > 0 ? Math.max(4, Math.round((day.dueCount / max) * 100)) : 0;
          const label =
            i === 0 ? t('flash.forecastToday') : formatDayKey(day.date, locale, { weekday: 'short' });
          return (
            <li key={day.date} className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5">
              <div className="relative flex w-full max-w-[28px] flex-1 items-end">
                <div className="relative w-full" style={{ height: `${pct * 0.75}%` }}>
                  <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-1 text-sm font-medium tabular-nums text-ink">
                    {day.dueCount}
                  </span>
                  <span aria-hidden="true" className={`block w-full rounded-t-[4px] ${day.dueCount === 0 ? 'h-px bg-line-strong' : i === 0 ? 'bg-ink' : 'bg-seen'}`} style={{ height: day.dueCount ? '100%' : undefined }} />
                </div>
              </div>
              <span className={`truncate text-[12.5px] leading-4 ${i === 0 ? 'font-medium text-ink' : 'text-ink-muted'}`}>
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

export const FlashcardStatsPanel = memo(function FlashcardStatsPanel({ stats }: { stats: FlashcardStatsResponse }) {
  const { t } = useI18n();
  // Server sends a whole-number percent (or null before any graded reviews).
  const retention = stats.retentionRate30d === null ? '–' : `${Math.round(stats.retentionRate30d)}%`;
  const checkTotal = stats.spotCheckTotal30d ?? 0;
  const checkPassed = stats.spotCheckPassed30d ?? 0;
  const checkPct = checkTotal > 0 ? Math.round((checkPassed / checkTotal) * 100) : null;
  const medianSec = stats.medianDurationSec ?? null;
  return (
    <section
      aria-labelledby="flash-stats-title"
      className="grid gap-x-10 gap-y-8 rounded-[20px] border border-line bg-white p-5 sm:p-6 lg:grid-cols-2"
    >
      <div className="min-w-0 space-y-5">
        <h2 id="flash-stats-title" className="font-sans-display text-[20px] font-semibold leading-[26px] text-ink">
          {t('flash.statsTitle')}
        </h2>
        <div className="grid grid-cols-3 gap-4">
          <Figure value={String(stats.todayReviewed)} label={t('flash.statToday')} />
          <Figure
            value={String(stats.streakDays)}
            label={stats.streakDays === 1 ? t('flash.statStreakOne') : t('flash.statStreakMany')}
          />
          <Figure value={retention} label={t('flash.statRetention')} />
        </div>
        <ReviewHeatmap stats={stats} />
      </div>
      <div className="min-w-0 space-y-5 lg:border-l lg:border-line lg:pl-10">
        <h2 className="font-sans-display text-[20px] font-semibold leading-[26px] text-ink">{t('flash.forecastTitle')}</h2>
        <DueForecast stats={stats} />
        <p className="text-sm leading-5 text-ink-muted">
          {t('flash.collectionSummary', {
            total: stats.totalCards,
            mastered: stats.masteredCards,
            suspended: stats.suspendedCards,
          })}
        </p>
        {(checkPct !== null || medianSec !== null) && (
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm leading-5 tabular-nums text-ink-soft">
            {checkPct !== null && (
              <span>{t('flash.integrityChecks', { pct: checkPct, passed: checkPassed, total: checkTotal })}</span>
            )}
            {medianSec !== null && <span>{t('flash.integrityPace', { sec: medianSec })}</span>}
          </div>
        )}
      </div>
    </section>
  );
});
