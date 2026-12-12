import crypto from 'node:crypto';
import type { Express } from 'express';
import { requireAdmin, requireStudentOrAdmin, type AuthenticatedRequest } from '../auth.ts';
import { GeminiServiceError } from '../geminiClient.ts';
import type { QuestionFlagRecord, WritingDeterministicMetrics } from '../../shared/contracts.ts';
import { SKILLS_TAXONOMY } from '../../shared/skills.ts';
import { backfillBenchmarkReports, ensureBenchmarkReportForSession, publicSitting } from '../sessionLifecycle.ts';
import { enforceAiRateLimit } from '../rateLimit.ts';
import { NotFoundError } from '../storage/repository.ts';
import type { AppContext } from '../context.ts';


/** Writing evaluation, flags, progress and export (/api/student/*). */
export function registerStudentProgressRoutes(app: Express, ctx: AppContext): void {
  const { repo } = ctx;
  app.post(
    '/api/student/writing/:submissionId/evaluate',
    requireStudentOrAdmin,
    async (req: AuthenticatedRequest, res) => {
      try {
        await ctx.ensureSeeded();
        const studentId = req.auth!.studentId;
        const sub = await repo.getWritingSubmission(req.params.submissionId);
        if (!sub) {
          res.status(404).json({ error: 'Writing submission not found.' });
          return;
        }
        if ((sub.studentId || 'default-student') !== studentId) {
          res.status(403).json({ error: 'Forbidden: writing submission belongs to another user.' });
          return;
        }

        const session = sub.sessionId && await repo.getSession(sub.sessionId, studentId);
        const benchmark = session && session.mode === 'benchmark_exam' && !session.isSandbox;
        // A report request must never consume a normal writing evaluation.
        if (!benchmark && req.body?.manual !== true) {
          res.status(400).json({ error: 'Request feedback manually for this writing task.' });
          return;
        }
        const mark = async () => {
          const snapshots = sub.sessionId ? await repo.getSessionSnapshots(studentId, sub.sessionId) : [];
          const pair = snapshots.find(s => s.questionId === sub.questionId) ?? await repo.getQuestionWithStimulus(sub.questionId);
          if (!pair) throw new NotFoundError('Question not found.');
          const { evaluateWritingWithGemini } = await import('../geminiWriting.ts');
          const evaluation = await evaluateWritingWithGemini({
            submissionId: sub.submissionId,
            question: pair.question,
            stimulus: pair.stimulus,
            planNotes: sub.planNotes,
            responseText: sub.responseText,
            metrics: JSON.parse(sub.deterministicMetricsJson) as WritingDeterministicMetrics,
          });
          await repo.saveWritingEvaluation(evaluation, studentId);
          return evaluation;
        };

        if (benchmark) {
          const saved = await ensureBenchmarkReportForSession(repo, sub.sessionId, studentId);
          if (!saved || saved.writingSubmissionId !== sub.submissionId) {
            res.status(404).json({ error: 'Benchmark submission not found.' });
            return;
          }
          if (saved.writingStatus === 'graded') {
            res.json({ report: saved, evaluation: sub.evaluations[0], evaluations: sub.evaluations });
            return;
          }
          if (!await repo.claimBenchmarkWork(sub.sessionId, studentId, 'pending')) {
            const report = await repo.getBenchmarkReport(sub.sessionId, studentId);
            if (report?.writingStatus === 'graded') {
              const latest = await repo.getWritingSubmission(sub.submissionId, studentId);
              res.json({ report, evaluations: latest?.evaluations ?? [] });
            } else res.status(409).json({ error: 'Writing is already being marked.' });
            return;
          }
          let published = false;
          try {
            // Recover a saved grade after an interrupted report write without charging again.
            const evaluations = [...sub.evaluations];
            if (!evaluations.length && sub.responseText.trim()) {
              if (!enforceAiRateLimit(ctx.aiRateLimiter, 'writing_evaluate', studentId, res, 'writing evaluation')) return;
              evaluations.push(await mark());
            }
            const report = await ensureBenchmarkReportForSession(repo, sub.sessionId, studentId, true);
            if (report?.writingStatus !== 'graded') throw new Error('Unable to save the marked report.');
            published = true;
            res.json({ report, evaluation: evaluations[0], evaluations });
          } finally {
            // Publishing replaces the pending record and its lease atomically.
            if (!published) await repo.releaseBenchmarkWork(sub.sessionId, studentId);
          }
          return;
        }

        let evalPromise = ctx.inFlightWritingEvaluations.get(sub.submissionId);
        if (!evalPromise) {
          if (!enforceAiRateLimit(ctx.aiRateLimiter, 'writing_evaluate', studentId, res, 'writing evaluation')) {
            return;
          }
          evalPromise = mark().finally(() => {
            ctx.inFlightWritingEvaluations.delete(sub.submissionId);
            ctx.inFlightWritingOwners.delete(sub.submissionId);
          });
          ctx.inFlightWritingEvaluations.set(sub.submissionId, evalPromise);
          ctx.inFlightWritingOwners.set(sub.submissionId, studentId);
        }
        const evaluation = await evalPromise;
        const updated = await repo.getWritingSubmission(sub.submissionId, studentId);

        res.json({ evaluation, evaluations: updated?.evaluations || [evaluation] });
      } catch (err) {
        console.error('POST /api/student/writing/:submissionId/evaluate error:', err);
        if (err instanceof NotFoundError) {
          res.status(404).json({ error: err.message });
          return;
        }
        if (err instanceof GeminiServiceError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to evaluate writing with Gemini.',
        });
      }
    }
  );

  app.post('/api/student/flags', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const questionId = String(req.body?.questionId || '').trim();
      const sessionId = String(req.body?.sessionId || '').trim();
      const reason = String(req.body?.reason || '').trim();
      const notes = req.body?.notes ? String(req.body.notes).trim() : undefined;
      if (!questionId || !reason) {
        res.status(400).json({ error: 'questionId and reason are required.' });
        return;
      }
      const flag: QuestionFlagRecord = {
        flagId: `flg_${crypto.randomUUID().slice(0, 10)}`,
        questionId,
        sessionId,
        studentId: req.auth!.studentId,
        reason,
        notes,
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      await repo.saveQuestionFlag(flag);
      res.status(201).json({ flag });
    } catch (err) {
      console.error('POST /api/student/flags error:', err);
      res.status(500).json({ error: 'Failed to submit question flag.' });
    }
  });

  app.get('/api/student/progress', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const studentId = req.auth!.studentId;
      const [configData, skillStates, sessions, writingSubmissions, savedReports, stats, recurringTraps] = await Promise.all([
        repo.getActiveConfig(),
        repo.getSkillStates(studentId),
        req.query.view === 'summary'
          ? repo.listSessionSummaries(200, studentId, false)
          : repo.listSessions(200, studentId, false, { omitSubmissionSummary: true }),
        repo.listWritingSubmissions(studentId),
        repo.listBenchmarkReports(studentId, 20),
        repo.getStudentProgressStats({
          studentId,
          writingSubmissionsCount: 0,
          writingEvaluatedCount: 0,
        }),
        repo.getRecurringTrapStats ? repo.getRecurringTrapStats(studentId, 6) : Promise.resolve([]),
      ]);

      const writingQuestionIds = [...new Set(writingSubmissions.map((w) => w.questionId))];
      const [benchmarkReports, promptTitleByQuestionId] = await Promise.all([
        backfillBenchmarkReports(repo, studentId, savedReports, sessions),
        repo.getPromptTitlesByQuestionId(writingQuestionIds),
      ]);

      const masterySummary = {
        ...stats.masterySummary,
        policyVersion: configData.config.masteryPolicy?.policyVersion || stats.masterySummary.policyVersion,
        writingSummary: {
          ...stats.masterySummary.writingSummary,
          submissionsCount: writingSubmissions.length,
          evaluatedCount: writingSubmissions.filter((w) => w.evaluations.length > 0).length,
        },
      };

      const skills = SKILLS_TAXONOMY.map((def) => ({
        ...def,
        state: skillStates[def.skillId] || null,
      }));

      res.json({
        sectionStats: stats.sectionStats,
        skills,
        sessions: sessions.filter((s) => !s.isSandbox),
        writingSubmissions: writingSubmissions.map((w) => ({
          ...w,
          promptTitle: promptTitleByQuestionId.get(w.questionId),
        })),
        totalAttempts: stats.totalAttempts,
        masterySummary,
        benchmarkReports: benchmarkReports.map(publicSitting),
        recurringTraps,
      });
    } catch (err) {
      console.error('GET /api/student/progress error:', err);
      res.status(500).json({ error: 'Failed to load progress data.' });
    }
  });

  // Admin-only learner progress export (CSV/JSON) — restricted to prevent question scraping via student accounts
  app.get(['/api/admin/export/progress', '/api/student/export'], requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const requestedId = typeof req.query.studentId === 'string' ? req.query.studentId.trim() : '';
      const studentId = requestedId && requestedId !== 'none' ? requestedId : req.auth!.studentId;
      const format = String(req.query.format || 'json');
      const [attempts, skillStates, sessions, writingSubmissions, evidenceMap] = await Promise.all([
        repo.listPartAttempts(5000, studentId, false),
        repo.getSkillStates(studentId),
        repo.listSessions(500, studentId, false),
        repo.listWritingSubmissions(studentId),
        repo.getQuestionEvidence(studentId),
      ]);

      if (format === 'csv') {
        const headers = [
          'attemptId',
          'sessionId',
          'questionId',
          'questionVersion',
          'evidenceRevision',
          'partId',
          'skillId',
          'selectedAnswer',
          'isCorrect',
          'timeSpentSec',
          'isLegacy',
          'createdAt',
        ];
        const rows = attempts.map((a) =>
          [
            a.attemptId,
            a.sessionId,
            a.questionId,
            a.questionVersion ?? '',
            a.evidenceRevision ?? '',
            a.partId,
            a.skillId,
            a.selectedAnswer ?? '',
            a.isCorrect,
            a.timeSpentSec,
            Boolean(a.isLegacy),
            a.createdAt,
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(',')
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="selective-lab-progress.csv"');
        res.send([headers.join(','), ...rows].join('\n'));
        return;
      }

      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename="selective-lab-progress.json"');
      res.send(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            studentId,
            sessions,
            skillStates,
            questionEvidence: Object.values(evidenceMap),
            attempts,
            writingSubmissions,
          },
          null,
          2
        )
      );
    } catch (err) {
      console.error('GET /api/admin/export/progress error:', err);
      res.status(500).json({ error: 'Failed to export progress.' });
    }
  });
}
