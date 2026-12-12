import { createSession } from '../sessionLaunch';
import { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  Play,
  Unlock,
} from 'lucide-react';
import { api, type CustomBatchOption } from '../api';
import { useCachedResource } from '../useCachedResource';
import { SegmentedControl } from './ui/SegmentedControl';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Skeleton, SkeletonRegion } from './ui/Skeleton';
import { StatusBanner } from './ui/StatusBanner';
import { useI18n } from '../i18n';
import { BenchmarkReportSummaryCard } from './BenchmarkReportSummaryCard';
import type { BenchmarkSitting } from '../../shared/contracts';
import { PAGE_MAIN_CLASS, PageHeader } from './ui/PageHeader';

interface BenchmarksViewProps {
  onOpenSession: (sessionId: string, isLocked?: boolean) => void;
  onNavigate: (url: string) => void;
  isAdmin?: boolean;
}

const EMPTY_REPORTS: BenchmarkSitting[] = [];
const EMPTY_BATCHES: CustomBatchOption[] = [];

export function BenchmarksView({ onOpenSession, onNavigate, isAdmin = false }: BenchmarksViewProps) {
  const { t, formatDate } = useI18n();
  const {
    data: hub,
    setData: setHub,
    loading,
    error: loadError,
  } = useCachedResource('benchmarks', {
    fallbackError: 'Unable to load benchmark hub.',
  });
  const [launchError, setLaunchError] = useState('');
  const error = launchError || (hub ? '' : loadError);
  const [selectedSessionId, setSelectedSessionId] = useState(() => new URLSearchParams(window.location.search).get('report'));
  const [papers, setPapers] = useState(false);
  const [pendingBatch, setPendingBatch] = useState<CustomBatchOption | null>(null);
  const [launching, setLaunching] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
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
    const completedBatches: { batch: CustomBatchOption; count: number; latestReport: BenchmarkSitting }[] = [];
    for (const batch of batches) {
      const title = displayBatchTitle(batch.batchLabel);
      let count = 0;
      let latestReport: BenchmarkSitting | undefined;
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

  const header = (
    <PageHeader title={t('bm.title')} subtitle={reports.length ? undefined : t('bm.subtitle')}>
      {reports.length > 0 && (
        <SegmentedControl
          ariaLabel={t('bm.title')}
          value={papers ? 'papers' : 'reports'}
          onChange={v => setPapers(v === 'papers')}
          options={[{ value: 'reports', label: t('bm.reportsTab') }, { value: 'papers', label: t('bm.papersTab') }]}
        />
      )}
    </PageHeader>
  );

  if (loading && !hub) {
    return (
      <main className={`${PAGE_MAIN_CLASS} space-y-6`}>
        {header}
        <SkeletonRegion label={t('bm.loading')} className="space-y-8">
          <section className="space-y-3">
            <h2 className="font-sans-display font-semibold text-[18px] tracking-[-0.015em] text-ink">
              {t('bm.sitExamTitle')}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1].map((card) => (
                <div
                  key={card}
                  className="p-5 rounded-[20px] bg-white border border-line flex flex-col justify-between gap-4"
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
            <Skeleton className="h-[260px] w-full rounded-[20px]" />
          </section>
        </SkeletonRegion>
      </main>
    );
  }

  return (
    <main className={`${PAGE_MAIN_CLASS} space-y-6`}>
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
            <dl className="grid grid-cols-2 gap-3 p-4 rounded-[12px] bg-canvas border border-line text-sm">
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

            <div className="p-3.5 rounded-[12px] bg-shell border border-line-strong text-sm text-ink flex items-start gap-2.5 leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t('bm.lockedWarning')}</span>
            </div>
          </>
        )}
      </ConfirmDialog>

      {header}

      {error && <StatusBanner size="md">{error}</StatusBanner>}

      {reports.length > 0 && !papers ? (
        <BenchmarkReportSummaryCard
          reports={reports}
          selectedId={selectedSessionId}
          onSelect={setSelectedSessionId}
          paperName={displayBatchTitle}
          onOpenSession={id => onNavigate(`/session/${encodeURIComponent(id)}?view=questions`)}
        />
      ) : <>
      {/* Benchmark Unlock Progress Bar (active after completing at least one benchmark) */}
      {benchmarkLock && benchmarkLock.lastBenchmarkCompletedAtIso && benchmarkLock.requiredCorrect > 0 && (
        <section
          aria-label={t('bm.lockSectionAria')}
          className={`rounded-[20px] border p-5 space-y-3.5 ${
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
                <p className="text-sm text-ink-soft leading-relaxed">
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
                    className="px-3.5 py-1.5 rounded-[10px] border border-ink bg-white hover:bg-select text-sm font-sans-display font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer transition-tactile disabled:opacity-50 whitespace-nowrap"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>{unlockBusy ? t('cfg.saving') : t('bm.adminUnlockBtn')}</span>
                  </button>
                ) : benchmarkLock.adminUnlocked && benchmarkLock.remainingCorrect > 0 ? (
                  <button
                    type="button"
                    disabled={unlockBusy}
                    onClick={() => handleToggleAdminUnlock(false)}
                    className="min-h-11 px-3 py-1.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-sm font-sans-display font-semibold text-ink-soft inline-flex items-center gap-1.5 cursor-pointer transition-tactile disabled:opacity-50 whitespace-nowrap"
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
            <div className="flex items-center justify-between text-[13px] text-ink-muted tabular-nums">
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
        <div className="space-y-1">
          <h2 className="font-sans-display font-semibold text-[20px] tracking-[-0.015em] text-ink">
            {t('bm.sitExamTitle')}
          </h2>
          <span className="block text-[15px] text-ink-soft">{t('bm.sitExamSub')}</span>
        </div>

        {batches.length === 0 ? (
          <div className="p-5 rounded-[14px] bg-white border border-line text-[15px] text-ink-soft">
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
                  className="p-5 rounded-[20px] bg-white border border-line flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-muted">
                      <span className="font-medium text-mastered-text">
                        {isOfficial ? t('bm.officialPaperTag') : t('bm.paperBadge', { num: idx + 1 })}
                      </span>
                      <span className="font-medium text-ink-soft">{tierLabel}</span>
                    </div>
                    <h3 className="font-sans-display font-semibold text-[17px] text-ink">
                      {displayBatchTitle(b.batchLabel)}
                    </h3>
                    <p className="text-sm text-ink-soft leading-relaxed">
                      {t('bm.paperBreakdown', {
                        read: b.counts.READ,
                        math: b.counts.MATH,
                        think: b.counts.THINK,
                        writ: b.counts.WRIT,
                      })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line">
                    <div className="flex items-center gap-2 text-sm text-ink-soft tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-ink-muted" />
                      <span>{t('bm.lockedTimeShort')}</span>
                    </div>
                    <button
                      type="button"
                      disabled={isBenchmarkLocked}
                      onClick={() => setPendingBatch(b)}
                      className="min-h-11 px-4 py-2 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-tactile disabled:opacity-45 disabled:cursor-not-allowed"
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
            <span className="text-sm text-ink-muted tabular-nums">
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
                      <span className="text-sm text-ink-muted tabular-nums">
                        {t('bm.completedTimes', { count })}
                      </span>
                    </div>
                    <div className="pl-6 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-ink-soft tabular-nums">
                      <span>{displayTierLabel(b)}</span>
                      {latestReport && (
                        <>
                          <span>{formatDate(latestReport.completedAtIso)}</span>
                          <span className="font-sans-display font-semibold text-ink">
                            {latestReport.writingStatus === 'graded' ? `${latestReport.scaledScore120.toFixed(1)} / 120` : t('bm.writPendingShort')}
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
                          setPapers(false);
                          window.scrollTo({ top: 0 });
                        }}
                        className="min-h-11 px-3 py-1.5 rounded-[10px] border border-line-strong bg-white hover:bg-canvas text-sm font-sans-display font-semibold text-ink cursor-pointer whitespace-nowrap transition-tactile"
                      >
                        {t('bm.viewReportBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBenchmarkLocked}
                      onClick={() => setPendingBatch(b)}
                      className="min-h-11 px-3 py-1.5 rounded-[10px] border border-line-strong bg-canvas hover:bg-shell text-sm font-sans-display font-semibold text-ink-soft hover:text-ink inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-tactile disabled:opacity-45 disabled:cursor-not-allowed"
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

      </>}
    </main>
  );
}
