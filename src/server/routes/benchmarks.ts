import type { Express } from 'express';
import { requireAdmin, requireStudentOrAdmin, type AuthenticatedRequest } from '../auth.ts';
import type { AppContext } from '../context.ts';
import { generateBenchmarkAiCoaching } from '../geminiBenchmarkCoach.ts';
import { enforceAiRateLimit } from '../rateLimit.ts';
import { backfillBenchmarkReports, computeBenchmarkLockStatus, ensureBenchmarkReportForSession, publicSitting } from '../sessionLifecycle.ts';

/** Dedicated NSW Benchmark Exams & Saved Reports API (/api/student/benchmarks/*). */
export function registerBenchmarkRoutes(app: Express, ctx: AppContext): void {
  const { repo } = ctx;

  app.get('/api/student/benchmarks', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const studentId = req.auth!.studentId;
      const [bankSummary, savedReports, recentSessions, configData, learnerPrefs] = await Promise.all([
        repo.getStudentDashboardBankSummary(studentId, false),
        repo.listBenchmarkReports(studentId, 50),
        repo.listSessionSummaries(50, studentId, false),
        repo.getActiveConfig(),
        repo.getLearnerPreferences(studentId),
      ]);

      const allReports = await backfillBenchmarkReports(repo, studentId, savedReports, recentSessions);

      const benchmarkLock = await computeBenchmarkLockStatus({
        repo,
        studentId,
        config: configData.config,
        learnerPrefs,
        reports: allReports,
        recentSessions,
      });

      res.json({
        benchmarkBatches: bankSummary.benchmarkBatches,
        reports: allReports.map(publicSitting),
        benchmarkLock,
      });
    } catch (err) {
      console.error('GET /api/student/benchmarks error:', err);
      res.status(500).json({ error: 'Failed to load benchmark hub.' });
    }
  });

  app.post('/api/admin/benchmarks/unlock', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const requestedId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      const targetStudentId = requestedId && requestedId !== 'none' ? requestedId : req.auth!.studentId;
      const unlock = req.body?.unlock !== false;
      const [configData, existing] = await Promise.all([
        repo.getActiveConfig(),
        repo.getLearnerPreferences(targetStudentId),
      ]);
      const saved = await repo.saveLearnerPreferences(targetStudentId, {
        ...(existing || {}),
        benchmarkUnlockOverrideAtIso: unlock ? new Date().toISOString() : null,
        updatedBy: 'admin',
      });
      const benchmarkLock = await computeBenchmarkLockStatus({
        repo,
        studentId: targetStudentId,
        config: configData.config,
        learnerPrefs: saved,
      });
      res.json({ ok: true, studentId: targetStudentId, benchmarkLock });
    } catch (err) {
      console.error('POST /api/admin/benchmarks/unlock error:', err);
      res.status(500).json({ error: 'Unable to update benchmark unlock override.' });
    }
  });

  app.get('/api/student/benchmarks/:sessionId', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const studentId = req.auth!.studentId;
      const report = await ensureBenchmarkReportForSession(repo, req.params.sessionId, studentId);
      if (!report) {
        res.status(404).json({ error: 'Benchmark report not found.' });
        return;
      }
      res.json({ report: publicSitting(report) });
    } catch (err) {
      console.error('GET /api/student/benchmarks/:sessionId error:', err);
      res.status(500).json({ error: 'Failed to load benchmark report.' });
    }
  });

  app.post('/api/student/benchmarks/:sessionId/analyze', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const studentId = req.auth!.studentId;
      const report = await ensureBenchmarkReportForSession(repo, req.params.sessionId, studentId);
      if (!report) {
        res.status(404).json({ error: 'Benchmark report not found.' });
        return;
      }
      if (report.writingStatus !== 'graded') {
        res.status(409).json({ error: 'Writing must be marked first.' });
        return;
      }
      if (report.aiCoaching) {
        res.json({ report });
        return;
      }
      if (!await repo.claimBenchmarkWork(report.sessionId, studentId, 'graded')) {
        const saved = await repo.getBenchmarkReport(report.sessionId, studentId);
        if (saved?.aiCoaching) res.json({ report: saved });
        else res.status(409).json({ error: 'This report is already being prepared.' });
        return;
      }
      let published = false;
      try {
        if (!enforceAiRateLimit(ctx.aiRateLimiter, 'benchmark_analyze', studentId, res, 'benchmark coaching analysis')) return;
        const updated = { ...report, aiCoaching: await generateBenchmarkAiCoaching(report) };
        await repo.saveBenchmarkReport(updated);
        published = true;
        res.json({ report: updated });
      } finally {
        if (!published) await repo.releaseBenchmarkWork(report.sessionId, studentId);
      }
    } catch (err) {
      console.error('POST /api/student/benchmarks/:sessionId/analyze error:', err);
      res.status(500).json({ error: 'Failed to analyze benchmark report.' });
    }
  });
}
