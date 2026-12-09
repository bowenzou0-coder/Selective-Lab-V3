import { createSession } from '../sessionLaunch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Unlock,
} from 'lucide-react';
import { api, type CustomBatchOption } from '../api';
import { useCachedResource } from '../useCachedResource';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Skeleton, SkeletonRegion } from './ui/Skeleton';
import { StatusBanner } from './ui/StatusBanner';
import { useI18n } from '../i18n';
import { SegmentedControl } from './ui/SegmentedControl';
import type { BenchmarkReportRecord, SectionCode } from '../../shared/contracts';
import {
  buildParentVerdict,
  evaluateNswBenchmark,
  type ApplicantGenderFilter,
  type NswPerformanceBand,
} from '../../shared/nswBenchmark';

interface BenchmarksViewProps {
  onOpenSession: (sessionId: string, isLocked?: boolean) => void;
  isAdmin?: boolean;
}

const BAND_ORDER: NswPerformanceBand[] = ['lowest_50', 'next_25', 'next_15', 'top_10'];
const EMPTY_REPORTS: BenchmarkReportRecord[] = [];
const EMPTY_BATCHES: CustomBatchOption[] = [];

function bandIndex(band: NswPerformanceBand): number {
  return BAND_ORDER.indexOf(band);
}

function bandChipClass(band: NswPerformanceBand): string {
  if (band === 'top_10') return 'bg-mastered-bg text-mastered-text border-mastered/30';
  if (band === 'next_15') return 'bg-select text-ink border-ink/25';
  if (band === 'next_25') return 'bg-shell text-ink-soft border-line-strong';
  return 'bg-shell text-ink border-line-strong';
}

function verdictHeroClass(tier: ReturnType<typeof buildParentVerdict>['tier']): string {
  if (tier === 'ruse_tier' || tier === 'top_selective') {
    return 'bg-select border-line';
  }
  if (tier === 'selective_offer') {
    return 'bg-canvas border-stone';
  }
  if (tier === 'reserve_range') {
    return 'bg-canvas border-line-strong';
  }
  return 'bg-canvas border-line';
}

