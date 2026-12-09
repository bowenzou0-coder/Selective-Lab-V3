import { useState } from 'react';
import { useI18n } from '../i18n';
import { sessionDisplayTitle, sessionModeLabel } from '../i18n/sessionLabels';
import { SkillReadiness } from './SkillReadiness';
import { BookOpen, PenTool, ShieldCheck } from 'lucide-react';
import { UsageMeter } from './ui/UsageMeter';
import { SECTION_TONE } from '../sectionTheme';
import { useCachedResource } from '../useCachedResource';
import { Skeleton, SkeletonRegion } from './ui/Skeleton';
import { BenchmarkReportSummaryCard } from './BenchmarkReportSummaryCard';
import { RepairDrillCard } from './repair/RepairDrillCard';
import { EssayComparison } from './writing/EssayComparison';
import {
  WRITING_MAX_TOTAL_MARKS,
  type SectionCode,
  type WritingBandLetter,
  type WritingEvaluationRecord,
} from '../../shared/contracts';

/** Mirrors the Progress header and retained-mastery panel so nothing shifts when data lands. */
function ProgressSkeleton({ title, label }: { title: string; label: string }) {
  return (
    <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-12 max-w-[1240px] mx-auto text-ink">
      <SkeletonRegion label={label} className="space-y-10">
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2">
            <h1 className="font-serif-display font-normal text-[32px] leading-[38px] sm:text-[44px] sm:leading-[50px] tracking-[-0.01em] text-ink">
              {title}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5">
              <Skeleton className="h-[26px] w-24 rounded-full" />
              <Skeleton className="h-[26px] w-20 rounded-full" />
              <Skeleton className="h-[26px] w-28 rounded-full" />
            </div>
          </div>
        </header>

        <section className="p-6 sm:p-7 rounded-[16px] bg-canvas border border-line space-y-6">
          <div className="space-y-2">
            <Skeleton className="h-[14px] w-32" />
            <Skeleton className="h-[24px] w-64 max-w-full" />
            <Skeleton className="h-[13px] w-full max-w-xl" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[0, 1, 2].map((card) => (
              <div key={card} className="p-5 rounded-[14px] border border-line bg-white space-y-2.5">
                <Skeleton className="h-[12px] w-28" />
                <Skeleton className="h-[38px] w-24" />
                <Skeleton className="h-[12px] w-36" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[0, 1, 2, 3, 4].map((bucket) => (
              <div key={bucket} className="p-3.5 rounded-[12px] border border-line bg-white space-y-2">
                <Skeleton className="h-[11px] w-16" />
                <Skeleton className="h-[24px] w-10" />
              </div>
            ))}
          </div>
          <div className="border border-line rounded-[12px] bg-white divide-y divide-line">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="px-4 py-3 flex items-center gap-6">
                <Skeleton className="h-[12px] w-28" />
                <Skeleton className="h-[12px] w-12" />
                <Skeleton className="h-[12px] w-20" />
                <Skeleton className="h-[12px] w-12 hidden sm:block" />
              </div>
            ))}
          </div>
        </section>
      </SkeletonRegion>
    </main>
  );
}

function legacyEstimateToBand(est: WritingEvaluationRecord['overallBandEstimate']): WritingBandLetter {
  if (est === 'top_band') return 'A';
  if (est === 'strong') return 'B';
  if (est === 'solid') return 'C';
  return 'D';
}

interface ProgressViewProps {
  onOpenSession: (sessionId: string) => void;
  /** Opens and locks onto a newly created session (repair drills). */
  onLaunchSession?: (sessionId: string) => void;
  onNavigate?: (path: string) => void;
}

