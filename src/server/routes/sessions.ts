import type { Express } from 'express';
import { requireStudentOrAdmin, type AuthenticatedRequest } from '../auth.ts';
import { ForbiddenError, NotFoundError, RevisionConflictError } from '../storage/repository.ts';
import type {
  MarkingResult,
  SessionCheckpoint,
  SessionRecord,
  WritingDeterministicMetrics,
  WritingEvaluationRecord,
} from '../../shared/contracts.ts';
import { gradeSubmission, toStudentQuestionView } from '../../shared/engine.ts';
import type { AppContext } from '../context.ts';
import { triggerAutoSrsMaintenance } from '../srsMaintenance.ts';
import { GeminiServiceError } from '../geminiClient.ts';
import { enforcePracticeGenRateLimit } from '../rateLimit.ts';
import { registerSessionCreateRoute } from './sessionCreate.ts';
import {
  mergeActiveSectionCheckpoint,
  computeActiveSectionElapsedSec,
  computeTotalSectionedElapsedSec,
  resolveSessionQuestionPairs,
  SessionValidationError,
  getEffectiveDeadlineMs,
  SUBMIT_GRACE_MS,
  isSessionExpired,
  resolveSessionForCaller,
  finalizeSessionRecord,
  resolveOrExpireSession,
} from '../sessionLifecycle.ts';