export function BenchmarksView({ onOpenSession, isAdmin = false }: BenchmarksViewProps) {
  const { t, isZh, sectionLabel, formatDate } = useI18n();
  const {
    data: hub,
    setData: setHub,
    loading,
    error: loadError,
  } = useCachedResource('benchmarks', {
    fallbackError: 'Unable to load benchmark hub.',
    onData: (res) => {
      if (res.reports.length > 0) {
        setSelectedSessionId((prev) => prev || res.reports[0].sessionId);
      }
    },
  });
  const [launchError, setLaunchError] = useState('');
  const error = launchError || (hub ? '' : loadError);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(() => hub?.reports[0]?.sessionId ?? null);
  const [genderFilter, setGenderFilter] = useState<ApplicantGenderFilter>('all');
  const [showAllAboveCutoff, setShowAllAboveCutoff] = useState(false);
  const [pendingBatch, setPendingBatch] = useState<CustomBatchOption | null>(null);
  const [launching, setLaunching] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState('');

  const reports = hub?.reports ?? EMPTY_REPORTS;
  const batches = hub?.benchmarkBatches ?? EMPTY_BATCHES;
  const benchmarkLock = hub?.benchmarkLock;
  const isBenchmarkLocked = Boolean(benchmarkLock?.isLocked);

  const displayBatchTitle = useCallback(
    (batchLabel: string): string => {
      if (batchLabel === 'official_pt1') return t('home.paperPT1');
      if (batchLabel === 'official_pt2') return t('home.paperPT2');
      if (batchLabel === 'official_pt3') return t('home.paperPT3');
      if (batchLabel.includes('1_2x')) return t('bm.paperExam1');
      if (batchLabel.includes('1_35x')) return t('bm.paperExam2');
      if (batchLabel.includes('1_5x')) return t('bm.paperExam3');
      return batchLabel;
    },
    [t]
  );

  const displayTierLabel = useCallback(
    (b: CustomBatchOption): string => {
      if (b.poolType === 'official_calibration') return t('bm.tierOfficial');
      if (b.batchLabel.includes('1_2x')) return t('bm.tierStandard');
      if (
        b.batchLabel.includes('1_5x') ||
        b.batchLabel.includes('2026-11-23') ||
        b.batchLabel.includes('b11') ||
        b.batchLabel.includes('b12')
      ) {
        return t('bm.tierHard');
      }
      return t('bm.tierTimed');
    },
    [t]
  );

  const { unseenBatches, completedBatches } = useMemo(() => {
    const unseenBatches: CustomBatchOption[] = [];
    const completedBatches: { batch: CustomBatchOption; count: number; latestReport: BenchmarkReportRecord }[] = [];
    for (const batch of batches) {
      const title = displayBatchTitle(batch.batchLabel);
      let count = 0;
      let latestReport: BenchmarkReportRecord | undefined;
      for (const report of reports) {
        if ((report.batchId && report.batchId === batch.batchId) ||
            report.batchLabel === batch.batchLabel || report.batchLabel === title) {
          latestReport ??= report;
          count++;
        }
      }
      if (latestReport) completedBatches.push({ batch, count, latestReport });
      else unseenBatches.push(batch);
    }
    return { unseenBatches, completedBatches };
  }, [batches, reports, displayBatchTitle]);

  const handleToggleAdminUnlock = async (unlock: boolean) => {
    setUnlockBusy(true);
    setLaunchError('');
    try {
      const res = await api.setAdminBenchmarkUnlock(undefined, unlock);
      setHub((prev) => (prev ? { ...prev, benchmarkLock: res.benchmarkLock } : prev));
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : t('bm.unlockError'));
    } finally {
      setUnlockBusy(false);
    }
  };

  const activeReport: BenchmarkReportRecord | null = useMemo(() => {
    if (reports.length === 0) return null;
    return reports.find((r) => r.sessionId === selectedSessionId) || reports[0];
  }, [reports, selectedSessionId]);

  const previousReport: BenchmarkReportRecord | null = useMemo(() => {
    if (!activeReport) return null;
    const idx = reports.findIndex((r) => r.sessionId === activeReport.sessionId);
    if (idx < 0 || idx + 1 >= reports.length) return null;
    return reports[idx + 1];
  }, [reports, activeReport]);

  const evaluatedActive = useMemo(() => {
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

  const verdict = useMemo(
    () => (evaluatedActive ? buildParentVerdict(evaluatedActive) : null),
    [evaluatedActive]
  );

  const runAnalysis = useCallback(async (sessionId: string, force = false) => {
    setAnalyzingId(sessionId);
    setAnalyzeError('');
    try {
      const res = await api.analyzeBenchmarkReport(sessionId, force);
      setHub((prev) =>
        prev
          ? {
              ...prev,
              reports: prev.reports.map((r) => (r.sessionId === sessionId ? res.report : r)),
            }
          : prev
      );
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'Unable to generate AI coaching brief.');
    } finally {
      setAnalyzingId((curr) => (curr === sessionId ? null : curr));
    }
  }, []);

  // A failed request leaves the manual refresh available, without rerunning the effect in a loop.
  const autoAnalyzedSessions = useRef(new Set<string>());
  useEffect(() => {
    if (!activeReport || activeReport.aiCoaching || autoAnalyzedSessions.current.has(activeReport.sessionId)) return;
    autoAnalyzedSessions.current.add(activeReport.sessionId);
    void runAnalysis(activeReport.sessionId, false);
  }, [activeReport, runAnalysis]);

  useEffect(() => {
    setShowAllAboveCutoff(false);
  }, [activeReport?.sessionId, genderFilter]);

  const handleConfirmStart = async () => {
    if (!pendingBatch || launching) return;
    setLaunching(true);
    setLaunchError('');
    try {
      const res = await createSession({
        mode: 'benchmark_exam',
        batchId: pendingBatch.batchId,
        timeMultiplier: 1,
      });
      setPendingBatch(null);
      onOpenSession(res.sessionId, true);
    } catch (err) {
      const activeId = (err as { activeSessionId?: string })?.activeSessionId;
      if (activeId) {
        setPendingBatch(null);
        onOpenSession(activeId, true);
        return;
      }
      setLaunchError(err instanceof Error ? err.message : t('home.unableStartSession'));
      setLaunching(false);
      setPendingBatch(null);
    }
  };

  const bandLabel = (band: NswPerformanceBand): string => {
    if (band === 'top_10') return t('bench.bandTop10');
    if (band === 'next_15') return t('bench.bandNext15');
    if (band === 'next_25') return t('bench.bandNext25');
    return t('bench.bandLowest50');
  };

  const header = (
    <header className="space-y-1.5">
      <h1 className="font-serif-display font-normal text-[32px] leading-[38px] sm:text-[44px] sm:leading-[50px] tracking-[-0.01em] text-ink">
        {t('bm.title')}
      </h1>
      <p className="text-[14px] text-ink-soft max-w-2xl leading-relaxed">
        {t('bm.subtitle')}
      </p>
    </header>
  );

  if (loading && !hub) {
    return (
      <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-10 max-w-[1240px] mx-auto text-ink">
        {header}
        <SkeletonRegion label={t('bm.loading')} className="space-y-10">
          <section className="space-y-3">
            <h2 className="font-sans-display font-semibold text-[18px] tracking-[-0.015em] text-ink">
              {t('bm.sitExamTitle')}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1].map((card) => (
                <div
                  key={card}
                  className="p-5 rounded-[16px] bg-canvas border border-line flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Skeleton className="h-[20px] w-16 rounded-full" />
                      <Skeleton className="h-[20px] w-20 rounded-full" />
                    </div>
                    <Skeleton className="h-[20px] w-2/3" />
                    <Skeleton className="h-[12px] w-full" />
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-line">
                    <Skeleton className="h-[14px] w-28" />
                    <Skeleton className="h-[32px] w-32 rounded-[10px]" />
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="space-y-5">
            <h2 className="font-sans-display font-semibold text-[18px] tracking-[-0.015em] text-ink">
              {t('bm.savedReportsTitle')}
            </h2>
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2].map((pill) => (
                <Skeleton key={pill} className="h-[54px] w-40 rounded-[12px]" />
              ))}
            </div>
            <Skeleton className="h-[260px] w-full rounded-[16px]" />
          </section>
        </SkeletonRegion>
      </main>
    );
  }

  const aboveCutoffSchools = evaluatedActive
    ? evaluatedActive.schools.filter((s) => s.deltaFromFirstRound >= 0)
    : [];
  const onLineAndReserveSchools = evaluatedActive
    ? evaluatedActive.schools.filter(
        (s) =>
          s.deltaFromFirstRound < 0 &&
          (s.status === 'borderline_offer' || s.status === 'reserve_range')
      )
    : [];
  const reachSchools = evaluatedActive
    ? evaluatedActive.schools.filter((s) => s.status === 'reach').slice(0, 3)
    : [];
  const visibleAboveSchools = showAllAboveCutoff
    ? aboveCutoffSchools
    : aboveCutoffSchools.slice(0, 6);

  const scoreDelta =
    activeReport && previousReport
      ? Number((activeReport.scaledScore120 - previousReport.scaledScore120).toFixed(1))
      : null;

  return (
    <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-10 max-w-[1240px] mx-auto text-ink">
      {/* Locked Official Benchmark Confirmation Modal */}
      <ConfirmDialog
        open={pendingBatch !== null}
        eyebrow={t('bm.modalEyebrow')}
        title={pendingBatch ? displayBatchTitle(pendingBatch.batchLabel) : undefined}
        busy={launching}
        confirmIcon={<Play className="w-3.5 h-3.5 fill-current" />}
        confirmLabel={launching ? t('home.modalStarting') : t('bm.confirmStart')}
        cancelLabel={t('home.modalCancel')}
        onClose={() => setPendingBatch(null)}
        onConfirm={handleConfirmStart}
      >
        {pendingBatch && (
          <>
            <dl className="grid grid-cols-2 gap-3 p-4 rounded-[12px] bg-canvas border border-line text-xs">
              <div>
                <dt className="text-ink-muted">{t('home.modalQuestions')}</dt>
                <dd className="mt-1 font-sans-display font-semibold text-sm text-ink">
                  {t('bm.fullPaperSummary', { count: pendingBatch.total })}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{t('home.modalTimeAllowed')}</dt>
                <dd className="mt-1 font-sans-display font-semibold text-sm text-ink">
                  {t('bm.lockedTimeLabel')}
                </dd>
              </div>
            </dl>

            <div className="p-3.5 rounded-[12px] bg-shell border border-line-strong text-xs text-ink flex items-start gap-2.5 leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t('bm.lockedWarning')}</span>
            </div>
          </>
        )}
      </ConfirmDialog>

      {header}

      {error && <StatusBanner size="md">{error}</StatusBanner>}

      {/* Benchmark Unlock Progress Bar (active after completing at least one benchmark) */}
      {benchmarkLock && benchmarkLock.lastBenchmarkCompletedAtIso && benchmarkLock.requiredCorrect > 0 && (
        <section
          aria-label={t('bm.lockSectionAria')}
          className={`rounded-[16px] border p-5 space-y-3.5 ${
            benchmarkLock.isLocked
              ? 'bg-canvas border-line'
              : 'bg-select/70 border-line'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {benchmarkLock.isLocked ? (
                <Lock className="w-4 h-4 text-ink shrink-0 mt-0.5" />
              ) : (
                <Unlock className="w-4 h-4 text-mastered-text shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 min-w-0">
                <div className="font-sans-display font-semibold text-sm text-ink tabular-nums">
                  {benchmarkLock.isLocked
                    ? t('bm.lockProgressTitle', {
                        earned: benchmarkLock.earnedCorrect,
                        required: benchmarkLock.requiredCorrect,
                      })
                    : benchmarkLock.adminUnlocked
                      ? t('bm.lockAdminUnlockedTitle')
                      : t('bm.lockUnlockedTitle', {
                          earned: benchmarkLock.earnedCorrect,
                          required: benchmarkLock.requiredCorrect,
                        })}
                </div>
                <p className="text-xs text-ink-soft leading-relaxed">
                  {benchmarkLock.isLocked
                    ? t('bm.lockProgressDesc', { remaining: benchmarkLock.remainingCorrect })
                    : benchmarkLock.adminUnlocked
                      ? t('bm.lockAdminUnlockedDesc')
                      : t('bm.lockUnlockedDesc')}
                </p>
              </div>
            </div>

            {isAdmin && (
              <div className="shrink-0">
                {benchmarkLock.isLocked ? (
                  <button
                    type="button"
                    disabled={unlockBusy}
                    onClick={() => handleToggleAdminUnlock(true)}
                    className="px-3.5 py-1.5 rounded-[10px] border border-ink bg-white hover:bg-select text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer transition-tactile disabled:opacity-50 whitespace-nowrap"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>{unlockBusy ? t('cfg.saving') : t('bm.adminUnlockBtn')}</span>
                  </button>
                ) : benchmarkLock.adminUnlocked && benchmarkLock.remainingCorrect > 0 ? (
                  <button
                    type="button"
                    disabled={unlockBusy}
                    onClick={() => handleToggleAdminUnlock(false)}
                    className="px-3 py-1.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink-soft inline-flex items-center gap-1.5 cursor-pointer transition-tactile disabled:opacity-50 whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{unlockBusy ? t('cfg.saving') : t('bm.adminRelockBtn')}</span>
                  </button>
                ) : null}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div
              role="progressbar"
              aria-label={t('bm.lockSectionAria')}
              aria-valuemin={0}
              aria-valuemax={benchmarkLock.requiredCorrect}
              aria-valuenow={Math.min(benchmarkLock.earnedCorrect, benchmarkLock.requiredCorrect)}
              className="h-2.5 w-full rounded-full bg-line overflow-hidden"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                  benchmarkLock.isLocked ? 'bg-ink' : 'bg-mastered-text'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((benchmarkLock.earnedCorrect / Math.max(1, benchmarkLock.requiredCorrect)) * 100)
                  )}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-ink-muted tabular-nums">
              <span>
                {t('bm.lockSinceDate', { date: formatDate(benchmarkLock.lastBenchmarkCompletedAtIso) })}
              </span>
              <span>
                {Math.min(benchmarkLock.earnedCorrect, benchmarkLock.requiredCorrect)} / {benchmarkLock.requiredCorrect}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Section 1: Available Unseen Official & Holdout Benchmark Papers */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-sans-display font-semibold text-[18px] tracking-[-0.015em] text-ink">
            {t('bm.sitExamTitle')}
          </h2>
          <span className="text-xs text-ink-muted">{t('bm.sitExamSub')}</span>
        </div>

        {batches.length === 0 ? (
          <div className="p-5 rounded-[14px] bg-canvas border border-line text-sm text-ink-soft">
            {t('bm.noHoldoutBatches')}
          </div>
        ) : unseenBatches.length === 0 ? (
          <div className="p-5 rounded-[14px] bg-select/55 border border-line text-sm text-ink">
            {t('bm.allPapersCompleted')}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {unseenBatches.map((b, idx) => {
              const isOfficial = b.poolType === 'official_calibration';
              const tierLabel = displayTierLabel(b);
              return (
                <div
                  key={b.batchId}
                  className="p-5 rounded-[16px] bg-canvas border border-line flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                      <span className="font-medium text-mastered-text">
                        {isOfficial ? t('bm.officialPaperTag') : t('bm.paperBadge', { num: idx + 1 })}
                      </span>
                      <span className="font-medium text-ink-soft">{tierLabel}</span>
                    </div>
                    <h3 className="font-sans-display font-semibold text-[17px] text-ink">
                      {displayBatchTitle(b.batchLabel)}
                    </h3>
                    <p className="text-xs text-ink-soft leading-relaxed">
                      {t('bm.paperBreakdown', {
                        read: b.counts.READ,
                        math: b.counts.MATH,
                        think: b.counts.THINK,
                        writ: b.counts.WRIT,
                      })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line">
                    <div className="flex items-center gap-2 text-xs text-ink-soft tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-ink-muted" />
                      <span>{t('bm.lockedTimeShort')}</span>
                    </div>
                    <button
                      type="button"
                      disabled={isBenchmarkLocked}
                      onClick={() => setPendingBatch(b)}
                      className="px-4 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-tactile disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      {isBenchmarkLocked ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      )}
                      <span>{isBenchmarkLocked ? t('bm.lockedCta') : t('bm.startBenchmark')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 1b: Completed Benchmark Papers */}
      {completedBatches.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-sans-display font-semibold text-[18px] tracking-[-0.015em] text-ink">
              {t('bm.completedPapersTitle')}
            </h2>
            <span className="text-xs text-ink-muted tabular-nums">
              {t('bm.completedPapersCount', { count: completedBatches.length })}
            </span>
          </div>

          <div className="border-t border-b border-line divide-y divide-line">
            {completedBatches.map(({ batch: b, count, latestReport }) => {
              return (
                <div
                  key={b.batchId}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-mastered-text shrink-0" />
                      <span className="font-sans-display font-semibold text-sm text-ink">
                        {displayBatchTitle(b.batchLabel)}
                      </span>
                      <span className="text-xs text-ink-muted tabular-nums">
                        {t('bm.completedTimes', { count })}
                      </span>
                    </div>
                    <div className="pl-6 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-soft tabular-nums">
                      <span>{displayTierLabel(b)}</span>
                      {latestReport && (
                        <>
                          <span>{formatDate(latestReport.completedAtIso)}</span>
                          <span className="font-sans-display font-semibold text-ink">
                            {latestReport.scaledScore120.toFixed(1)} / 120
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pl-6 sm:pl-0 shrink-0">
                    {latestReport && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSessionId(latestReport.sessionId);
                          document.getElementById('saved-benchmark-reports')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="px-3 py-1.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-xs font-sans-display font-semibold text-ink cursor-pointer whitespace-nowrap transition-tactile"
                      >
                        {t('bm.viewReportBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBenchmarkLocked}
                      onClick={() => setPendingBatch(b)}
                      className="px-3 py-1.5 rounded-[10px] border border-line-strong bg-canvas hover:bg-shell text-xs font-sans-display font-semibold text-ink-soft hover:text-ink inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-tactile disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      {isBenchmarkLocked && <Lock className="w-3 h-3" />}
                      <span>{t('bm.resitPaperBtn')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 2 & 3: Saved Reports Archive + Official NSW Selective Report Card */}
      <section id="saved-benchmark-reports" className="space-y-5 scroll-mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-sans-display font-semibold text-[18px] tracking-[-0.015em] text-ink">
            {t('bm.savedReportsTitle')}
          </h2>
          <span className="text-xs text-ink-muted tabular-nums">
            {t('bm.savedReportsCount', { count: reports.length })}
          </span>
        </div>

        {reports.length === 0 ? (
          <div className="p-7 rounded-[16px] bg-canvas border border-line text-center space-y-2">
            <Award aria-hidden="true" className="w-7 h-7 text-ink-soft mx-auto" />
            <div className="font-sans-display font-semibold text-base text-ink">
              {t('bm.emptyReportsTitle')}
            </div>
            <p className="text-xs text-ink-soft max-w-md mx-auto leading-relaxed">
              {t('bm.emptyReportsDesc')}
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Saved Report Selector Pills */}
            <div className="flex flex-wrap gap-2">
              {reports.map((rep) => {
                const isSelected = activeReport?.sessionId === rep.sessionId;
                return (
                  <button
                    key={rep.sessionId}
                    type="button"
                    onClick={() => setSelectedSessionId(rep.sessionId)}
                    className={`px-3.5 py-2.5 rounded-[12px] border text-left transition-[background-color,border-color,color,transform,translate,scale] duration-150 ease-out active:scale-[0.98] cursor-pointer ${
                      isSelected
                        ? 'bg-ink border-ink text-white shadow-[0_2px_8px_rgba(31,30,29,0.14)]'
                        : 'bg-white border-line text-ink hover:border-line-strong'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-sans-display font-semibold tabular-nums">
                      <span>{displayBatchTitle(rep.batchLabel)}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[11px] ${
                          isSelected ? 'bg-white/15 text-white' : 'bg-mastered-bg text-mastered-text'
                        }`}
                      >
                        {rep.scaledScore120.toFixed(1)} / 120
                      </span>
                    </div>
                    <div
                      className={`mt-1 text-[11px] tabular-nums flex items-center gap-2 ${
                        isSelected ? 'text-white/80' : 'text-ink-muted'
                      }`}
                    >
                      <span>{formatDate(rep.completedAtIso)}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                          isSelected
                            ? 'bg-white/15 text-white'
                            : rep.writingStatus === 'graded'
                              ? 'bg-mastered-bg text-mastered-text'
                              : 'bg-shell text-ink'
                        }`}
                      >
                        {rep.writingStatus === 'graded'
                          ? t('bm.writGradedShort')
                          : t('bm.writPendingShort')}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Official NSW Selective Report Card */}
            {activeReport && evaluatedActive && verdict && (
              <article className="rounded-[18px] bg-white border border-line shadow-[0_2px_10px_rgba(31,30,29,0.04)] overflow-hidden">
                {/* Top Parent Verdict Hero */}
                <div className={`p-6 sm:p-7 border-b ${verdictHeroClass(verdict.tier)} space-y-5`}>
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-2 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft tabular-nums">
                        <span className="px-2.5 py-0.5 rounded-full bg-white/85 border border-line font-sans-display font-semibold text-mastered-text text-[11px]">
                          {t('bm.officialReportBadge')}
                        </span>
                        <span className="font-medium text-ink">{displayBatchTitle(activeReport.batchLabel)}</span>
                        <span className="text-ink-muted">{formatDate(activeReport.completedAtIso, true)}</span>
                        {activeReport.writingStatus === 'pending' && (
                          <span className="px-2.5 py-0.5 rounded-full bg-shell border border-line-strong text-ink font-sans-display font-semibold text-[11px]">
                            {t('bm.writingPendingPill')}
                          </span>
                        )}
                      </div>
                      <h3 className="font-serif-display font-normal text-[24px] sm:text-[28px] leading-[1.2] tracking-[-0.02em] text-ink">
                        {isZh ? verdict.headlineZh : verdict.headlineEn}
                      </h3>
                      <p className="text-[13px] text-ink-soft leading-relaxed">
                        {isZh ? verdict.sublineZh : verdict.sublineEn}
                      </p>
                    </div>

                    {/* Single /120 Score Block + Trend + Gender Filter */}
                    <div className="flex flex-col sm:items-end gap-3 shrink-0">
                      <div className="flex max-w-full flex-wrap items-baseline gap-x-2.5 gap-y-1.5 bg-white px-4 py-3 rounded-[14px] border border-line">
                        <span className="font-serif-display font-normal text-[40px] leading-none tracking-[-0.03em] text-ink tabular-nums">
                          {evaluatedActive.scaledScore120.toFixed(1)}
                        </span>
                        <div className="space-y-0.5 tabular-nums">
                          <div className="text-xs font-sans-display font-semibold text-ink-soft">
                            / 120 (±{evaluatedActive.uncertaintyHalfWidth120})
                          </div>
                          <div className="text-[11px] text-ink-muted">
                            {t('bm.rankCompact', {
                              rank: evaluatedActive.estimatedStateRank.toLocaleString(),
                              topPct: Math.max(0.1, 100 - evaluatedActive.estimatedPercentile).toFixed(1),
                            })}
                          </div>
                        </div>
                        {scoreDelta !== null && (
                          <span
                            className={`ml-1 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-sans-display font-semibold tabular-nums ${
                              scoreDelta >= 0
                                ? 'bg-mastered-bg text-mastered-text'
                                : 'bg-repair-bg text-repair-text'
                            }`}
                          >
                            {scoreDelta >= 0 ? (
                              <TrendingUp className="w-3 h-3" />
                            ) : (
                              <TrendingDown className="w-3 h-3" />
                            )}
                            {scoreDelta >= 0 ? `+${scoreDelta.toFixed(1)}` : scoreDelta.toFixed(1)}
                          </span>
                        )}
                      </div>

                      <SegmentedControl<ApplicantGenderFilter>
                        ariaLabel={t('bench.genderFilterLabel')}
                        className="bg-white/85 border-line"
                        segmentClassName="px-3 min-h-11"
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
                </div>

                <div className="p-5 sm:p-7 space-y-8">
                  {/* Official NSW 4-Section Performance Report (4-Band Bars + Accuracies + Unanswered) */}
                  <section className="space-y-3.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="font-sans-display font-semibold text-base text-ink">
                        {t('bm.sectionReportTitle')}
                      </h4>
                      <span className="text-xs text-ink-muted">{t('bm.sectionReportSub')}</span>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                      {(['READ', 'MATH', 'THINK', 'WRIT'] as SectionCode[]).map((sec) => {
                        const snap = activeReport.sections[sec];
                        const activeBandIdx = bandIndex(snap.band);
                        return (
                          <div
                            key={sec}
                            className="p-4 rounded-[14px] bg-canvas border border-line space-y-3 tabular-nums"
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

                            {/* Real DoE-style 4-Band Placement Bar */}
                            <div className="space-y-1">
                              <div className="grid grid-cols-4 gap-1.5">
                                {BAND_ORDER.map((b, i) => {
                                  const isHit = i === activeBandIdx;
                                  const isBelow = i < activeBandIdx;
                                  return (
                                    <div
                                      key={b}
                                      className={`h-2.5 rounded-full transition-colors ${
                                        isHit
                                          ? 'bg-ink'
                                          : isBelow
                                            ? 'bg-ink/25'
                                            : 'bg-line'
                                      }`}
                                    />
                                  );
                                })}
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
                  </section>

                  {/* Grouped School Placement Tiers (Compact Horizontal Bands — Zero Empty Voids) */}
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h4 className="font-sans-display font-semibold text-base text-ink">
                        {t('bm.schoolTiersTitle')}
                      </h4>
                      <span className="text-xs text-ink-muted">{t('bm.schoolTiersSub')}</span>
                    </div>

                    <div className="space-y-3.5">
                      {/* Tier 1: Above First-Round Cutoff (strictly delta >= 0) */}
                      <div className="p-4 rounded-[14px] bg-mastered-bg/50 border border-line space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-sans-display font-semibold text-mastered-text">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>{t('bm.tierAboveTitle')}</span>
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-white/90 border border-line text-[11px] font-sans-display font-semibold text-mastered-text tabular-nums">
                              {aboveCutoffSchools.length}
                            </span>
                          </div>
                          {aboveCutoffSchools.length > 6 && (
                            <button
                              type="button"
                              onClick={() => setShowAllAboveCutoff((v) => !v)}
                              className="px-2.5 py-1 rounded-full bg-white border border-line hover:bg-canvas text-[11px] font-sans-display font-semibold text-ink cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98]"
                            >
                              {showAllAboveCutoff
                                ? t('bm.showTopCount', { count: 6 })
                                : t('bm.showAllCount', { count: aboveCutoffSchools.length })}
                            </button>
                          )}
                        </div>
                        {aboveCutoffSchools.length === 0 ? (
                          <p className="text-xs text-ink-soft">{t('bm.tierOfferEmpty')}</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {visibleAboveSchools.map((s) => (
                              <div
                                key={s.school.id}
                                className="px-3.5 py-2.5 rounded-[10px] bg-white border border-stone flex items-center justify-between gap-2 text-xs tabular-nums"
                              >
                                <div className="min-w-0">
                                  <div className="font-sans-display font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
                                    {s.school.shortName}
                                  </div>
                                  <div className="text-[11px] text-ink-muted mt-0.5">
                                    {t('bm.schoolSpotsLine', {
                                      cutoff: s.firstRoundCutoff120.toFixed(1),
                                      gen: s.estimatedGeneralSpots,
                                    })}
                                  </div>
                                </div>
                                <span className="font-sans-display font-semibold text-mastered-text shrink-0">
                                  +{s.deltaFromFirstRound.toFixed(1)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Tier 2: On the Line & Reserve-List Range (strictly negative delta, warm amber) */}
                      {onLineAndReserveSchools.length > 0 && (
                        <div className="p-4 rounded-[14px] bg-canvas border border-line-strong space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-2">
                              <span className="text-xs font-sans-display font-semibold text-ink">
                                {t('bm.tierLineReserveTitle')}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-white/90 border border-line-strong text-[11px] font-sans-display font-semibold text-ink tabular-nums">
                                {onLineAndReserveSchools.length}
                              </span>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {onLineAndReserveSchools.map((s) => (
                              <div
                                key={s.school.id}
                                className="px-3.5 py-2.5 rounded-[10px] bg-white border border-line-strong flex items-center justify-between gap-2 text-xs tabular-nums"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-sans-display font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
                                      {s.school.shortName}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-shell text-ink text-[10px] font-medium shrink-0">
                                      {s.status === 'borderline_offer'
                                        ? t('bm.tagOnLine')
                                        : t('bm.tagReserve')}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-ink-muted mt-0.5">
                                    {t('bm.schoolReserveLine', {
                                      cutoff: s.firstRoundCutoff120.toFixed(1),
                                      reserve: s.reserveCutoff120.toFixed(1),
                                    })}
                                  </div>
                                </div>
                                <span className="font-sans-display font-semibold text-ink shrink-0">
                                  {s.deltaFromFirstRound.toFixed(1)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Tier 3: Next Reach Targets */}
                      {reachSchools.length > 0 && (
                        <div className="p-4 rounded-[14px] bg-canvas border border-line space-y-3">
                          <div className="inline-flex items-center gap-2">
                            <span className="text-xs font-sans-display font-semibold text-ink-soft">
                              {t('bm.tierReachTitle')}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-white border border-line text-[11px] font-sans-display font-semibold text-ink-soft tabular-nums">
                              {reachSchools.length}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {reachSchools.map((s) => (
                              <div
                                key={s.school.id}
                                className="px-3.5 py-2.5 rounded-[10px] bg-white border border-line flex items-center justify-between gap-2 text-xs tabular-nums"
                              >
                                <div className="min-w-0">
                                  <div className="font-sans-display font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
                                    {s.school.shortName}
                                  </div>
                                  <div className="text-[11px] text-ink-muted mt-0.5">
                                    {t('bm.schoolSpotsLine', {
                                      cutoff: s.firstRoundCutoff120.toFixed(1),
                                      gen: s.estimatedGeneralSpots,
                                    })}
                                  </div>
                                </div>
                                <span className="font-sans-display font-semibold text-ink-soft shrink-0">
                                  {s.deltaFromFirstRound.toFixed(1)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Hybrid AI Coaching Brief (Decisions 1 + Flash Lite + Deterministic Fallback) */}
                  <section className="p-5 rounded-[14px] bg-canvas border border-line space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-mastered-text shrink-0" />
                        <h4 className="font-sans-display font-semibold text-sm text-ink">
                          {t('bm.aiBriefTitle')}
                        </h4>
                        {activeReport.aiCoaching && (
                          <span className="px-2 py-0.5 rounded-full bg-white border border-line text-[10px] font-medium text-ink-muted">
                            {activeReport.aiCoaching.source === 'hybrid_gemini'
                              ? t('bm.aiBadgeHybrid')
                              : t('bm.aiBadgeFormula')}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={analyzingId === activeReport.sessionId}
                          onClick={() => runAnalysis(activeReport.sessionId, true)}
                          className="px-3 py-1.5 rounded-[8px] border border-line-strong bg-white hover:bg-shell text-xs font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98]"
                        >
                          {analyzingId === activeReport.sessionId ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>{t('bm.refreshCoaching')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenSession(activeReport.sessionId, false)}
                          className="px-3.5 py-1.5 rounded-[8px] bg-ink hover:bg-ink-hover text-white text-xs font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,transform,translate,scale] duration-150 ease-out active:scale-[0.98]"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>{t('bm.openQuestionReview')}</span>
                        </button>
                      </div>
                    </div>

                    {analyzeError && (
                      <p role="alert" className="text-xs text-repair-text">
                        {analyzeError}
                      </p>
                    )}

                    {analyzingId === activeReport.sessionId && !activeReport.aiCoaching ? (
                      <div className="flex items-center gap-2 text-xs text-ink-soft py-2">
                        <Loader2 className="w-4 h-4 animate-spin text-ink" />
                        <span>{t('bm.analyzingBrief')}</span>
                      </div>
                    ) : activeReport.aiCoaching ? (
                      <div className="space-y-4">
                        <p className="text-[13.5px] text-ink leading-relaxed">
                          {isZh
                            ? activeReport.aiCoaching.parentSummaryZh
                            : activeReport.aiCoaching.parentSummaryEn}
                        </p>

                        {activeReport.aiCoaching.rankedPriorities.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                            {activeReport.aiCoaching.rankedPriorities.map((p, idx) => (
                              <div
                                key={`${p.skillId}_${idx}`}
                                className="p-3 rounded-[10px] bg-white border border-line space-y-1"
                              >
                                <div className="text-[11px] font-sans-display font-semibold text-mastered-text">
                                  {t('bm.priorityNum', { num: idx + 1 })}
                                </div>
                                <div className="text-xs font-sans-display font-semibold text-ink">
                                  {p.label}
                                </div>
                                <p className="text-[11px] text-ink-soft leading-snug">
                                  {isZh ? p.reasonZh : p.reasonEn}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <div className="text-xs font-sans-display font-semibold text-ink-soft">
                            {t('bm.actionPlanTitle')}
                          </div>
                          <ul className="space-y-1.5 text-xs text-ink">
                            {(isZh
                              ? activeReport.aiCoaching.actionPlanZh
                              : activeReport.aiCoaching.actionPlanEn
                            ).map((step, i) => (
                              <li key={i} className="flex items-start gap-2 leading-relaxed">
                                <span className="w-4 h-4 rounded-full bg-ink text-white text-[10px] font-sans-display font-semibold inline-flex items-center justify-center shrink-0 mt-0.5">
                                  {i + 1}
                                </span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    ) : null}
                  </section>

                  <div className="flex items-start gap-2 text-[11px] text-ink-muted leading-relaxed">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{t('bench.disclaimer')}</span>
                  </div>
                </div>
              </article>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
