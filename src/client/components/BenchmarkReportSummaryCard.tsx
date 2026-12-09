import { useMemo, useState } from 'react';
import { Award, CheckCircle2, FileText, Info, TrendingDown, TrendingUp } from 'lucide-react';
import type { BenchmarkReportRecord, SectionCode } from '../../shared/contracts';
import {
  buildParentVerdict,
  evaluateNswBenchmark,
  type ApplicantGenderFilter,
  type NswPerformanceBand,
} from '../../shared/nswBenchmark';
import { useI18n } from '../i18n';
import { SegmentedControl } from './ui/SegmentedControl';

interface BenchmarkReportSummaryCardProps {
  reports: BenchmarkReportRecord[];
  onOpenBenchmarks: () => void;
  onOpenSession: (sessionId: string) => void;
}

const BAND_ORDER: NswPerformanceBand[] = ['lowest_50', 'next_25', 'next_15', 'top_10'];

function bandIndex(band: NswPerformanceBand): number {
  return BAND_ORDER.indexOf(band);
}

function bandChipClass(band: NswPerformanceBand): string {
  if (band === 'top_10') return 'bg-mastered-bg text-mastered-text border-mastered/30';
  if (band === 'next_15') return 'bg-select text-ink border-ink/25';
  if (band === 'next_25') return 'bg-shell text-ink-soft border-line-strong';
  return 'bg-shell text-ink border-line-strong';
}

const OFFICIAL_SECTIONS: { code: SectionCode; minutes: number }[] = [
  { code: 'READ', minutes: 45 },
  { code: 'MATH', minutes: 40 },
  { code: 'THINK', minutes: 40 },
  { code: 'WRIT', minutes: 30 },
];

/**
 * Strictly read-only Official NSW Selective Benchmark Report card for ProgressView.
 * Never renders adjustable sliders or fabricated placeholder estimates.
 */
