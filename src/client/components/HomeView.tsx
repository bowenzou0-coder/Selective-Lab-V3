import { createSession, warmSessionPlayer } from '../sessionLaunch';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Play, RotateCcw, Shield } from 'lucide-react';
import { api, peekCachedResource, type DashboardResponse } from '../api';
import { getLocalizedSectionMixParts, useI18n } from '../i18n';
import { sessionDisplayTitle } from '../i18n/sessionLabels';
import type { DifficultyCalibrationTier, DifficultyPreset, SectionCode } from '../../shared/contracts';
import { SectionThumbnail } from './StudioIllustrations';
import { TabList, tabIds, useTabsBaseId } from './ui/Tabs';
import { UsageMeter, type UsageSegment } from './ui/UsageMeter';
import { SECTION_ORDER, SECTION_TONE, skillSection } from '../sectionTheme';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Skeleton, SkeletonRegion } from './ui/Skeleton';
import { StatusBanner } from './ui/StatusBanner';
import type { PendingLaunchSpec } from './home/launchSpec';
import { MockSimulatorCard } from './home/MockSimulatorCard';
import {
  buildDrillLaunchSpec,
  DrillControls,
  drillCountsFrom,
  PracticeDrillsList,
  type DrillCounts,
  type SectionDrill,
} from './home/PracticeDrillsList';

interface HomeViewProps {
  onOpenSession: (sessionId: string, isLocked?: boolean) => void;
  onNavigate: (path: string) => void;
  onOnboardingEligible?: (shouldShow: boolean) => void;
}

/** Cached dashboard safe to paint at once (an active session always redirects instead). */
function readCachedDashboard(): DashboardResponse | null {
  const cached = peekCachedResource('dashboard');
  return cached && !cached.activeSession ? cached : null;
}

function getGreetingKey(): 'home.greetMorning' | 'home.greetAfternoon' | 'home.greetEvening' {
  const hour = new Date().getHours();
  if (hour < 12) return 'home.greetMorning';
  if (hour < 17) return 'home.greetAfternoon';
  return 'home.greetEvening';
}

function inferSessionThumbKind(title?: string, mode?: string): SectionCode | 'DAILY' | 'MOCK' {
  const t = `${title || ''} ${mode || ''}`.toLowerCase();
  if (t.includes('writing') || t.includes('writ')) return 'WRIT';
  if (t.includes('pt1') || t.includes('pt2') || t.includes('pt3') || t.includes('mock') || t.includes('benchmark')) {
    return 'MOCK';
  }
  if (t.includes('math')) return 'MATH';
  if (t.includes('think')) return 'THINK';
  if (t.includes('read')) return 'READ';
  return 'DAILY';
}

/** Tab panel that stays mounted but hidden, so the taller panel sets the height for both. */
function HomePanel({ baseId, id, active, children }: { baseId: string; id: string; active: boolean; children: ReactNode }) {
  const ids = tabIds(baseId, id);
  return (
    <div
      role="tabpanel"
      id={ids.panel}
      aria-labelledby={ids.tab}
      aria-hidden={!active}
      inert={!active}
      className={`[grid-area:1/1] min-w-0 ${active ? '' : 'invisible'}`}
    >
      {children}
    </div>
  );
}

