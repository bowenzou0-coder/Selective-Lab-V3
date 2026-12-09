import { memo } from 'react';
import { Archive, Info } from 'lucide-react';
import type { AdminLearnerSummary } from '../../../api';
import type { PoolHealthSummary } from '../../../../shared/bankStatus';
import type { SectionCode } from '../../../../shared/contracts';
import { useI18n } from '../../../i18n';
import { Popover } from '../../ui/Popover';
import { UsageMeter, type UsageSegment } from '../../ui/UsageMeter';
import { SECTION_TONE } from '../../../sectionTheme';

interface BankMetricsBarProps {
  poolHealth: PoolHealthSummary;
  /** undefined = default learner, null = bank-only catalog mode. */
  monitoredStudentId?: string | null;
  monitoredLearner: AdminLearnerSummary | null;
  masteredCount: number;
  canArchiveMastered: boolean;
  archiving: boolean;
  onArchiveMastered: () => void;
}

const SECTIONS: SectionCode[] = ['READ', 'MATH', 'THINK', 'WRIT'];

/** Pool summary: total in pool, one learner-status meter and quiet actions; details live in a popover. */
export const BankMetricsBar = memo(function BankMetricsBar({
  poolHealth,
  monitoredStudentId,
  monitoredLearner,
  masteredCount,
  canArchiveMastered,
  archiving,
  onArchiveMastered,
}: BankMetricsBarProps) {
  const { t, sectionShortLabel } = useI18n();
  const catalogMode = monitoredStudentId === null;
  const lowStock = !catalogMode && poolHealth.refreshUrgency === 'refresh_needed';

  const segments: UsageSegment[] = catalogMode
    ? SECTIONS.map((sec) => ({
        key: sec,
        value: poolHealth.bySectionLive[sec].live,
        swatch: SECTION_TONE[sec].fill,
        label: sectionShortLabel(sec),
        display: String(poolHealth.bySectionLive[sec].live),
      }))
    : [
        {
          key: 'repair',
          value: poolHealth.needsRepairLiveCount,
          swatch: 'bg-repair',
          label: t('completion.needs_repair'),
          display: String(poolHealth.needsRepairLiveCount),
        },
        {
          key: 'mastered',
          value: poolHealth.doneLiveCount,
          swatch: 'bg-mastered',
          label: t('completion.done'),
          display: String(poolHealth.doneLiveCount),
        },
        {
          key: 'practised',
          value: poolHealth.inReviewLiveCount,
          swatch: 'bg-seen',
          label: t('completion.in_review'),
          display: String(poolHealth.inReviewLiveCount),
        },
      ];

  return (
    <section
      aria-label={t('bank.poolHealthTitle')}
      className="rounded-[20px] border border-line bg-white px-5 py-4 sm:px-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 shrink-0">
          <div className="flex items-baseline gap-2">
            <span className="font-serif-display text-[30px] font-normal leading-[36px] tracking-[-0.01em] tabular-nums text-ink">
              {poolHealth.liveCount}
            </span>
            <span className="text-[15px] text-ink-soft">{t('bank.cardInPool')}</span>
          </div>
          <p className={`text-[13px] tabular-nums ${lowStock ? 'font-medium text-ink-soft' : 'text-ink-muted'}`}>
            {catalogMode
              ? t('bank.catalogInventoryBadge', { count: poolHealth.liveCount })
              : t('bank.unseenRunwayBadge', {
                  pct: poolHealth.unseenLivePercent,
                  days: poolHealth.estimatedRunwayDays,
                })}
            {poolHealth.holdoutCount > 0 && (
              <span className="ml-2 text-ink-muted font-normal">
                {t('bank.cardHoldoutSub', { count: poolHealth.holdoutCount })}
              </span>
            )}
          </p>
        </div>

        <UsageMeter
          className="min-w-[240px] flex-[1_1_320px]"
          height={10}
          ariaLabel={t('bank.poolHealthTitle')}
          segments={segments}
          total={poolHealth.liveCount}
          remainder={
            catalogMode
              ? undefined
              : {
                  label: t('completion.unseen'),
                  display: String(poolHealth.unseenLiveCount),
                  value: poolHealth.unseenLiveCount,
                }
          }
        />

        <div className="flex flex-wrap items-center gap-2">
        {canArchiveMastered && masteredCount > 0 && (
          <button
            type="button"
            disabled={archiving}
            onClick={onArchiveMastered}
            className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-[background-color,color,transform,translate,scale] duration-150 hover:bg-canvas active:scale-[0.97] disabled:opacity-50"
          >
            <Archive className="h-4 w-4 shrink-0" />
            <span>{t('bank.archiveMasteredBtn', { count: masteredCount })}</span>
          </button>
        )}
        <Popover
          align="end"
          label={t('bank.metricsDetailsTitle')}
          panelClassName="w-[min(26rem,calc(100vw-2rem))] space-y-4"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              className="inline-flex h-11 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-line-strong bg-white px-4 font-sans-display text-[14px] font-semibold text-ink transition-[background-color,color] duration-150 hover:bg-canvas"
            >
              <Info className="h-4 w-4 shrink-0" />
              <span>{t('bank.metricsDetails')}</span>
            </button>
          )}
        >
          <p className="text-xs leading-relaxed text-ink-soft">
            {catalogMode ? t('bank.catalogModeAdvice', { total: poolHealth.liveCount }) : poolHealth.refreshAdvice}
          </p>
          {monitoredLearner && !catalogMode && (
            <p className="text-xs font-medium text-ink">
              {t('bank.learnerRunwayBadge', {
                name: monitoredLearner.displayName || monitoredLearner.email || monitoredLearner.uid,
                pct: poolHealth.unseenLivePercent,
                days: poolHealth.estimatedRunwayDays,
              })}
            </p>
          )}
          <table className="w-full text-left text-xs">
            <caption className="pb-1.5 text-left font-sans-display font-semibold text-ink">
              {t('bank.bySectionTitle')}
            </caption>
            <tbody className="divide-y divide-shell">
              {SECTIONS.map((sec) => {
                const row = poolHealth.bySectionLive[sec];
                return (
                  <tr key={sec}>
                    <th scope="row" className="py-1.5 font-medium text-ink-soft">
                      {sectionShortLabel(sec)}
                    </th>
                    <td className="py-1.5 text-right tabular-nums text-ink">
                      {catalogMode ? row.live : `${row.live} / ${row.unseen} / ${row.done}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="space-y-3 border-t border-line pt-3 text-xs leading-relaxed text-ink-soft">
            <div>
              <div className="font-sans-display font-semibold text-ink">{t('bank.holdoutGlossaryTitle')}</div>
              <p>{t('bank.holdoutGlossaryBody')}</p>
            </div>
            <div>
              <div className="font-sans-display font-semibold text-ink">{t('bank.repairGlossaryTitle')}</div>
              <p>{t('bank.repairGlossaryBody')}</p>
            </div>
          </div>
        </Popover>
        </div>
      </div>

      {(poolHealth.pausedCount > 0 || poolHealth.archivedCount > 0) && (
        <p className="mt-2 text-[13px] tabular-nums text-ink-muted">
          {t('bank.cardPaused')} {poolHealth.pausedCount}
          <span className="mx-2 text-line-strong" aria-hidden>
            /
          </span>
          {t('bank.cardArchived')} {poolHealth.archivedCount}
        </p>
      )}
    </section>
  );
});