export function BenchmarkReportSummaryCard({
  reports,
  onOpenBenchmarks,
  onOpenSession,
}: BenchmarkReportSummaryCardProps) {
  const { t, isZh, sectionLabel, formatDate } = useI18n();
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [genderFilter, setGenderFilter] = useState<ApplicantGenderFilter>('all');

  const activeReport = useMemo(() => {
    if (reports.length === 0) return null;
    return reports.find((r) => r.sessionId === selectedSessionId) || reports[0];
  }, [reports, selectedSessionId]);

  const previousReport = useMemo(() => {
    if (!activeReport) return null;
    const idx = reports.findIndex((r) => r.sessionId === activeReport.sessionId);
    if (idx < 0 || idx + 1 >= reports.length) return null;
    return reports[idx + 1];
  }, [reports, activeReport]);

  const evaluated = useMemo(() => {
    if (!activeReport) return null;
    return evaluateNswBenchmark({
      read: {
        score: activeReport.sections.READ.correct,
        maxScore: Math.max(1, activeReport.sections.READ.total),
      },
      math: {
        score: activeReport.sections.MATH.correct,
        maxScore: Math.max(1, activeReport.sections.MATH.total),
      },
      think: {
        score: activeReport.sections.THINK.correct,
        maxScore: Math.max(1, activeReport.sections.THINK.total),
      },
      writ: {
        score: activeReport.sections.WRIT.correct,
        maxScore: Math.max(1, activeReport.sections.WRIT.total),
      },
      difficulty: activeReport.difficulty,
      weighting: 'official_2025_equal',
      genderFilter,
    });
  }, [activeReport, genderFilter]);

  const verdict = useMemo(() => (evaluated ? buildParentVerdict(evaluated) : null), [evaluated]);

  const bandLabel = (band: NswPerformanceBand): string => {
    if (band === 'top_10') return t('bench.bandTop10');
    if (band === 'next_15') return t('bench.bandNext15');
    if (band === 'next_25') return t('bench.bandNext25');
    return t('bench.bandLowest50');
  };

  if (reports.length === 0 || !activeReport || !evaluated || !verdict) {
    return (
      <section
        aria-label={t('bm.progressReportTitle')}
        className="rounded-[16px] bg-canvas border border-line p-5 sm:p-7 space-y-5 text-ink"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-[13px] font-sans-display font-semibold text-ink-soft">
                <Award className="w-4 h-4 shrink-0" />
                <span>{t('bm.progressReportBadge')}</span>
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-white border border-line text-[11px] font-medium text-ink-muted">
                {t('bm.progressEmptyBadge')}
              </span>
            </div>
            <h2 className="font-sans-display font-semibold text-[20px] tracking-[-0.015em] text-ink">
              {t('bm.progressReportTitle')}
            </h2>
            <p className="text-[13px] text-ink-soft max-w-2xl leading-relaxed">
              {t('bm.progressEmptyDesc')}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenBenchmarks}
            className="min-h-11 px-4 py-2.5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
          >
            {t('bm.progressEmptyCta')}
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {OFFICIAL_SECTIONS.map(({ code, minutes }) => (
            <div
              key={code}
              className="p-4 rounded-[12px] bg-white border border-line space-y-1.5"
            >
              <div className="text-xs font-sans-display font-semibold text-ink">
                {sectionLabel(code)}
              </div>
              <div className="text-[11px] text-ink-muted tabular-nums">
                {t('bm.sectionMinutesOnly', { min: minutes })}
              </div>
              <div className="pt-1 font-serif-display font-normal text-lg text-ink-muted">
                {t('bm.notSatYet')}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  const aboveCutoffSchools = evaluated.schools.filter((s) => s.deltaFromFirstRound >= 0);
  const reserveOrBorderline = evaluated.schools.filter(
    (s) =>
      s.deltaFromFirstRound < 0 &&
      (s.status === 'borderline_offer' || s.status === 'reserve_range')
  );
  const scoreDelta = previousReport
    ? Number((activeReport.scaledScore120 - previousReport.scaledScore120).toFixed(1))
    : null;

  return (
    <section
      aria-label={t('bm.progressReportTitle')}
      className="rounded-[16px] bg-canvas border border-line p-5 sm:p-7 space-y-6 text-ink"
    >
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-sans-display font-semibold text-ink-soft">
              <Award className="w-4 h-4 shrink-0" />
              <span>{t('bm.progressReportBadge')}</span>
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-white border border-line text-[11px] font-medium text-ink">
              {activeReport.batchLabel}
            </span>
            <span className="text-xs text-ink-muted tabular-nums">
              {formatDate(activeReport.completedAtIso, true)}
            </span>
            {activeReport.writingStatus === 'pending' && (
              <span className="px-2.5 py-0.5 rounded-full bg-shell border border-line-strong text-[11px] font-semibold text-ink">
                {t('bm.writingPendingPill')}
              </span>
            )}
          </div>
          <h2 className="font-serif-display font-normal text-[22px] sm:text-[26px] leading-[1.2] tracking-[-0.02em] text-ink">
            {isZh ? verdict.headlineZh : verdict.headlineEn}
          </h2>
          <p className="text-xs text-ink-soft leading-relaxed">
            {isZh ? verdict.sublineZh : verdict.sublineEn}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <SegmentedControl<ApplicantGenderFilter>
            ariaLabel={t('bench.genderFilterLabel')}
            className="bg-white border-line"
            segmentClassName="px-2.5 min-h-11"
            value={genderFilter}
            onChange={setGenderFilter}
            options={[
              { value: 'all', label: t('bench.genderAll') },
              { value: 'girls', label: t('bench.genderGirls') },
              { value: 'boys', label: t('bench.genderBoys') },
            ]}
          />
        </div>
      </div>

      {/* Saved Sitting Selector (when 2+ benchmark exams completed) */}
      {reports.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {reports.slice(0, 6).map((rep) => {
            const selected = rep.sessionId === activeReport.sessionId;
            return (
              <button
                key={rep.sessionId}
                type="button"
                onClick={() => setSelectedSessionId(rep.sessionId)}
                aria-pressed={selected}
                className="group inline-flex min-h-11 items-center rounded-[10px] text-xs font-sans-display font-semibold tabular-nums cursor-pointer"
              >
                <span className={`px-3 py-1.5 rounded-[10px] border transition-tactile ${
                  selected
                    ? 'bg-ink border-ink text-white'
                    : 'bg-white border-line text-ink group-hover:border-line-strong'
                }`}>
                  {rep.batchLabel} ({rep.scaledScore120.toFixed(1)}/120)
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Headline Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <div className="min-w-0 sm:col-span-2 lg:col-span-1 p-4 rounded-[14px] border border-stone bg-select space-y-1">
          <div className="text-[13px] font-sans-display font-semibold text-ink-soft">
            {t('bench.scaledScoreLabel')}
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-serif-display font-normal text-[32px] leading-none tracking-[-0.03em] text-ink tabular-nums">
              {evaluated.scaledScore120.toFixed(1)}
            </span>
            <span className="text-xs font-sans-display font-semibold text-ink-soft tabular-nums">
              / 120 (±{evaluated.uncertaintyHalfWidth120})
            </span>
            {scoreDelta !== null && (
              <span
                className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-sans-display font-semibold tabular-nums ${
                  scoreDelta >= 0 ? 'bg-white text-mastered-text' : 'bg-repair-bg text-repair-text'
                }`}
              >
                {scoreDelta >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                {scoreDelta >= 0 ? `+${scoreDelta.toFixed(1)}` : scoreDelta.toFixed(1)}
              </span>
            )}
          </div>
          <div className="text-[11px] text-ink-soft">{t('bench.singleScaleHint')}</div>
        </div>

        <div className="min-w-0 p-4 rounded-[14px] border border-line bg-white space-y-1">
          <div className="text-xs font-sans-display font-semibold text-ink-soft">
            {t('bench.stateRankLabel')}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-serif-display font-normal text-[32px] leading-none tracking-[-0.03em] text-ink tabular-nums">
              #{evaluated.estimatedStateRank.toLocaleString()}
            </span>
            <span className="text-xs text-ink-muted tabular-nums">
              / {evaluated.estimatedApplicantPool.toLocaleString()}
            </span>
          </div>
          <div className="text-[11px] text-ink-soft tabular-nums">
            {t('bench.percentileLine', { pct: evaluated.estimatedPercentile.toFixed(1) })}
          </div>
        </div>

        <div className="min-w-0 p-4 rounded-[14px] border border-line bg-white space-y-1">
          <div className="text-xs font-sans-display font-semibold text-ink-soft">
            {t('bench.schoolsInRangeLabel')}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-serif-display font-normal text-[32px] leading-none tracking-[-0.03em] text-ink tabular-nums">
              {aboveCutoffSchools.length + reserveOrBorderline.length}
            </span>
            <span className="text-xs text-ink-muted tabular-nums">
              / {evaluated.schools.length}
            </span>
          </div>
          <div className="text-[11px] text-ink-soft tabular-nums">
            {t('bench.offerBreakdown', {
              offer: aboveCutoffSchools.length,
              reserve: reserveOrBorderline.length,
            })}
          </div>
        </div>
      </div>

      {/* 4-Section Official Report Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => {
          const snap = activeReport.sections[sec];
          const activeBandIdx = bandIndex(snap.band);
          return (
            <div
              key={sec}
              className="p-4 rounded-[14px] bg-white border border-line space-y-3 tabular-nums"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-sans-display font-semibold text-sm text-ink">
                    {sectionLabel(sec)}
                  </div>
                  <div className="text-xs text-ink-soft mt-0.5">
                    {sec === 'WRIT'
                      ? snap.isAssumed
                        ? t('bm.writAssumedMeta', { score: snap.correct, total: snap.total })
                        : t('bm.writGradedMeta', {
                            score: snap.correct,
                            total: snap.total,
                            pct: snap.accuracyPct.toFixed(0),
                          })
                      : t('bm.objSectionMeta', {
                          correct: snap.correct,
                          total: snap.total,
                          pct: snap.accuracyPct.toFixed(0),
                          unanswered: snap.unanswered,
                        })}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[11px] font-sans-display font-semibold whitespace-nowrap ${bandChipClass(snap.band)}`}
                >
                  {bandLabel(snap.band)}
                </span>
              </div>

              <div className="space-y-1">
                <div className="grid grid-cols-4 gap-1.5">
                  {BAND_ORDER.map((b, i) => (
                    <div
                      key={b}
                      className={`h-2 rounded-full ${
                        i === activeBandIdx
                          ? 'bg-ink'
                          : i < activeBandIdx
                            ? 'bg-ink/25'
                            : 'bg-line'
                      }`}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1.5 text-[10px] text-ink-muted text-center">
                  <span>{t('bench.bandLowest50')}</span>
                  <span>{t('bench.bandNext25')}</span>
                  <span>{t('bench.bandNext15')}</span>
                  <span className="font-semibold text-mastered-text">{t('bench.bandTop10')}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Compact Top School Standings */}
      {(aboveCutoffSchools.length > 0 || reserveOrBorderline.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-4 rounded-[12px] bg-mastered-bg/55 border border-line space-y-2">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-sans-display font-semibold text-ink-soft">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {t('bm.tierAboveTitle')} ({aboveCutoffSchools.length})
              </span>
            </div>
            {aboveCutoffSchools.length === 0 ? (
              <p className="text-xs text-ink-soft">{t('bm.tierOfferEmpty')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {aboveCutoffSchools.slice(0, 8).map((s) => (
                  <span
                    key={s.school.id}
                    className="px-2.5 py-1 rounded-[8px] bg-white border border-stone text-xs font-medium text-ink tabular-nums"
                  >
                    {s.school.shortName} (+{s.deltaFromFirstRound.toFixed(1)})
                  </span>
                ))}
              </div>
            )}
          </div>

          {reserveOrBorderline.length > 0 && (
            <div className="p-4 rounded-[12px] bg-canvas border border-line-strong space-y-2">
              <div className="text-xs font-sans-display font-semibold text-ink">
                {t('bm.tierLineReserveTitle')} ({reserveOrBorderline.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {reserveOrBorderline.slice(0, 6).map((s) => (
                  <span
                    key={s.school.id}
                    className="px-2.5 py-1 rounded-[8px] bg-white border border-line-strong text-xs font-medium text-ink tabular-nums"
                  >
                    {s.school.shortName} ({s.deltaFromFirstRound.toFixed(1)})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Actions & Read-Only Footnote */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line">
        <div className="flex items-start gap-2 text-[11px] text-ink-muted max-w-xl leading-relaxed">
          <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            {t('bm.readOnlyFootnote')} {t('bench.disclaimer')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenSession(activeReport.sessionId)}
            className="min-h-11 px-3.5 py-2 rounded-[10px] border border-line-strong bg-white hover:bg-shell text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{t('bm.reviewExamPaper')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenBenchmarks}
            className="min-h-11 px-4 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold cursor-pointer"
          >
            {t('bm.openFullReport')}
          </button>
        </div>
      </div>
    </section>
  );
}
