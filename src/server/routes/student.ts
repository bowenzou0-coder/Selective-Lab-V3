import type { Express } from 'express';
import { requireStudentOrAdmin, type AuthenticatedRequest } from '../auth.ts';
import { getOrCreateDailyFocusPlan } from '../geminiPlanner.ts';
import { resolveEffectiveLearningConfig, type SectionCode, type SessionRecord } from '../../shared/contracts.ts';
import type { AppContext } from '../context.ts';
import { toSessionSummary } from '../../shared/sessionSummary.ts';
import { getSydneyDateString } from '../../shared/sydneyDate.ts';
import { computeStreakWithShield, computeWeekActivity, isSessionPastGrace, resolveOrExpireSession } from '../sessionLifecycle.ts';

const RECENT_SESSIONS_LIMIT = 8;

/** Student dashboard (/api/student/dashboard). */
export function registerStudentRoutes(app: Express, ctx: AppContext): void {
  const { repo } = ctx;
  app.get('/api/student/dashboard', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const studentId = req.auth!.studentId;
      const todayPrefix = getSydneyDateString();
      const summaryView = req.query.view === 'summary';
      // Older clients request full recent sessions. The studio can reuse the streak query.
      const [configData, learnerPrefs, summaries, recentRaw, activeRaw, initialTodayCounts] = await Promise.all([
        repo.getActiveConfig(),
        repo.getLearnerPreferences(studentId),
        repo.listSessionSummaries(100, studentId, false),
        summaryView ? null : repo.listSessions(RECENT_SESSIONS_LIMIT, studentId, false, { omitSubmissionSummary: true }),
        repo.listActiveSessions(studentId),
        repo.getTodayAttemptCounts(studentId, todayPrefix),
      ]);
      const effectiveConfig = resolveEffectiveLearningConfig(configData.config, learnerPrefs);

      let anyExpired = false;
      const resolvedById = new Map<string, SessionRecord>();
      const activeSessions: SessionRecord[] = [];
      for (const s of activeRaw) {
        if (isSessionPastGrace(s)) {
          anyExpired = true;
          const resolved = await resolveOrExpireSession(repo, s);
          resolvedById.set(resolved.sessionId, resolved);
          if (resolved.status === 'in_progress') activeSessions.push(resolved);
        } else {
          activeSessions.push(s);
        }
      }
      const sessionSummaries = summaries.map((row) => {
        const resolved = resolvedById.get(row.sessionId);
        return resolved ? toSessionSummary(resolved) : row;
      });
      const recentSessions = recentRaw?.map((s) => {
        const resolved = resolvedById.get(s.sessionId);
        if (!resolved) return s;
        const { submissionSummary: _summary, ...rest } = resolved;
        return rest;
      }) ?? sessionSummaries.slice(0, RECENT_SESSIONS_LIMIT);

      const autoRetire = Boolean(effectiveConfig.poolPolicy?.autoRetireMastered);
      const [todayCounts, bankSummary, { plan: dailyFocusPlan }] = await Promise.all([
        anyExpired ? repo.getTodayAttemptCounts(studentId, todayPrefix) : Promise.resolve(initialTodayCounts),
        repo.getStudentDashboardBankSummary(studentId, autoRetire),
        getOrCreateDailyFocusPlan({
          repo,
          studentId,
          skillStates: () => repo.getSkillStates(studentId),
          evidenceMap: () => repo.getQuestionEvidence(studentId),
          questionMemory: () => repo.getQuestionMemory(studentId),
          recentAttempts: () => repo.listPartAttempts(80, studentId, false),
          // Slim selection rows + learner maps load only when today's plan is not cached yet.
          questions: () => repo.listSelectionQuestions({ qcStatus: 'active', poolType: 'practice' }),
          config: effectiveConfig,
          // Never stall dashboard initial paint on a multi-second Gemini Decisions network call.
          preferFastDeterministic: true,
        }),
      ]);

      const todaySessions = sessionSummaries.filter((s) => getSydneyDateString(s.startedAt) === todayPrefix);
      const todayMinutes = Math.round(todaySessions.reduce((acc, s) => acc + s.elapsedSec, 0) / 60);
      // Single-section drills credit their section; mixed sets (daily practice, mocks) count as MIXED.
      const todaySecondsBySection: Partial<Record<SectionCode | 'MIXED', number>> = {};
      for (const s of todaySessions) {
        if (s.elapsedSec <= 0) continue;
        const key = s.sectionFilter ?? 'MIXED';
        todaySecondsBySection[key] = (todaySecondsBySection[key] ?? 0) + s.elapsedSec;
      }

      const activeInProgress = activeSessions[0] || null;
      const autoCalEnabled = Boolean(effectiveConfig.autoCalibrate?.enabled);
      const effectiveDailyLimits =
        autoCalEnabled && dailyFocusPlan?.dailyQuestionLimitBySection
          ? dailyFocusPlan.dailyQuestionLimitBySection
          : effectiveConfig.sessionDefaults.dailyQuestionLimitBySection;
      const effectiveDailyGoalMinutes =
        autoCalEnabled && dailyFocusPlan?.dailyGoalMinutes
          ? dailyFocusPlan.dailyGoalMinutes
          : effectiveConfig.sessionDefaults.dailyGoalMinutes;
      const onboardingCompleted = Boolean(learnerPrefs?.onboardingCompletedAtIso);
      const streak = computeStreakWithShield(sessionSummaries);

      res.json({
        studentId,
        streakDays: streak.streakDays,
        streakShieldAvailable: streak.shieldAvailable,
        streakShieldUsedRecently: streak.shieldUsedRecently,
        dailyGoalMinutes: effectiveDailyGoalMinutes,
        sectionDrillQuestionCount: effectiveConfig.sessionDefaults.sectionDrillQuestionCount ?? 10,
        sectionDrillTimeMinutes: effectiveConfig.sessionDefaults.sectionDrillTimeMinutes ?? 8,
        todayMinutes,
        todaySecondsBySection,
        weekActivity: computeWeekActivity(sessionSummaries),
        todaySlotsAttempted: todayCounts.attempted,
        todaySlotsCorrect: todayCounts.correct,
        dailyLimits: effectiveDailyLimits,
        autoCalibrateEnabled: autoCalEnabled,
        adminOverrideLocked: Boolean(learnerPrefs?.adminOverrideLocked),
        onboardingCompleted,
        shouldShowOnboarding: !onboardingCompleted && sessionSummaries.length === 0 && !activeInProgress,
        poolCounts: bankSummary.poolCounts,
        batchCounts: bankSummary.batchCounts,
        customBatches: bankSummary.customBatches,
        benchmarkBatches: bankSummary.benchmarkBatches,
        activeSession: summaryView && activeInProgress ? { sessionId: activeInProgress.sessionId } : activeInProgress,
        recentSessions,
        dailyFocusPlan,
        serverNowIso: new Date().toISOString(),
      });
    } catch (err) {
      console.error('GET /api/student/dashboard error:', err);
      res.status(500).json({ error: 'Failed to load student dashboard.' });
    }
  });
}