/** Session lifecycle: load, checkpoint, section start/complete, submit (/api/student/sessions/*). Creation lives in sessionCreate.ts. */
export function registerSessionRoutes(app: Express, ctx: AppContext): void {
  const { repo } = ctx;
  registerSessionCreateRoute(app, ctx);

  app.get('/api/student/sessions/:id', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { session: loaded, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        req.auth!.studentId
      );
      if (!loaded) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: session belongs to another user.' });
        return;
      }

      const session = await resolveOrExpireSession(repo, loaded);
      const { pairs } = await resolveSessionQuestionPairs(repo, session);
      const isSubmitted = session.status === 'submitted';

      // ZERO ANSWER KEY LEAKAGE: pre-submission strips answer keys, worked explanations, distractor rationales, evidenceRefs, and decoy markers
      const questions = pairs.map((pair) =>
        toStudentQuestionView(pair.question, pair.stimulus, isSubmitted)
      );

      let reviewResults: Record<string, MarkingResult[]> | undefined;
      let coachReviewResults: Record<string, MarkingResult[]> | undefined;
      let writingReview:
        | {
            submissionId: string;
            questionId: string;
            metrics: WritingDeterministicMetrics;
            evaluations: WritingEvaluationRecord[];
            responseText?: string;
            planNotes?: string;
            evaluatingInProgress?: boolean;
          }[]
        | undefined;

      // In Coach Mode (drills & repair drills), only reveal explanations for questions the learner has already locked & checked.
      if (!isSubmitted && session.coachMode && session.checkpoint?.coachCheckedQuestionIds?.length) {
        const checkedSet = new Set(session.checkpoint.coachCheckedQuestionIds);
        const answers = session.checkpoint.answersByPartId ?? {};
        coachReviewResults = {};
        for (const pair of pairs) {
          if (!checkedSet.has(pair.question.questionId) || pair.question.formatType === 'WRIT_TYPED_TASK') continue;
          const { results } = gradeSubmission(pair.question, answers);
          coachReviewResults[pair.question.questionId] = results;
        }
      }

      if (isSubmitted) {
        if (session.submissionSummary?.reviewResults) {
          reviewResults = session.submissionSummary.reviewResults;
        } else {
          const answers = session.checkpoint?.answersByPartId ?? {};
          reviewResults = {};
          for (const pair of pairs) {
            if (pair.question.formatType === 'WRIT_TYPED_TASK') {
              reviewResults[pair.question.questionId] = [];
              continue;
            }
            const { results } = gradeSubmission(pair.question, answers);
            reviewResults[pair.question.questionId] = results;
          }
        }
        const sessionSubs = await repo.listWritingSubmissions(session.studentId || req.auth!.studentId, session.sessionId);
        if (sessionSubs.length > 0) {
          writingReview = sessionSubs.map((s) => ({
            submissionId: s.submissionId,
            questionId: s.questionId,
            metrics: JSON.parse(s.deterministicMetricsJson) as WritingDeterministicMetrics,
            evaluations: s.evaluations,
            responseText: s.responseText,
            planNotes: s.planNotes,
            evaluatingInProgress: ctx.inFlightWritingEvaluations.has(s.submissionId),
          }));
        } else if (session.submissionSummary?.writingReview) {
          writingReview = session.submissionSummary.writingReview.map((wr) => ({
            ...wr,
            responseText:
              wr.responseText ?? session.checkpoint?.writingDraft?.responseText ?? '',
            planNotes:
              wr.planNotes ?? session.checkpoint?.writingDraft?.planNotes ?? '',
            evaluatingInProgress: ctx.inFlightWritingEvaluations.has(wr.submissionId),
          }));
        }
      }

      res.json({
        session,
        questions,
        reviewResults,
        ...(coachReviewResults && Object.keys(coachReviewResults).length > 0 ? { coachReviewResults } : {}),
        writingReview,
        serverNowIso: new Date().toISOString(),
      });
    } catch (err) {
      console.error('GET /api/student/sessions/:id error:', err);
      res.status(500).json({ error: 'Failed to load session.' });
    }
  });

  app.patch('/api/student/sessions/:id/checkpoint', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { session, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        req.auth!.studentId
      );
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: session belongs to another user.' });
        return;
      }
      const nowMs = Date.now();
      const deadlineMs = getEffectiveDeadlineMs(session);
      const expiredPastGrace =
        session.status === 'in_progress' &&
        !session.isSandbox &&
        deadlineMs !== null &&
        nowMs > deadlineMs + SUBMIT_GRACE_MS;
      if (expiredPastGrace) {
        const finalized = await resolveOrExpireSession(repo, session);
        if (finalized.status === 'in_progress' && finalized.sectionState?.phase === 'on_break') {
          res.status(409).json({
            error: 'Section time ended — your answers were saved and locked.',
            sectionExpired: true,
            currentRevision: finalized.checkpointRevision ?? 1,
            serverCheckpoint: finalized.checkpoint,
            session: finalized,
          });
          return;
        }
        res.status(409).json({
          error: 'Time expired — this test has been auto-submitted.',
          expiredAutoSubmitted: true,
          alreadySubmitted: true,
          currentRevision: finalized.checkpointRevision ?? 1,
          serverCheckpoint: finalized.checkpoint,
        });
        return;
      }
      if (session.status !== 'in_progress') {
        res.status(409).json({
          error: 'Session already submitted.',
          expiredAutoSubmitted: Boolean(session.expiredAutoSubmitted),
          alreadySubmitted: session.status === 'submitted',
          currentRevision: session.checkpointRevision ?? 1,
          serverCheckpoint: session.checkpoint,
        });
        return;
      }
      if (session.sectionState?.phase === 'on_break') {
        res.status(409).json({
          error: 'Currently on inter-section break. Start the next section to continue.',
          sectionPhase: 'on_break',
          currentRevision: session.checkpointRevision ?? 1,
          serverCheckpoint: session.checkpoint,
          session,
        });
        return;
      }
      const cp = req.body?.checkpoint as NonNullable<SessionRecord['checkpoint']>;
      if (!cp || typeof cp !== 'object') {
        res.status(400).json({ error: 'Invalid checkpoint payload.' });
        return;
      }
      const expectedRevision =
        req.body?.expectedRevision !== undefined ? Number(req.body.expectedRevision) : undefined;
      if (!session.isSandbox && (expectedRevision === undefined || Number.isNaN(expectedRevision))) {
        res.status(400).json({ error: 'expectedRevision is required for checkpoint updates.' });
        return;
      }
      if (expectedRevision !== undefined && Number.isNaN(expectedRevision)) {
        res.status(400).json({ error: 'Invalid expectedRevision.' });
        return;
      }

      let checkpointToSave = cp;
      if (session.sectionState?.phase === 'active') {
        const activeSec = session.sectionState.sections[session.sectionState.currentSectionIndex];
        if (activeSec) {
          const { pairs } = await resolveSessionQuestionPairs(repo, session);
          checkpointToSave = mergeActiveSectionCheckpoint(session.checkpoint, cp, pairs, activeSec);
        }
      } else if (session.coachMode && session.checkpoint?.coachCheckedQuestionIds?.length) {
        // Lock answers for already-checked Coach Mode questions so they cannot be altered after seeing feedback.
        const { pairs } = await resolveSessionQuestionPairs(repo, session);
        const checkedSet = new Set(session.checkpoint.coachCheckedQuestionIds);
        const lockedAnswers = { ...(cp.answersByPartId || {}) };
        for (const pair of pairs) {
          if (!checkedSet.has(pair.question.questionId)) continue;
          for (const part of pair.question.parts) {
            lockedAnswers[part.partId] = session.checkpoint.answersByPartId?.[part.partId] ?? null;
          }
        }
        checkpointToSave = {
          ...cp,
          answersByPartId: lockedAnswers,
          coachCheckedQuestionIds: session.checkpoint.coachCheckedQuestionIds,
        };
      }

      const saved = await repo.saveSessionCheckpoint(
        session.sessionId,
        req.auth!.studentId,
        checkpointToSave,
        expectedRevision
      );
      res.json({ ok: true, ...saved, serverNowIso: new Date().toISOString() });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        res.status(409).json({
          error: err.message,
          currentRevision: err.currentRevision,
          serverCheckpoint: err.serverCheckpoint,
        });
        return;
      }
      if (err instanceof ForbiddenError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      console.error('PATCH /api/student/sessions/:id/checkpoint error:', err);
      res.status(500).json({ error: 'Failed to save checkpoint.' });
    }
  });

  // Coach Mode instant check: grades a single answered question and locks its pick so the learner
  // gets immediate worked explanations without leaking unchecked answer keys.
  app.post('/api/student/sessions/:id/coach-check', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { session, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        req.auth!.studentId
      );
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: session belongs to another user.' });
        return;
      }
      if (!session.coachMode || (session.mode !== 'section_drill' && session.mode !== 'repair_drill')) {
        res.status(403).json({ error: 'Coach Mode check is not enabled for this session.' });
        return;
      }
      if (session.status !== 'in_progress') {
        res.status(409).json({
          error: 'Session already submitted.',
          alreadySubmitted: session.status === 'submitted',
          currentRevision: session.checkpointRevision ?? 1,
          serverCheckpoint: session.checkpoint,
        });
        return;
      }
      const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId.trim() : '';
      const incomingAnswers = (req.body?.answersByPartId && typeof req.body.answersByPartId === 'object'
        ? req.body.answersByPartId
        : {}) as Record<string, string | null>;
      const rawExpectedRev = req.body?.expectedRevision;
      const expectedRevision =
        rawExpectedRev !== undefined && rawExpectedRev !== null && !Number.isNaN(Number(rawExpectedRev))
          ? Number(rawExpectedRev)
          : undefined;

      if (!questionId) {
        res.status(400).json({ error: 'questionId is required.' });
        return;
      }

      const { pairs } = await resolveSessionQuestionPairs(repo, session);
      const targetPair = pairs.find((p) => p.question.questionId === questionId);
      if (!targetPair || targetPair.question.formatType === 'WRIT_TYPED_TASK') {
        res.status(404).json({ error: 'Question not found in this session.' });
        return;
      }

      const alreadyChecked = (session.checkpoint?.coachCheckedQuestionIds || []).includes(questionId);
      const mergedAnswers: Record<string, string | null> = {
        ...(session.checkpoint?.answersByPartId || {}),
      };
      if (!alreadyChecked) {
        for (const part of targetPair.question.parts) {
          if (part.partId in incomingAnswers) {
            mergedAnswers[part.partId] = incomingAnswers[part.partId] ?? null;
          }
        }
      }

      const missingPart = targetPair.question.parts.some((p) => !mergedAnswers[p.partId]);
      if (missingPart) {
        res.status(400).json({ error: 'Select an answer before checking this question.' });
        return;
      }

      const { results, validationErrors } = gradeSubmission(targetPair.question, mergedAnswers);
      if (validationErrors.length > 0) {
        res.status(400).json({ error: validationErrors.join(' ') });
        return;
      }

      if (alreadyChecked) {
        res.json({
          ok: true,
          questionId,
          results,
          checkpointRevision: session.checkpointRevision ?? 1,
          coachCheckedQuestionIds: session.checkpoint?.coachCheckedQuestionIds || [questionId],
          serverNowIso: new Date().toISOString(),
        });
        return;
      }

      const updated = await repo.updateSessionProgressState(
        session.sessionId,
        req.auth!.studentId,
        (s) => {
          const prevCp: SessionCheckpoint = s.checkpoint || {
            currentIndex: 0,
            elapsedSec: 0,
            answersByPartId: {},
            flaggedQuestionIds: [],
          };
          const nextChecked = Array.from(new Set([...(prevCp.coachCheckedQuestionIds || []), questionId]));
          const nextAnswers = { ...(prevCp.answersByPartId || {}) };
          for (const part of targetPair.question.parts) {
            nextAnswers[part.partId] = mergedAnswers[part.partId] ?? null;
          }
          s.checkpoint = {
            ...prevCp,
            answersByPartId: nextAnswers,
            coachCheckedQuestionIds: nextChecked,
          };
        },
        expectedRevision
      );

      res.json({
        ok: true,
        questionId,
        results,
        checkpointRevision: updated.checkpointRevision,
        coachCheckedQuestionIds: updated.session.checkpoint?.coachCheckedQuestionIds || [questionId],
        serverNowIso: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        res.status(409).json({
          error: err.message,
          currentRevision: err.currentRevision,
          serverCheckpoint: err.serverCheckpoint,
        });
        return;
      }
      if (err instanceof ForbiddenError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      console.error('POST /api/student/sessions/:id/coach-check error:', err);
      res.status(500).json({ error: 'Failed to check answer.' });
    }
  });

  app.post('/api/student/sessions/:id/section/complete', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { session, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        req.auth!.studentId
      );
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: cannot modify another user session.' });
        return;
      }
      if (session.status === 'submitted' && session.submissionSummary) {
        res.json({
          finishedExam: true,
          ...session.submissionSummary,
          alreadySubmitted: true,
          expiredAutoSubmitted: Boolean(session.expiredAutoSubmitted),
          session,
        });
        return;
      }
      if (!session.sectionState) {
        res.status(400).json({ error: 'This session does not use sectioned breaks.' });
        return;
      }
      if (session.status !== 'in_progress') {
        res.status(409).json({
          error: 'Session is not active.',
          currentRevision: session.checkpointRevision ?? 1,
          serverCheckpoint: session.checkpoint,
        });
        return;
      }
      if (session.sectionState.phase === 'on_break') {
        res.json({
          finishedExam: false,
          session,
          serverNowIso: new Date().toISOString(),
        });
        return;
      }

      const nowMs = Date.now();
      const expired = isSessionExpired(session, nowMs);
      const deadlineMs = getEffectiveDeadlineMs(session);
      const withinGrace = deadlineMs === null || nowMs <= deadlineMs + SUBMIT_GRACE_MS;
      const idx = session.sectionState.currentSectionIndex;
      const activeSec = session.sectionState.sections[idx];
      const completedAtIso =
        expired && activeSec?.deadlineAt
          ? activeSec.deadlineAt
          : new Date(nowMs).toISOString();

      const { pairs } = await resolveSessionQuestionPairs(repo, session);
      const fallbackCp: SessionCheckpoint = session.checkpoint || {
        currentIndex: activeSec?.startIndex ?? 0,
        elapsedSec: 0,
        answersByPartId: {},
        flaggedQuestionIds: [],
      };
      const incomingCp = req.body?.checkpoint as SessionCheckpoint | undefined;
      const mergedCp =
        (!expired || withinGrace) && incomingCp && activeSec
          ? mergeActiveSectionCheckpoint(fallbackCp, incomingCp, pairs, activeSec)
          : fallbackCp;

      const rawExpectedRev = req.body?.expectedRevision;
      const expectedRevision =
        rawExpectedRev !== undefined && rawExpectedRev !== null && !Number.isNaN(Number(rawExpectedRev))
          ? Number(rawExpectedRev)
          : undefined;
      const effectiveExpectedRev =
        !expired || withinGrace ? expectedRevision : session.checkpointRevision ?? 1;

      const isLastSection = idx >= session.sectionState.sections.length - 1;
      if (isLastSection) {
        let finalResult;
        try {
          finalResult = await finalizeSessionRecord({
            repo,
            session,
            checkpoint: mergedCp,
            expectedRevision: effectiveExpectedRev,
            assisted: false,
            completedAtIso,
            expiredAutoSubmitted: expired,
            rejectValidationErrors: false,
          });
        } catch (err) {
          if (err instanceof RevisionConflictError && expired && !withinGrace) {
            const fresh = await repo.getSession(session.sessionId, req.auth!.studentId);
            if (fresh && fresh.status === 'submitted' && fresh.submissionSummary) {
              finalResult = {
                alreadySubmitted: true,
                session: fresh,
                submissionSummary: fresh.submissionSummary,
              };
            } else if (fresh) {
              finalResult = await finalizeSessionRecord({
                repo,
                session: fresh,
                checkpoint: fresh.checkpoint || fallbackCp,
                expectedRevision: fresh.checkpointRevision ?? 1,
                assisted: false,
                completedAtIso,
                expiredAutoSubmitted: true,
                rejectValidationErrors: false,
              });
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }

        res.json({
          finishedExam: true,
          ...finalResult.submissionSummary,
          alreadySubmitted: finalResult.alreadySubmitted,
          expiredAutoSubmitted: Boolean(finalResult.session.expiredAutoSubmitted),
          session: finalResult.session,
        });
        return;
      }

      const sectionElapsedSec = activeSec
        ? computeActiveSectionElapsedSec(activeSec, completedAtIso, expired)
        : 0;

      try {
        const updated = await repo.updateSessionProgressState(
          session.sessionId,
          req.auth!.studentId,
          (s) => {
            if (!s.sectionState || s.sectionState.phase !== 'active' || s.sectionState.currentSectionIndex !== idx) {
              return;
            }
            const sec = s.sectionState.sections[idx];
            sec.status = 'completed';
            sec.completedAt = completedAtIso;
            sec.elapsedSec = sectionElapsedSec;
            if (expired) sec.expiredAutoAdvanced = true;
            const nextSec = s.sectionState.sections[idx + 1];
            s.sectionState.currentSectionIndex = idx + 1;
            s.sectionState.phase = 'on_break';
            s.sectionState.breakStartedAt = completedAtIso;
            s.deadlineAt = undefined;
            const totalElapsed = computeTotalSectionedElapsedSec(s.sectionState, nowMs);
            s.checkpoint = {
              ...mergedCp,
              currentIndex: nextSec.startIndex,
              elapsedSec: totalElapsed,
            };
          },
          effectiveExpectedRev
        );
        res.json({
          finishedExam: false,
          session: updated.session,
          serverNowIso: new Date().toISOString(),
        });
        return;
      } catch (err) {
        if (err instanceof RevisionConflictError && expired && !withinGrace) {
          const fresh = await repo.getSession(session.sessionId, req.auth!.studentId);
          if (fresh?.status === 'in_progress' && fresh.sectionState) {
            if (fresh.sectionState.phase === 'on_break' || fresh.sectionState.currentSectionIndex > idx) {
              res.json({
                finishedExam: false,
                session: fresh,
                serverNowIso: new Date().toISOString(),
              });
              return;
            }
          }
        }
        throw err;
      }
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        res.status(409).json({
          error: err.message,
          currentRevision: err.currentRevision,
          serverCheckpoint: err.serverCheckpoint,
        });
        return;
      }
      if (err instanceof ForbiddenError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      console.error('POST /api/student/sessions/:id/section/complete error:', err);
      res.status(500).json({ error: 'Failed to complete exam section.' });
    }
  });

  app.post('/api/student/sessions/:id/section/start', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { session, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        req.auth!.studentId
      );
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: cannot modify another user session.' });
        return;
      }
      if (!session.sectionState) {
        res.status(400).json({ error: 'This session does not use sectioned breaks.' });
        return;
      }
      if (session.status !== 'in_progress') {
        res.status(409).json({
          error: 'Session already submitted.',
          alreadySubmitted: session.status === 'submitted',
          currentRevision: session.checkpointRevision ?? 1,
          serverCheckpoint: session.checkpoint,
        });
        return;
      }
      if (session.sectionState.phase === 'active') {
        res.json({
          session,
          serverNowIso: new Date().toISOString(),
        });
        return;
      }

      const rawExpectedRev = req.body?.expectedRevision;
      const expectedRevision =
        rawExpectedRev !== undefined && rawExpectedRev !== null && !Number.isNaN(Number(rawExpectedRev))
          ? Number(rawExpectedRev)
          : undefined;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const updated = await repo.updateSessionProgressState(
        session.sessionId,
        req.auth!.studentId,
        (s) => {
          if (!s.sectionState || s.sectionState.phase === 'active') return;
          const sec = s.sectionState.sections[s.sectionState.currentSectionIndex];
          if (!sec) return;
          sec.status = 'active';
          sec.startedAt = nowIso;
          sec.deadlineAt = new Date(nowMs + sec.timeLimitSec * 1000).toISOString();
          s.sectionState.phase = 'active';
          s.sectionState.breakStartedAt = undefined;
          s.deadlineAt = sec.deadlineAt;
          s.checkpoint = {
            ...(s.checkpoint || {
              currentIndex: 0,
              elapsedSec: 0,
              answersByPartId: {},
              flaggedQuestionIds: [],
            }),
            currentIndex: sec.startIndex,
          };
        },
        expectedRevision
      );

      res.json({
        session: updated.session,
        serverNowIso: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        res.status(409).json({
          error: err.message,
          currentRevision: err.currentRevision,
          serverCheckpoint: err.serverCheckpoint,
        });
        return;
      }
      if (err instanceof ForbiddenError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      console.error('POST /api/student/sessions/:id/section/start error:', err);
      res.status(500).json({ error: 'Failed to start next exam section.' });
    }
  });

  app.post('/api/student/sessions/:id/submit', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const { session, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        req.auth!.studentId
      );
      if (!session) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: cannot submit another user session.' });
        return;
      }

      if (session.status === 'submitted' && session.submissionSummary) {
        res.json({
          ...session.submissionSummary,
          alreadySubmitted: true,
          expiredAutoSubmitted: Boolean(session.expiredAutoSubmitted),
        });
        return;
      }

      if (session.sectionState) {
        const isLast =
          session.sectionState.currentSectionIndex >= session.sectionState.sections.length - 1;
        if (!isLast) {
          res.status(400).json({
            error: 'Complete each timed section in order before final submission.',
          });
          return;
        }
        if (session.sectionState.phase === 'on_break') {
          res.status(400).json({
            error: 'Start the final section before submitting.',
          });
          return;
        }
      }

      const nowMs = Date.now();
      const expired = isSessionExpired(session, nowMs);
      const deadlineMs = getEffectiveDeadlineMs(session);
      const withinGrace = deadlineMs === null || nowMs <= deadlineMs + SUBMIT_GRACE_MS;
      const completedAtIso =
        expired && deadlineMs !== null
          ? (session.sectionState?.sections[session.sectionState.currentSectionIndex]?.deadlineAt ||
            session.deadlineAt ||
            new Date(deadlineMs).toISOString())
          : new Date(nowMs).toISOString();

      const incomingCheckpoint = req.body?.checkpoint as SessionRecord['checkpoint'] | undefined;
      const fallbackCp: SessionCheckpoint = session.checkpoint || {
        currentIndex: 0,
        elapsedSec: 0,
        answersByPartId: {},
        flaggedQuestionIds: [],
      };
      let baseCp: SessionCheckpoint =
        (!expired || withinGrace) && incomingCheckpoint ? incomingCheckpoint : fallbackCp;
      if (session.sectionState?.phase === 'active' && (!expired || withinGrace) && incomingCheckpoint) {
        const activeSec = session.sectionState.sections[session.sectionState.currentSectionIndex];
        if (activeSec) {
          const { pairs } = await resolveSessionQuestionPairs(repo, session);
          baseCp = mergeActiveSectionCheckpoint(fallbackCp, incomingCheckpoint, pairs, activeSec);
        }
      }
      const cp: SessionCheckpoint = expired
        ? {
            ...baseCp,
            elapsedSec: session.timeLimitSec ?? baseCp.elapsedSec ?? 0,
          }
        : baseCp;

      const rawExpectedRev = req.body?.expectedRevision;
      const expectedRevision =
        rawExpectedRev !== undefined && rawExpectedRev !== null && !Number.isNaN(Number(rawExpectedRev))
          ? Number(rawExpectedRev)
          : undefined;

      const assisted = Boolean(req.body?.assisted);
      let finalResult;
      try {
        finalResult = await finalizeSessionRecord({
          repo,
          session,
          checkpoint: cp,
          expectedRevision: !expired || withinGrace ? expectedRevision : session.checkpointRevision ?? 1,
          assisted,
          completedAtIso,
          expiredAutoSubmitted: expired,
          rejectValidationErrors: !expired,
        });
      } catch (err) {
        if (err instanceof RevisionConflictError && expired && !withinGrace) {
          const fresh = await repo.getSession(session.sessionId, req.auth!.studentId);
          if (fresh && fresh.status === 'submitted' && fresh.submissionSummary) {
            finalResult = {
              alreadySubmitted: true,
              session: fresh,
              submissionSummary: fresh.submissionSummary,
            };
          } else if (fresh) {
            const freshCp: SessionCheckpoint = {
              ...(fresh.checkpoint || fallbackCp),
              elapsedSec: fresh.timeLimitSec ?? fresh.checkpoint?.elapsedSec ?? 0,
            };
            finalResult = await finalizeSessionRecord({
              repo,
              session: fresh,
              checkpoint: freshCp,
              expectedRevision: fresh.checkpointRevision ?? 1,
              assisted,
              completedAtIso,
              expiredAutoSubmitted: true,
              rejectValidationErrors: false,
            });
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      if (!finalResult.alreadySubmitted && !finalResult.session.isSandbox && finalResult.session.studentId) {
        triggerAutoSrsMaintenance(repo, finalResult.session.studentId);
      }

      res.json({
        ...finalResult.submissionSummary,
        alreadySubmitted: finalResult.alreadySubmitted,
        expiredAutoSubmitted: Boolean(finalResult.session.expiredAutoSubmitted),
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        res.status(409).json({
          error: err.message,
          currentRevision: err.currentRevision,
          serverCheckpoint: err.serverCheckpoint,
        });
        return;
      }
      if (err instanceof SessionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof ForbiddenError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof NotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      console.error('POST /api/student/sessions/:id/submit error:', err);
      res.status(500).json({ error: 'Failed to submit session.' });
    }
  });

  /**
   * POST /api/student/sessions/:id/practice-variants
   * Generates up to 5 throwaway practice questions modelled on one reviewed MATH/THINK item
   * with a single Gemini call. Nothing is written to the database or question bank.
   */
  app.post('/api/student/sessions/:id/practice-variants', requireStudentOrAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      await ctx.ensureSeeded();
      const studentId = req.auth!.studentId;
      const { session: loaded, forbidden } = await resolveSessionForCaller(
        repo,
        req.params.id,
        studentId
      );
      if (!loaded) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }
      if (forbidden) {
        res.status(403).json({ error: 'Forbidden: session belongs to another user.' });
        return;
      }

      const session = await resolveOrExpireSession(repo, loaded);
      if (session.status !== 'submitted') {
        res.status(409).json({
          error: 'Similar-question practice is only available after submitting the session.',
        });
        return;
      }

      const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId.trim() : '';
      if (!questionId) {
        res.status(400).json({ error: 'questionId is required.' });
        return;
      }

      const rawCount = req.body?.count !== undefined ? Number(req.body.count) : 5;
      const count = Number.isFinite(rawCount) ? Math.max(3, Math.min(5, Math.round(rawCount))) : 5;
      const avoidPrompts = Array.isArray(req.body?.avoidPrompts)
        ? req.body.avoidPrompts
            .filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
            .map((p: string) => p.trim().slice(0, 140))
            .slice(0, 10)
        : undefined;

      const { pairs } = await resolveSessionQuestionPairs(repo, session);
      const match = pairs.find((pair) => pair.question.questionId === questionId);
      if (!match) {
        res.status(404).json({ error: 'Question not found in this session.' });
        return;
      }

      const {
        generatePracticeVariantsWithGemini,
        isQuestionEligibleForPracticeVariants,
      } = await import('../geminiPracticeVariants.ts');

      if (!isQuestionEligibleForPracticeVariants(match.question)) {
        res.status(400).json({
          error: 'Instant similar-question drills are supported for Mathematical Reasoning and Thinking Skills questions.',
        });
        return;
      }

      const dedupeKey = `${studentId}:${session.sessionId}:${questionId}:${avoidPrompts?.length ?? 0}`;
      const existingInFlight = ctx.inFlightPracticeVariants.get(dedupeKey);
      if (existingInFlight) {
        const result = await existingInFlight;
        res.json(result);
        return;
      }

      const rateDecision = enforcePracticeGenRateLimit(
        ctx.practiceGenMinuteLimiter,
        ctx.practiceGenDayLimiter,
        studentId,
        res,
        { deferConsume: true }
      );
      if (!rateDecision.allowed) return;

      const task = generatePracticeVariantsWithGemini({
        seedQuestion: match.question,
        count,
        avoidPrompts,
      })
        .then((result) => {
          const remainingToday = rateDecision.commit();
          return {
            ...result,
            remainingToday,
          };
        })
        .finally(() => {
          ctx.inFlightPracticeVariants.delete(dedupeKey);
        });

      ctx.inFlightPracticeVariants.set(dedupeKey, task);
      const payload = await task;
      res.json(payload);
    } catch (err) {
      if (err instanceof GeminiServiceError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('POST /api/student/sessions/:id/practice-variants error:', err);
      res.status(500).json({ error: 'Failed to generate similar practice questions.' });
    }
  });
}