export function HomeView({ onOpenSession, onNavigate, onOnboardingEligible }: HomeViewProps) {
  const { t, isZh, sectionShortLabel, skillName, formatDate } = useI18n();
  const [initialDashboard] = useState(readCachedDashboard);
  const [data, setData] = useState<DashboardResponse | null>(initialDashboard);
  const [loading, setLoading] = useState(initialDashboard === null);
  const [launching, setLaunching] = useState<string | null>(null);
  const [pendingLaunch, setPendingLaunch] = useState<PendingLaunchSpec | null>(null);
  const [error, setError] = useState('');

  // Flexible Practice Drill counts per section (default 10), blended difficulty preset, and Coach Mode toggle
  const [drillCounts, setDrillCounts] = useState<DrillCounts>(() => drillCountsFrom(initialDashboard));
  const [drillDifficulty, setDrillDifficulty] = useState<DifficultyPreset>('medium');
  const [drillCoachMode, setDrillCoachMode] = useState(false);
  const [homeTab, setHomeTab] = useState<'drills' | 'mock'>('drills');
  const tabsBaseId = useTabsBaseId();
  const userTouchedDifficultyRef = useRef(false);

  const drillDefaultRef = useRef(initialDashboard?.sectionDrillQuestionCount);

  useEffect(() => {
    let active = true;
    api
      .getDashboard()
      .then((res) => {
        if (!active) return;
        if (res.activeSession) {
          onOpenSession(res.activeSession.sessionId, true);
          return;
        }
        setData(res);
        // Keep the learner's drill-count edits unless the configured default actually changed.
        if (res.sectionDrillQuestionCount && drillDefaultRef.current !== res.sectionDrillQuestionCount) {
          drillDefaultRef.current = res.sectionDrillQuestionCount;
          setDrillCounts(drillCountsFrom(res));
        }
        // Align default drill difficulty with today's calibrated tier unless the learner picked one manually.
        if (!userTouchedDifficultyRef.current && res.dailyFocusPlan?.sectionDifficulty) {
          const recSec = res.dailyFocusPlan.recommendedSection || 'MATH';
          const preset = res.dailyFocusPlan.sectionDifficulty[recSec]?.recommendedPreset;
          if (preset) setDrillDifficulty(preset);
        }
        setError('');
        if (res.shouldShowOnboarding) {
          onOnboardingEligible?.(true);
        }
      })
      .catch((err) => {
        // A background revalidation failure keeps the cached dashboard on screen.
        if (active && !initialDashboard) setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onOpenSession, onOnboardingEligible, initialDashboard]);


  const launch = async (
    key: string,
    payload: Parameters<typeof createSession>[0]
  ) => {
    setLaunching(key);
    setError('');
    try {
      const res = await createSession(payload);
      setPendingLaunch(null);
      onOpenSession(res.sessionId, true);
    } catch (err) {
      const activeId = (err as { activeSessionId?: string })?.activeSessionId;
      if (activeId) {
        setPendingLaunch(null);
        onOpenSession(activeId, true);
        return;
      }
      setError(err instanceof Error ? err.message : t('home.unableStartSession'));
      setLaunching(null);
      setPendingLaunch(null);
    }
  };


  // Today's planned mix summary (from Gemini Decisions 1 Auto-Calibrate or manual config)
  const dailyLimits = data?.dailyLimits ?? { READ: 2, MATH: 3, THINK: 3, WRIT: 0 };
  const dailyTotalQuestions =
    (dailyLimits.READ || 0) +
    (dailyLimits.MATH || 0) +
    (dailyLimits.THINK || 0) +
    (dailyLimits.WRIT || 0);

  const dailyMixSummaryParts = getLocalizedSectionMixParts(dailyLimits, sectionShortLabel);

  // 1-click instant start for everyday Today's Practice & Section Drills (no extra modal friction);
  // full timed mocks & benchmarks still use the confirmation dialog.
  const requestDailyLaunch = () => {
    void launch('daily', { mode: 'daily_adaptive' });
  };

  const requestDrillLaunch = (drill: SectionDrill) => {
    const spec = buildDrillLaunchSpec(drill, drillCounts, data, t, isZh, drillDifficulty, drillCoachMode);
    if (drill.code === 'WRIT') {
      setPendingLaunch(spec);
      return;
    }
    void launch(spec.key, spec.payload);
  };

  const tierLabel = (tier: DifficultyCalibrationTier): string => {
    if (tier === 'confidence_rebuild') return t('home.calRebuild');
    if (tier === 'consolidate') return t('home.calConsolidate');
    if (tier === 'progressive_overload') return t('home.calStepUp');
    if (tier === 'selective_peak') return t('home.calPeak');
    return t('home.calBalanced');
  };

  const focusPlan = data?.dailyFocusPlan;
  const todayMinutes = data?.todayMinutes ?? 0;
  const dailyGoalMinutes = data?.dailyGoalMinutes ?? 25;
  const streakDays = data?.streakDays ?? 0;
  const streakShields = data?.streakShieldAvailable ?? 0;
  const todayDone = data?.todaySlotsAttempted ?? 0;
  const dailyTargetQs = Math.max(1, dailyTotalQuestions);
  const dailyComplete = todayDone >= dailyTargetQs && dailyTotalQuestions > 0;
  const remainingTodayQs = Math.max(0, dailyTargetQs - todayDone);

  const weekActivity = data?.weekActivity && data.weekActivity.length === 7 ? data.weekActivity : null;
  const secondsBySection = data?.todaySecondsBySection;
  // Under a minute reads "<1 min" so short sections never add up past the headline.
  const minuteLabel = (sec: number) =>
    sec > 0 && sec < 60 ? t('home.underMinute') : t('home.minShort', { min: Math.round(sec / 60) });
  const minuteSegments: UsageSegment[] = secondsBySection
    ? [
        ...SECTION_ORDER.map((sec) => ({
          key: sec,
          value: secondsBySection[sec] ?? 0,
          swatch: SECTION_TONE[sec].fill,
          label: sectionShortLabel(sec),
          display: minuteLabel(secondsBySection[sec] ?? 0),
        })),
        {
          key: 'MIXED',
          value: secondsBySection.MIXED ?? 0,
          swatch: 'bg-ink',
          label: t('home.mixedSets'),
          display: minuteLabel(secondsBySection.MIXED ?? 0),
        },
      ]
    : [{ key: 'all', value: todayMinutes * 60, swatch: 'bg-ink', label: t('home.practisedToday'), display: t('home.minShort', { min: todayMinutes }) }];
  const spentSeconds = minuteSegments.reduce((acc, seg) => acc + seg.value, 0);
  const paceSummary = (() => {
    const cal = focusPlan?.sectionDifficulty;
    if (!cal) return '';
    const tiers = (['READ', 'MATH', 'THINK'] as const)
      .map((sec) => (cal[sec] ? { sec, tier: cal[sec]!.tier } : null))
      .filter((x): x is { sec: 'READ' | 'MATH' | 'THINK'; tier: DifficultyCalibrationTier } => x !== null);
    if (tiers.length === 0) return '';
    if (tiers.every((x) => x.tier === tiers[0].tier)) return t('home.paceAll', { pace: tierLabel(tiers[0].tier) });
    return tiers.map((x) => `${sectionShortLabel(x.sec)}: ${tierLabel(x.tier)}`).join(isZh ? '；' : ', ');
  })();

  return (
    <main className="px-4 sm:px-8 lg:px-10 py-8 sm:py-10 space-y-10 max-w-[1240px] mx-auto">
      {error && <StatusBanner size="md">{error}</StatusBanner>}

      {/* Ready Confirmation Modal before starting a timed session */}
      <ConfirmDialog
        open={pendingLaunch !== null}
        eyebrow={t('home.modalEyebrow')}
        title={pendingLaunch?.title}
        busy={launching !== null}
        confirmIcon={<Play className="w-3.5 h-3.5 fill-current" />}
        confirmLabel={launching ? t('home.modalStarting') : t('home.modalConfirmStart')}
        cancelLabel={t('home.modalCancel')}
        onClose={() => setPendingLaunch(null)}
        onConfirm={() => {
          if (pendingLaunch) void launch(pendingLaunch.key, pendingLaunch.payload);
        }}
      >
        {pendingLaunch && (
          <>
            <dl className="grid grid-cols-2 gap-3 p-4 rounded-[12px] bg-canvas border border-line text-xs">
              <div>
                <dt className="text-ink-muted">{t('home.modalQuestions')}</dt>
                <dd className="mt-1 font-sans-display font-semibold text-sm text-ink">
                  {pendingLaunch.questionCountLabel}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">{t('home.modalTimeAllowed')}</dt>
                <dd className="mt-1 font-sans-display font-semibold text-sm text-ink">
                  {pendingLaunch.durationLabel}
                </dd>
              </div>
            </dl>

            <div className="p-3.5 rounded-[12px] bg-shell border border-line-strong text-xs text-ink flex items-start gap-2.5 leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{pendingLaunch.isUntimed ? t('home.modalWarnUntimed') : t('home.modalWarnTimed')}</span>
            </div>
          </>
        )}
      </ConfirmDialog>


      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-serif-display font-normal text-[32px] leading-[38px] sm:text-[44px] sm:leading-[50px] tracking-[-0.022em] text-ink">
            {t(getGreetingKey())}
          </h1>
          <p className="mt-2 text-[16px] text-ink-soft">{t('home.subtitle')}</p>
        </div>

        {data?.activeSession && (
          <button
            type="button"
            onClick={() => onOpenSession(data.activeSession!.sessionId, true)}
            className="min-h-11 px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-sm font-sans-display font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-tactile"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{t('home.resumeActive')}</span>
          </button>
        )}
      </header>

      {/* Today: the one hero card */}
      <section
        data-tour="hero-band"
        aria-label={t('home.todaysPractice')}
        className="@container rounded-[20px] bg-white border border-line px-5 pt-5 sm:px-7 sm:pt-7 overflow-hidden"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-sans-display font-semibold text-[20px] leading-[26px] tracking-[-0.01em] text-ink">
              {t('home.todaysPractice')}
            </h2>
            {loading ? (
              <Skeleton className="mt-2 h-[14px] w-[30ch] max-w-full" />
            ) : (
              <p className="mt-1 text-[14px] text-ink-soft">
                {dailyTotalQuestions > 0
                  ? t('home.todayPlanLine', {
                      total: dailyTotalQuestions,
                      mix: dailyMixSummaryParts.join(isZh ? '、' : ', '),
                    })
                  : t('home.todayPlanFallback')}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={launching !== null}
            onPointerEnter={warmSessionPlayer}
            onFocus={warmSessionPlayer}
            onClick={requestDailyLaunch}
            className="w-full sm:w-auto min-h-11 px-5 rounded-[10px] bg-ink hover:bg-ink-hover text-white text-[15px] font-sans-display font-semibold inline-flex items-center justify-center gap-2 transition-tactile disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{launching === 'daily' ? t('home.preparing') : t('home.startTodaysPractice')}</span>
          </button>
        </div>

        <div className="mt-7 grid grid-cols-2 @[600px]:grid-cols-3 gap-x-6 gap-y-6 items-start">
          <div className="col-span-2 @[600px]:col-span-1 min-w-0">
            <div className="font-sans-display font-semibold text-[52px] @[600px]:text-[64px] @[900px]:text-[80px] leading-[0.9] tracking-[-0.045em] text-ink tabular-nums">
              {loading ? <Skeleton className="h-[0.9em] w-[1.6ch]" /> : todayMinutes}
              <span className="ml-1 text-[22px] @[600px]:text-[30px] tracking-[-0.02em] text-ink-soft">{t('time.minuteUnit')}</span>
            </div>
            <p className="mt-2.5 text-[14px] text-ink-soft">{t('home.ofDailyGoal', { min: dailyGoalMinutes })}</p>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-end gap-x-3.5 gap-y-2">
              <div className="font-sans-display font-semibold text-[40px] @[600px]:text-[64px] @[900px]:text-[80px] leading-[0.9] tracking-[-0.045em] text-ink tabular-nums">
                {loading ? <Skeleton className="h-[0.9em] w-[1.2ch]" /> : streakDays}
                <span className="ml-1 text-[20px] @[600px]:text-[30px] tracking-[-0.02em] text-ink-soft">{t('time.dayUnit')}</span>
              </div>
              {weekActivity && (
                <div className="flex items-end gap-1 pb-[3px]">
                  {weekActivity.map((active, i) => (
                    <span
                      key={i}
                      aria-hidden="true"
                      className={`block w-2 h-7 rounded-full ${active ? 'bg-mastered' : 'bg-track'}`}
                    />
                  ))}
                  <span className="sr-only">{t('home.weekActivityA11y', { count: weekActivity.filter(Boolean).length })}</span>
                </div>
              )}
            </div>
            <p className="mt-2.5 text-[14px] text-ink-soft flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{t('home.studyStreak')}</span>
              {!loading && (streakShields > 0 || data?.streakShieldUsedRecently) && (
                <span title={t('home.streakShieldHint')} className="inline-flex items-center gap-1 text-[12.5px] text-ink-muted">
                  <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                  {data?.streakShieldUsedRecently ? t('home.shieldProtected') : t('home.shieldCount', { count: streakShields })}
                </span>
              )}
            </p>
          </div>

          <div className="min-w-0">
            <div className="font-sans-display font-semibold text-[40px] @[600px]:text-[64px] @[900px]:text-[80px] leading-[0.9] tracking-[-0.045em] text-ink tabular-nums">
              {loading ? <Skeleton className="h-[0.9em] w-[1.2ch]" /> : todayDone}
              <span className="ml-0.5 text-[20px] @[600px]:text-[30px] tracking-[-0.02em] text-ink-soft">/{dailyTargetQs}</span>
            </div>
            <p className="mt-2.5 text-[14px] text-ink-soft inline-flex items-center gap-1.5">
              {dailyComplete && <CheckCircle2 className="w-4 h-4 text-mastered-text shrink-0" aria-hidden="true" />}
              {dailyComplete ? t('home.questionsTodayDone') : t('home.questionsTodayLeft', { remaining: remainingTodayQs })}
            </p>
            {data && data.todaySlotsAttempted > 0 && (
              <p className="mt-0.5 text-[13px] text-ink-muted tabular-nums">
                {t('home.todayAccuracy', { correct: data.todaySlotsCorrect, attempted: data.todaySlotsAttempted })}
              </p>
            )}
          </div>
        </div>

        <UsageMeter
          className="mt-7"
          ariaLabel={t('home.minutesTodayAria')}
          segments={minuteSegments}
          total={Math.max(dailyGoalMinutes * 60, spentSeconds)}
          remainder={{
            label: t('home.leftToday'),
            display: t('home.minShort', { min: Math.max(0, dailyGoalMinutes - todayMinutes) }),
            value: Math.max(0, dailyGoalMinutes * 60 - spentSeconds),
          }}
        />

        {focusPlan && focusPlan.focusSkillIds.length > 0 ? (
          <div className="mt-6 -mx-5 sm:-mx-7 px-5 sm:px-7 py-4 border-t border-line flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px]">
            <h3 className="font-sans-display font-semibold text-ink">{t('home.focusTitle')}</h3>
            {focusPlan.focusSkillIds.map((skillId) => {
              const sec = skillSection(skillId);
              return (
                <span key={skillId} className="inline-flex items-center gap-2 font-medium text-ink">
                  <span aria-hidden="true" className={`h-2 w-2 rounded-full shrink-0 ${sec ? SECTION_TONE[sec].fill : 'bg-seen'}`} />
                  {skillName(skillId)}
                </span>
              );
            })}
            {paceSummary && <span className="sm:ml-auto text-ink-soft">{paceSummary}</span>}
          </div>
        ) : (
          <div className="h-6" aria-hidden="true" />
        )}
      </section>

      {/* Practice drills | Mock simulator */}
      <div className="space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-x-6 gap-y-2 lg:border-b lg:border-line">
          <div className="border-b border-line lg:border-b-0">
          <TabList
            variant="underline"
            baseId={tabsBaseId}
            ariaLabel={t('home.tabsAria')}
            value={homeTab}
            onValueChange={setHomeTab}
            items={[
              { id: 'drills', label: t('home.jumpDrills') },
              { id: 'mock', label: t('home.jumpMocks') },
            ]}
          />
          </div>
          <DrillControls
            difficulty={drillDifficulty}
            coachMode={drillCoachMode}
            showCoach={homeTab === 'drills'}
            onChangeDifficulty={(next) => {
              userTouchedDifficultyRef.current = true;
              setDrillDifficulty(next);
            }}
            onChangeCoachMode={setDrillCoachMode}
          />
        </div>

        {/* Both panels share one grid cell, so switching tabs never changes the card height. */}
        <div className="grid">
          <HomePanel baseId={tabsBaseId} id="drills" active={homeTab === 'drills'}>
            <PracticeDrillsList
              data={data}
              drillCounts={drillCounts}
              launching={launching}
              onChangeCount={(section, count) => setDrillCounts((prev) => ({ ...prev, [section]: count }))}
              onRequestDrill={requestDrillLaunch}
            />
          </HomePanel>
          <HomePanel baseId={tabsBaseId} id="mock" active={homeTab === 'mock'}>
            <MockSimulatorCard
              data={data}
              difficulty={drillDifficulty}
              launching={launching}
              onRequestLaunch={setPendingLaunch}
              onNavigate={onNavigate}
            />
          </HomePanel>
        </div>
      </div>

      {/* Recent sessions */}
      {loading && !data && (
        <SkeletonRegion label={t('app.loading')} className="space-y-4">
          <Skeleton className="h-[26px] w-48" />
          <div className="rounded-[20px] bg-white border border-line divide-y divide-line px-5">
            {[0, 1, 2].map((row) => (
              <div key={row} className="py-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <Skeleton className="w-[38px] h-[38px] rounded-[12px] shrink-0" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-[14px] w-1/2 max-w-[260px]" />
                    <Skeleton className="h-[12px] w-1/3 max-w-[180px]" />
                  </div>
                </div>
                <Skeleton className="h-[36px] w-20 rounded-[10px] shrink-0" />
              </div>
            ))}
          </div>
        </SkeletonRegion>
      )}
      {data && data.recentSessions.length > 0 && (
        <section id="recent-sessions" className="space-y-4 scroll-mt-6">
          <div className="flex items-end justify-between gap-3">
            <h2 className="font-sans-display font-semibold text-[24px] leading-[30px] tracking-[-0.015em] text-ink">
              {t('home.recentSessions')}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('/progress')}
              className="min-h-11 text-[14px] font-sans-display font-semibold text-ink-soft hover:text-ink underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              {t('home.viewFullProgress')}
            </button>
          </div>

          <ul className="rounded-[20px] bg-white border border-line divide-y divide-line px-5">
            {data.recentSessions.slice(0, 5).map((s) => (
              <li key={s.sessionId} className="py-3.5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <SectionThumbnail kind={s.sectionFilter ?? inferSessionThumbKind(s.title, s.mode)} />
                  <div className="min-w-0">
                    <div className="font-sans-display font-semibold text-[15px] text-ink truncate">
                      {sessionDisplayTitle(s, t)}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-ink-muted tabular-nums">
                      <span>{formatDate(s.startedAt)}</span>
                      <span className="text-ink-soft">
                        {s.status === 'submitted'
                          ? t('home.slotsCorrect', { correct: s.correctSlots, total: s.totalSlots })
                          : t('home.inProgress')}
                      </span>
                      {s.expiredAutoSubmitted && <span>{t('home.submittedAtDeadline')}</span>}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenSession(s.sessionId, s.status === 'in_progress')}
                  className="min-h-11 sm:min-h-9 px-3.5 text-[13.5px] font-sans-display font-semibold rounded-[10px] border border-line-strong bg-white hover:bg-shell text-ink cursor-pointer whitespace-nowrap shrink-0 transition-tactile"
                >
                  {s.status === 'submitted' ? t('home.review') : t('home.resume')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