export function ProgressView({ onOpenSession, onLaunchSession, onNavigate }: ProgressViewProps) {
  const { t, sectionLabel, formatDate } = useI18n();
  const { data, loading, error } = useCachedResource('progress', { fallbackError: 'Unable to load progress.' });
  const [compareEssaysOpen, setCompareEssaysOpen] = useState(false);

  if (loading && !data) {
    return <ProgressSkeleton title={t('prog.title')} label={t('prog.loading')} />;
  }

  if (!data) {
    return (
      <main className="px-4 sm:px-8 lg:px-10 py-12 max-w-[1240px] mx-auto">
        <p role="alert" className="p-4 rounded-[12px] bg-repair-bg text-repair-text text-sm">
          {error || t('prog.noData')}
        </p>
      </main>
    );
  }

  const ms = data.masterySummary;

  return (
    <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-12 max-w-[1240px] mx-auto text-ink">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="font-serif-display font-normal text-[32px] leading-[38px] sm:text-[44px] sm:leading-[50px] tracking-[-0.01em] text-ink">
            {t('prog.title')}
          </h1>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px] text-ink-soft tabular-nums">
            <span>
              {data.totalAttempts} {data.totalAttempts === 1 ? t('prog.attemptOne') : t('prog.attemptMany')}
            </span>
            <span>
              {data.sessions.length} {data.sessions.length === 1 ? t('prog.sessionOne') : t('prog.sessionMany')}
            </span>
            <span>
              {data.writingSubmissions.length}{' '}
              {data.writingSubmissions.length === 1 ? t('prog.writingOne') : t('prog.writingMany')}
            </span>
          </div>
        </div>
      </header>

      {/* Practise my mistakes: one-click repair drill over needs-repair questions */}
      {ms && <RepairDrillCard summary={ms} onLaunched={onLaunchSession ?? onOpenSession} />}

      {/* Top Recurring Traps (aggregated from recent missed attempts' trapTags) */}
      {data.recurringTraps && data.recurringTraps.length > 0 && (
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="font-sans-display font-semibold text-[24px] leading-[30px] tracking-[-0.015em] text-ink">
              {t('prog.trapsTitle')}
            </h2>
            <p className="text-[15px] text-ink-soft">{t('prog.trapsSub')}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.recurringTraps.map((trap) => {
              const label = trap.tag
                .replace(/[_-]+/g, ' ')
                .replace(/\b\w/g, (c) => c.toUpperCase());
              return (
                <div
                  key={`${trap.section}:${trap.tag}`}
                  className="min-h-[68px] px-4 py-3 rounded-[16px] border border-line bg-white flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[15px] font-sans-display font-semibold text-ink truncate">
                      {label}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-muted">
                      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${SECTION_TONE[trap.section].fill}`} />
                      {sectionLabel(trap.section)}
                    </div>
                  </div>
                  <span className="shrink-0 text-[13px] font-sans-display font-semibold text-repair-text tabular-nums">
                    {t('prog.trapMissCount', { count: trap.missCount })}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Bank-Wide Retained Mastery Dashboard */}
      {ms && (
        <section className="p-5 sm:p-7 rounded-[20px] bg-white border border-line space-y-7">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="font-sans-display font-semibold text-[24px] leading-[30px] tracking-[-0.015em] text-ink">
                {t('prog.bankMasteryTitle')}
              </h2>
              <p className="text-[15px] leading-6 text-ink-soft max-w-2xl">
                {t('prog.bankMasteryDesc')}
              </p>
            </div>
            <div className="text-[14px] text-ink-soft tabular-nums shrink-0 space-y-1 lg:text-right">
              <div>
                {t('prog.eligibleBankPrefix')} <strong className="text-ink">{ms.eligibleCount}</strong>{' '}
                {t('prog.eligibleBankSuffix')}
              </div>
              <div className="text-[13px] text-ink-muted">
                {ms.excludedHoldoutCount > 0
                  ? t('prog.separateMeta', {
                      holdout: ms.excludedHoldoutCount,
                      writing: ms.excludedWritingCount,
                      inactive: ms.excludedInactiveCount,
                    })
                  : t('prog.separateMetaNoHoldout', {
                      writing: ms.excludedWritingCount,
                      inactive: ms.excludedInactiveCount,
                    })}
              </div>
            </div>
          </div>

          {/* Headline mastery percentages: one flat row, no nested cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 border-y border-line divide-y sm:divide-y-0 sm:divide-x divide-line">
            {[
              {
                label: t('prog.retainedMastery'),
                value: ms.retainedPercentDisplay,
                sub: t('prog.masteredCountSub', { retained: ms.retainedCount, eligible: ms.eligibleCount }),
                tone: 'text-mastered-text',
              },
              {
                label: t('prog.cleanOnce'),
                value: ms.correctOncePercentDisplay,
                sub: t('prog.cleanOnceSub', { count: ms.correctOnceOrMoreCount, eligible: ms.eligibleCount }),
                tone: 'text-ink',
              },
              {
                label: t('prog.firstPassAcc'),
                value: ms.firstPassPercentDisplay,
                sub: t('prog.firstPassSub', { count: ms.firstPassCleanCount, eligible: ms.eligibleCount }),
                tone: 'text-ink',
              },
            ].map((stat) => (
              <div key={stat.label} className="min-w-0 py-5 sm:px-6 sm:first:pl-0 sm:last:pr-0 space-y-1.5">
                <div className="text-[14px] font-medium text-ink-soft">{stat.label}</div>
                <div className={`font-serif-display font-normal text-[40px] leading-[44px] tracking-[-0.01em] tabular-nums ${stat.tone}`}>
                  {stat.value}
                </div>
                <div className="text-[13px] text-ink-muted tabular-nums">{stat.sub}</div>
              </div>
            ))}
          </div>

          {/* Mutually exclusive buckets as one composition meter */}
          <div className="space-y-3">
            <div className="text-[14px] font-medium text-ink-soft">
              {t('prog.breakdownTitle', { count: ms.eligibleCount })}
            </div>
            <UsageMeter
              height={12}
              ariaLabel={t('prog.breakdownTitle', { count: ms.eligibleCount })}
              total={ms.eligibleCount}
              segments={[
                { key: 'repair', value: ms.needsRepairCount, swatch: 'bg-repair', label: t('prog.bucketRepair'), display: String(ms.needsRepairCount) },
                { key: 'retained', value: ms.retainedCount, swatch: 'bg-mastered', label: t('prog.bucketRetained'), display: String(ms.retainedCount) },
                { key: 'stage2', value: ms.awaitingReviewCount, swatch: 'bg-mastered/45', label: t('prog.bucketStage2'), display: String(ms.awaitingReviewCount) },
                { key: 'stage1', value: ms.correctOnceCount, swatch: 'bg-seen', label: t('prog.bucketStage1'), display: String(ms.correctOnceCount) },
              ]}
              remainder={{ label: t('prog.bucketUnseen'), display: String(ms.unseenCount), value: ms.unseenCount }}
            />
          </div>

          {/* Per-Section Breakdown Table */}
          <div className="scroll-x border border-line rounded-[12px] bg-white">
            <table className="w-full text-[14px] text-left tabular-nums whitespace-nowrap">
              <thead className="bg-canvas border-b border-line text-[13px] text-ink-soft">
                <tr>
                  <th className="px-4 py-3 font-sans-display font-semibold">{t('prog.colSection')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colEligible')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colRetained')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colCleanOnce')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colUnseen')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colStage1')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colStage2')}</th>
                  <th className="px-3.5 py-3 font-sans-display font-semibold">{t('prog.colRepair')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(['READ', 'MATH', 'THINK'] as SectionCode[]).map((sec) => {
                  const s = ms.bySection[sec];
                  return (
                    <tr key={sec}>
                      <td className="px-4 py-3 font-sans-display font-semibold text-ink">
                        <span className="inline-flex items-center gap-2">
                          <span aria-hidden className={`h-2 w-2 rounded-full ${SECTION_TONE[sec].fill}`} />
                          {sectionLabel(sec)}
                        </span>
                      </td>
                      <td className="px-3.5 py-3">{s.eligible}</td>
                      <td className="px-3.5 py-3 font-semibold text-mastered-text">
                        {s.retainedPercentDisplay} ({s.retained})
                      </td>
                      <td className="px-3.5 py-3">{s.correctOncePercentDisplay}</td>
                      <td className="px-3.5 py-3">{s.unseen}</td>
                      <td className="px-3.5 py-3">{s.correctOnce}</td>
                      <td className="px-3.5 py-3">{s.awaitingReview}</td>
                      <td className={`px-3.5 py-3 font-medium ${s.needsRepair > 0 ? 'text-repair-text' : 'text-ink-muted'}`}>{s.needsRepair}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Separate Excluded Benchmark / Writing / Legacy Cards */}
          <div
            className={`grid grid-cols-1 ${
              ms.excludedHoldoutCount > 0 || ms.holdoutSummary.attemptedQuestions > 0
                ? 'sm:grid-cols-2 lg:grid-cols-3'
                : 'sm:grid-cols-2'
            } gap-4 pt-1`}
          >
            {(ms.excludedHoldoutCount > 0 || ms.holdoutSummary.attemptedQuestions > 0) && (
              <div className="p-4 rounded-[12px] border border-line bg-canvas space-y-1.5">
                <div className="flex items-center gap-1.5 text-[14px] font-sans-display font-semibold text-ink">
                  <ShieldCheck className="w-3.5 h-3.5 text-mastered-text shrink-0" />
                  <span>{t('prog.pt3BenchmarkTitle')}</span>
                </div>
                <div className="font-serif-display font-normal text-[26px] leading-8 text-ink tabular-nums">
                  {ms.holdoutSummary.accuracyDisplay}
                </div>
                <div className="text-[13px] text-ink-muted tabular-nums">
                  {t('prog.pt3BenchmarkSub', {
                    attempted: ms.holdoutSummary.attemptedQuestions,
                    total: ms.holdoutSummary.totalQuestions,
                  })}
                </div>
              </div>
            )}

            <div className="p-4 rounded-[12px] border border-line bg-canvas space-y-1.5">
              <div className="flex items-center gap-1.5 text-[14px] font-sans-display font-semibold text-ink">
                <PenTool className="w-3.5 h-3.5 text-ink shrink-0" />
                <span>{t('prog.writingProgressTitle')}</span>
              </div>
              <div className="font-serif-display font-normal text-[26px] leading-8 text-ink tabular-nums">
                {t('prog.writingSubmittedCount', { count: ms.writingSummary.submissionsCount })}
              </div>
              <div className="text-[13px] text-ink-muted tabular-nums">
                {t('prog.writingMarkedSub', {
                  evaluated: ms.writingSummary.evaluatedCount,
                  prompts: ms.writingSummary.totalPrompts,
                })}
              </div>
            </div>

            <div className="p-4 rounded-[12px] border border-line bg-canvas space-y-1.5">
              <div className="flex items-center gap-1.5 text-[14px] font-sans-display font-semibold text-ink">
                <BookOpen className="w-3.5 h-3.5 text-ink-soft shrink-0" />
                <span>{t('prog.archiveTitle')}</span>
              </div>
              <div className="font-serif-display font-normal text-[26px] leading-8 text-ink tabular-nums">
                {t('prog.archivedAttemptsCount', { count: ms.legacyAttemptsCount })}
              </div>
              <div className="text-[13px] text-ink-muted">
                {t('prog.archiveSub')}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Official NSW Selective Benchmark Report (strictly read-only from real benchmark sittings) */}
      <BenchmarkReportSummaryCard
        reports={data.benchmarkReports ?? []}
        onOpenBenchmarks={() => onNavigate?.('/benchmarks')}
        onOpenSession={onOpenSession}
      />

      {/* Section Accuracy & Pace vs Target */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => {
          const st = data.sectionStats[sec];
          const acc = st.attempts > 0 ? Math.round((st.correct / st.attempts) * 100) : null;
          return (
            <div
              key={sec}
              className="p-5 rounded-[20px] bg-white border border-line space-y-2"
            >
              <div className="flex items-center gap-2 text-[14px] font-sans-display font-semibold text-ink-soft">
                <span aria-hidden className={`h-2 w-2 rounded-full ${SECTION_TONE[sec].fill}`} />
                {sectionLabel(sec)}
              </div>
              <div className="font-serif-display font-normal text-[40px] leading-[44px] tracking-[-0.01em] text-ink tabular-nums">
                {acc !== null ? `${acc}%` : '—'}
              </div>
              <div className="text-[13px] text-ink-muted tabular-nums">
                {t('prog.sectionAttemptsSub', {
                  attempts: st.attempts,
                  avg: st.avgTimeSec,
                  target: st.targetTimeSec,
                })}
              </div>
            </div>
          );
        })}
      </section>

      <SkillReadiness skills={data.skills} />

      {/* Writing Archive */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-sans-display font-semibold text-[24px] leading-[30px] tracking-[-0.015em] text-ink">
            {t('prog.writingArchiveTitle')}
          </h2>
          {data.writingSubmissions.length >= 2 && (
            <button
              type="button"
              aria-pressed={compareEssaysOpen}
              onClick={() => setCompareEssaysOpen((open) => !open)}
              className={`h-11 px-4 rounded-[10px] border text-[14px] font-sans-display font-semibold cursor-pointer whitespace-nowrap transition-tactile ${
                compareEssaysOpen
                  ? 'border-ink bg-white text-ink'
                  : 'border-line-strong bg-white hover:bg-canvas text-ink'
              }`}
            >
              {compareEssaysOpen ? t('prog.compareHide') : t('prog.compareToggle')}
            </button>
          )}
        </div>
        {data.writingSubmissions.length === 0 ? (
          <p className="text-[15px] text-ink-soft p-5 rounded-[20px] border border-line bg-white">
            {t('prog.noWritingYet')}
          </p>
        ) : compareEssaysOpen && data.writingSubmissions.length >= 2 ? (
          <EssayComparison essays={data.writingSubmissions} onOpenSession={onOpenSession} />
        ) : (
          <div className="space-y-3">
            {data.writingSubmissions.map((sub) => {
              const latestEval = sub.evaluations[0];
              const evalBand = latestEval
                ? latestEval.overallBand ?? legacyEstimateToBand(latestEval.overallBandEstimate)
                : null;
              const evalMarks = latestEval
                ? latestEval.totalMarks ?? latestEval.criteriaScores.reduce((sum, c) => sum + Math.round(c.score), 0)
                : null;
              const evalMax = latestEval
                ? latestEval.maxTotalMarks ?? WRITING_MAX_TOTAL_MARKS
                : null;
              return (
                <div
                  key={sub.submissionId}
                  className="p-5 rounded-[20px] border border-line bg-white space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink-soft tabular-nums">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{formatDate(sub.submittedAt, true)}</span>
                      <span>
                        {t('rev.wordsCount', { count: sub.wordCount })}
                      </span>
                      {latestEval && evalBand ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-writing-bg text-writing-text font-sans-display font-semibold">
                          {t('rev.bandWithLetter', { band: evalBand })} ({evalMarks}/{evalMax})
                          {latestEval.bandCappedByTopicAdherence ? t('prog.cappedBadge') : ''}
                        </span>
                      ) : (
                        <span className="text-ink-muted font-medium">
                          {t('prog.notYetGraded')}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenSession(sub.sessionId)}
                      className="h-11 px-4 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] text-ink font-sans-display font-semibold transition-tactile cursor-pointer whitespace-nowrap"
                    >
                      {t('prog.openReview')}
                    </button>
                  </div>
                  <p className="font-serif-text text-[17px] leading-7 text-ink line-clamp-3 whitespace-pre-line">
                    {sub.responseText}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Session History */}
      <section className="space-y-3">
        <h2 className="font-sans-display font-semibold text-[24px] leading-[30px] tracking-[-0.015em] text-ink">
          {t('prog.sessionHistoryTitle')}
        </h2>
        {data.sessions.length === 0 ? (
          <p className="text-[15px] text-ink-soft p-5 rounded-[20px] border border-line bg-white">
            {t('prog.noSessionsYet')}
          </p>
        ) : (
          <div className="scroll-x border border-line rounded-[20px] bg-white">
            <table className="w-full min-w-[34rem] text-[15px] text-left tabular-nums">
              <thead className="border-b border-line bg-canvas text-[13px] text-ink-soft">
                <tr>
                  <th className="px-4 py-3 font-sans-display font-semibold">{t('prog.colSession')}</th>
                  <th className="px-4 py-3 font-sans-display font-semibold">{t('prog.colType')}</th>
                  <th className="px-4 py-3 font-sans-display font-semibold">{t('prog.colScore')}</th>
                  <th className="px-4 py-3 font-sans-display font-semibold">{t('prog.colDate')}</th>
                  <th className="px-4 py-3 font-sans-display font-semibold text-right">{t('prog.colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.sessions.map((s) => (
                  <tr key={s.sessionId}>
                    <td className="px-4 py-3 font-sans-display font-medium text-ink">
                      {sessionDisplayTitle(s, t)}
                    </td>
                    <td className="px-4 py-3 text-[14px] text-ink-soft capitalize">
                      {sessionModeLabel(s.mode, t)}
                    </td>
                    <td className="px-4 py-3 text-[14px] font-medium text-ink">
                      {s.status === 'submitted' ? `${s.correctSlots} / ${s.totalSlots}` : t('home.inProgress')}
                    </td>
                    <td className="px-4 py-3 text-[14px] text-ink-muted">
                      {formatDate(s.startedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenSession(s.sessionId)}
                        className="h-11 px-3.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-[14px] font-sans-display font-semibold text-ink cursor-pointer whitespace-nowrap transition-tactile"
                      >
                        {s.status === 'submitted' ? t('home.review') : t('home.resume')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
