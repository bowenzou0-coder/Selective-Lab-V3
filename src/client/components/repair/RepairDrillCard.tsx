import { useState } from 'react';
import { SECTION_TONE } from '../../sectionTheme';
import { CheckCircle2, RotateCcw } from 'lucide-react';
import type { BankMasterySummary, SectionCode } from '../../../shared/contracts';
import { useI18n } from '../../i18n';
import { REPAIR_DRILL_CAP } from './repairDrill';
import { useRepairDrillLaunch } from './useRepairDrillLaunch';

const OBJECTIVE_SECTIONS: SectionCode[] = ['READ', 'MATH', 'THINK'];

interface RepairDrillCardProps {
  summary: BankMasterySummary;
  onLaunched: (sessionId: string) => void;
}

/** Progress entry point for "Practise my mistakes": the repair count, a section split and one button. */
export function RepairDrillCard({ summary, onLaunched }: RepairDrillCardProps) {
  const { t, sectionShortLabel } = useI18n();
  const { launch, launching, error } = useRepairDrillLaunch(onLaunched);
  const [coachMode, setCoachMode] = useState(true);
  const count = summary.needsRepairCount;
  const hasRepairs = count > 0;
  const lead = !hasRepairs
    ? t('repair.leadNone')
    : count === 1
      ? t('repair.leadOne')
      : t('repair.leadMany', { count });

  if (!hasRepairs) {
    return (
      <section className="flex items-start gap-3 rounded-[16px] border border-line bg-white px-5 py-4">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-mastered-text" aria-hidden />
        <div>
          <h2 className="font-sans-display font-semibold">{t('repair.title')}</h2>
          <p className="mt-1 text-[15px] text-ink-soft">{lead}</p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="repair-drill-title"
      className="p-5 sm:p-7 rounded-[20px] border border-line bg-white flex flex-col md:flex-row md:items-center gap-5 sm:gap-6"
    >
      <div
        aria-hidden
        className="shrink-0 size-[68px] rounded-[16px] flex items-center justify-center font-serif-display text-[36px] leading-none tabular-nums bg-repair-bg text-repair-text"
      >
        {count}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <h2 id="repair-drill-title" className="font-sans-display font-semibold text-[18px] tracking-[-0.01em] text-ink">
          {t('repair.title')}
        </h2>
        <p className="text-[15px] leading-6 text-ink-soft max-w-[62ch]">{lead}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[13px] tabular-nums">
          {OBJECTIVE_SECTIONS.filter((sec) => summary.bySection[sec].needsRepair > 0).map((sec) => (
            <span key={sec} className="inline-flex items-center gap-1.5 text-ink-soft font-medium">
              <span aria-hidden className={`h-2 w-2 rounded-full ${SECTION_TONE[sec].fill}`} />
              {t('repair.sectionChip', { section: sectionShortLabel(sec), count: summary.bySection[sec].needsRepair })}
            </span>
          ))}
          {count > REPAIR_DRILL_CAP && (
            <span className="text-ink-muted">{t('repair.capNote', { cap: REPAIR_DRILL_CAP })}</span>
          )}
        </div>
        {error && (
          <p role="alert" className="text-[13px] text-repair-text pt-1">
            {error}
          </p>
        )}
      </div>

      <div className="shrink-0 flex flex-col sm:items-end gap-2">
        <button
          type="button"
          disabled={launching}
          onClick={() => void launch({ mode: 'repair_drill', coachMode })}
          className="w-full sm:w-auto justify-center inline-flex h-11 items-center gap-2 px-5 rounded-[10px] text-sm font-sans-display font-semibold whitespace-nowrap transition-tactile bg-ink hover:bg-ink-hover text-white cursor-pointer disabled:opacity-70 disabled:cursor-default"
        >
          <RotateCcw className="w-4 h-4 shrink-0" aria-hidden />
          <span>{launching ? t('repair.starting') : t('repair.startBtn')}</span>
        </button>
        <label className="inline-flex min-h-11 items-center gap-2 text-[13px] text-ink-soft cursor-pointer select-none">
          <input
            type="checkbox"
            checked={coachMode}
            onChange={(e) => setCoachMode(e.target.checked)}
            className="h-4 w-4 accent-ink"
          />
          <span>{t('coach.toggleLabel')}</span>
        </label>
      </div>
    </section>
  );
}
