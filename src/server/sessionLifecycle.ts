import { RevisionConflictError, type AppRepository } from './storage/repository.ts';
import {
  DEFAULT_BENCHMARK_POLICY,
  type BenchmarkLockStatus,
  type BenchmarkReportRecord,
  type BenchmarkSitting,
  type ExamSectionBlock,
  type LearnerPreferences,
  type LearningConfig,
  type MarkingResult,
  type PartAttemptRecord,
  type QuestionItem,
  type QuestionMasteryEvidence,
  type QuestionMemoryState,
  type SectionCode,
  type SessionCheckpoint,
  type SessionQuestionSnapshot,
  type SessionRecord,
  type SessionSectionState,
  type SessionSubmissionPayload,
  type SkillState,
  type StimulusGroup,
  type WritingDeterministicMetrics,
  type WritingEvaluationRecord,
} from '../shared/contracts.ts';
import { computeWritingMetrics, detectPlateauStatus, gradeSubmission, updateFamilyMemoryOnce, updateSkillState } from '../shared/engine.ts';
import { computeSectionDifficultyCalibration, deriveOverallZpdOffset } from '../shared/difficultyCalibration.ts';
import { advanceQuestionEvidence, buildEvidenceKey, computeEvidenceRevision } from '../shared/mastery.ts';
import { buildBenchmarkReportRecord } from '../shared/nswBenchmark.ts';
import { getSydneyDateString, shiftDateString } from '../shared/sydneyDate.ts';

export function getOfficialTimeLimitSec(sectionFilter?: SectionCode): number {
  if (sectionFilter === 'WRIT') return 1800; // 30 min
  if (sectionFilter === 'READ') return 2700; // 45 min (2025+ NSW Selective)
  if (sectionFilter === 'MATH' || sectionFilter === 'THINK') return 2400; // 40 min
  return 9300; // 45 + 40 + 40 + 30 = 155 min
}

export function buildBenchmarkSectionState(
  snapshots: Pick<SessionQuestionSnapshot, 'question'>[],
  startedAtIso: string
): SessionSectionState | undefined {
  if (snapshots.length === 0) return undefined;
  const blocks: ExamSectionBlock[] = [];
  let startIdx = 0;
  let curSection = snapshots[0].question.section;

  for (let i = 1; i <= snapshots.length; i++) {
    const nextSection = i < snapshots.length ? snapshots[i].question.section : null;
    if (nextSection !== curSection) {
      blocks.push({
        section: curSection,
        startIndex: startIdx,
        endIndex: i,
        timeLimitSec: getOfficialTimeLimitSec(curSection),
        status: 'pending',
        elapsedSec: 0,
      });
      if (nextSection !== null) {
        startIdx = i;
        curSection = nextSection;
      }
    }
  }

  if (blocks.length < 2) return undefined;

  const startMs = Date.parse(startedAtIso);
  const first = blocks[0];
  first.status = 'active';
  first.startedAt = startedAtIso;
  if (Number.isFinite(startMs)) {
    first.deadlineAt = new Date(startMs + first.timeLimitSec * 1000).toISOString();
  }

  return {
    currentSectionIndex: 0,
    phase: 'active',
    sections: blocks,
  };
}

export function mergeActiveSectionCheckpoint(
  existing: SessionCheckpoint | undefined,
  incoming: SessionCheckpoint,
  pairs: { question: QuestionItem }[],
  activeSection: ExamSectionBlock
): SessionCheckpoint {
  const base: SessionCheckpoint = existing
    ? structuredClone(existing)
    : {
        currentIndex: activeSection.startIndex,
        elapsedSec: 0,
        answersByPartId: {},
        flaggedQuestionIds: [],
        eliminatedOptionsByPartId: {},
        passageHighlightsByStimulusId: {},
        writingDraft: { planNotes: '', responseText: '' },
        writingDraftsByQuestionId: {},
      };

  const activeSlice = pairs.slice(activeSection.startIndex, activeSection.endIndex);
  const activeQuestionIds = new Set(activeSlice.map((p) => p.question.questionId));
  const activePartIds = new Set(activeSlice.flatMap((p) => p.question.parts.map((pt) => pt.partId)));
  const activeStimulusIds = new Set(
    activeSlice.map((p) => p.question.stimulusId || p.question.questionId)
  );

  const answersByPartId = { ...(base.answersByPartId || {}) };
  const inAnswers = incoming.answersByPartId || {};
  for (const pid of activePartIds) {
    if (pid in inAnswers) {
      answersByPartId[pid] = inAnswers[pid];
    } else {
      delete answersByPartId[pid];
    }
  }

  const eliminatedOptionsByPartId = { ...(base.eliminatedOptionsByPartId || {}) };
  const inElim = incoming.eliminatedOptionsByPartId || {};
  for (const pid of activePartIds) {
    if (pid in inElim && Array.isArray(inElim[pid])) {
      eliminatedOptionsByPartId[pid] = [...inElim[pid]];
    } else {
      delete eliminatedOptionsByPartId[pid];
    }
  }

  const keptFlags = (base.flaggedQuestionIds || []).filter((qid) => !activeQuestionIds.has(qid));
  const incomingFlags = (incoming.flaggedQuestionIds || []).filter((qid) =>
    activeQuestionIds.has(qid)
  );
  const flaggedQuestionIds = Array.from(new Set([...keptFlags, ...incomingFlags]));

  const passageHighlightsByStimulusId = { ...(base.passageHighlightsByStimulusId || {}) };
  const inHighlights = incoming.passageHighlightsByStimulusId || {};
  for (const sid of activeStimulusIds) {
    if (sid in inHighlights && Array.isArray(inHighlights[sid])) {
      passageHighlightsByStimulusId[sid] = [...inHighlights[sid]];
    } else {
      delete passageHighlightsByStimulusId[sid];
    }
  }

  const writingDraftsByQuestionId = { ...(base.writingDraftsByQuestionId || {}) };
  const inWritDrafts = incoming.writingDraftsByQuestionId || {};
  for (const qid of activeQuestionIds) {
    if (qid in inWritDrafts && inWritDrafts[qid]) {
      writingDraftsByQuestionId[qid] = {
        planNotes: String(inWritDrafts[qid].planNotes || ''),
        responseText: String(inWritDrafts[qid].responseText || ''),
      };
    }
  }

  let writingDraft = base.writingDraft || { planNotes: '', responseText: '' };
  if (activeSection.section === 'WRIT') {
    const activeWritQid = activeSlice.find((p) => p.question.formatType === 'WRIT_TYPED_TASK')
      ?.question.questionId;
    if (activeWritQid && writingDraftsByQuestionId[activeWritQid]) {
      writingDraft = { ...writingDraftsByQuestionId[activeWritQid] };
    } else if (incoming.writingDraft) {
      writingDraft = {
        planNotes: String(incoming.writingDraft.planNotes || ''),
        responseText: String(incoming.writingDraft.responseText || ''),
      };
      if (activeWritQid) {
        writingDraftsByQuestionId[activeWritQid] = { ...writingDraft };
      }
    }
  }

  const maxIdx = Math.max(activeSection.startIndex, activeSection.endIndex - 1);
  const currentIndex = Math.max(
    activeSection.startIndex,
    Math.min(maxIdx, Number.isFinite(incoming.currentIndex) ? incoming.currentIndex : activeSection.startIndex)
  );

  const questionTimeSecById = { ...(base.questionTimeSecById || {}) };
  const inTimes = incoming.questionTimeSecById || {};
  for (const qid of activeQuestionIds) {
    const val = inTimes[qid];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      questionTimeSecById[qid] = Math.round(val);
    }
  }

  return {
    currentIndex,
    elapsedSec: Number.isFinite(incoming.elapsedSec) ? Math.max(0, Math.round(incoming.elapsedSec)) : base.elapsedSec,
    answersByPartId,
    flaggedQuestionIds,
    eliminatedOptionsByPartId,
    passageHighlightsByStimulusId,
    writingDraft,
    writingDraftsByQuestionId,
    ...(Object.keys(questionTimeSecById).length > 0 ? { questionTimeSecById } : {}),
    ...(base.coachCheckedQuestionIds?.length ? { coachCheckedQuestionIds: base.coachCheckedQuestionIds } : {}),
  };
}

export function computeActiveSectionElapsedSec(
  sec: ExamSectionBlock,
  endIso: string,
  expired: boolean
): number {
  if (expired) return sec.timeLimitSec;
  if (!sec.startedAt) return Math.min(sec.timeLimitSec, Math.max(0, sec.elapsedSec || 0));
  const startMs = Date.parse(sec.startedAt);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.min(sec.timeLimitSec, Math.max(0, Math.round((endMs - startMs) / 1000)));
}

export function computeTotalSectionedElapsedSec(
  sectionState: SessionSectionState,
  nowMs = Date.now()
): number {
  let total = 0;
  for (let i = 0; i < sectionState.sections.length; i++) {
    const sec = sectionState.sections[i];
    if (sec.status === 'completed') {
      total += Math.max(0, sec.elapsedSec || 0);
    } else if (i === sectionState.currentSectionIndex && sectionState.phase === 'active' && sec.startedAt) {
      const startMs = Date.parse(sec.startedAt);
      if (Number.isFinite(startMs)) {
        const diff = Math.max(0, Math.round((nowMs - startMs) / 1000));
        total += sec.timeLimitSec > 0 ? Math.min(sec.timeLimitSec, diff) : diff;
      }
    }
  }
  return total;
}

export interface StreakSummary {
  streakDays: number;
  shieldAvailable: number;
  shieldUsedRecently: boolean;
}

/**
 * Computes study streak using Australia/Sydney calendar dates with Automatic Streak Shield:
 * 1 shield earned per 7 completed study days (max 2 stored), automatically bridging at most
 * 1 missed day so illness or school camp never wipes out a sustained systematic routine.
 */
export function computeStreakWithShield(
  sessions: readonly Pick<SessionRecord, 'status' | 'isSandbox' | 'completedAt'>[],
  nowIso?: string
): StreakSummary {
  const completedDays = new Set<string>();
  for (const s of sessions) {
    if (s.status === 'submitted' && !s.isSandbox && s.completedAt) {
      completedDays.add(getSydneyDateString(s.completedAt));
    }
  }
  if (completedDays.size === 0) {
    return { streakDays: 0, shieldAvailable: 0, shieldUsedRecently: false };
  }
  const earnedShields = Math.min(2, Math.floor(completedDays.size / 7));
  let remainingShields = earnedShields;
  let shieldUsedRecently = false;

  const todayKey = getSydneyDateString(nowIso ?? new Date());
  let cursor = completedDays.has(todayKey) ? todayKey : shiftDateString(todayKey, -1);

  // If neither today nor yesterday has a session, a shield can bridge yesterday only if 2 days ago was completed.
  if (!completedDays.has(cursor)) {
    const twoDaysAgo = shiftDateString(todayKey, -2);
    if (remainingShields > 0 && completedDays.has(twoDaysAgo)) {
      remainingShields--;
      shieldUsedRecently = true;
      cursor = twoDaysAgo;
    } else {
      return { streakDays: 0, shieldAvailable: earnedShields, shieldUsedRecently: false };
    }
  }

  let streak = 0;
  let guard = 0;
  while (guard < 400) {
    guard++;
    if (completedDays.has(cursor)) {
      streak++;
      cursor = shiftDateString(cursor, -1);
      continue;
    }
    // Check if an earned shield can bridge a single missed day inside an ongoing streak
    const prevDay = shiftDateString(cursor, -1);
    if (remainingShields > 0 && completedDays.has(prevDay)) {
      remainingShields--;
      shieldUsedRecently = true;
      cursor = prevDay;
      continue;
    }
    break;
  }

  return {
    streakDays: streak,
    shieldAvailable: remainingShields,
    shieldUsedRecently,
  };
}

/**
 * Last seven Australia/Sydney calendar days, oldest first, true when the learner finished a
 * non-sandbox session that day. Feeds the Home streak bars from real activity.
 */
export function computeWeekActivity(
  sessions: readonly Pick<SessionRecord, 'status' | 'isSandbox' | 'completedAt'>[],
  nowIso?: string
): boolean[] {
  const completedDays = new Set<string>();
  for (const s of sessions) {
    if (s.status === 'submitted' && !s.isSandbox && s.completedAt) {
      completedDays.add(getSydneyDateString(s.completedAt));
    }
  }
  const todayKey = getSydneyDateString(nowIso ?? new Date());
  return Array.from({ length: 7 }, (_, i) => completedDays.has(shiftDateString(todayKey, i - 6)));
}

export function computeSessionStreak(
  sessions: readonly Pick<SessionRecord, 'status' | 'isSandbox' | 'completedAt'>[]
): number {
  return computeStreakWithShield(sessions).streakDays;
}

export async function buildQuestionSnapshots(
  repo: AppRepository,
  questions: QuestionItem[]
): Promise<SessionQuestionSnapshot[]> {
  const stimIds = Array.from(
    new Set(questions.map((q) => q.stimulusId).filter((id): id is string => Boolean(id)))
  );
  const stimuliById = await repo.listStimuliByIds(stimIds);
  return questions.map((q, index) => {
    const stim = q.stimulusId ? stimuliById[q.stimulusId] : undefined;
    const rev = q.evidenceRevision || computeEvidenceRevision(q, stim);
    return {
      questionId: q.questionId,
      snapshotIndex: index,
      evidenceRevision: rev,
      question: structuredClone({ ...q, evidenceRevision: rev }),
      stimulus: stim ? structuredClone(stim) : undefined,
    };
  });
}

export async function resolveSessionQuestionPairs(
  repo: AppRepository,
  session: SessionRecord
): Promise<{ pairs: { question: QuestionItem; stimulus?: StimulusGroup; evidenceRevision: string }[]; usedLegacyLiveBank: boolean }> {
  const ownerId = session.studentId || 'default-student';
  const snapshots = await repo.getSessionSnapshots(ownerId, session.sessionId);
  if (snapshots.length > 0) {
    const sorted = [...snapshots].sort((a, b) => a.snapshotIndex - b.snapshotIndex);
    return {
      pairs: sorted.map((s) => ({
        question: s.question,
        stimulus: s.stimulus,
        evidenceRevision: s.evidenceRevision || computeEvidenceRevision(s.question, s.stimulus),
      })),
      usedLegacyLiveBank: false,
    };
  }

  const liveQuestions = await repo.listQuestionsByIds(session.plannedQuestionIds);
  const qById = new Map(liveQuestions.map((q) => [q.questionId, q]));
  const orderedQuestions = session.plannedQuestionIds
    .map((qid) => qById.get(qid))
    .filter((q): q is QuestionItem => Boolean(q));
  const stimIds = Array.from(
    new Set(orderedQuestions.map((q) => q.stimulusId).filter((id): id is string => Boolean(id)))
  );
  const stimuliById = await repo.listStimuliByIds(stimIds);
  return {
    pairs: orderedQuestions.map((q) => {
      const stim = q.stimulusId ? stimuliById[q.stimulusId] : undefined;
      return {
        question: q,
        stimulus: stim,
        evidenceRevision: q.evidenceRevision || computeEvidenceRevision(q, stim),
      };
    }),
    usedLegacyLiveBank: true,
  };
}

export class SessionValidationError extends Error {
  readonly statusCode = 400;
}

export function getEffectiveDeadlineMs(session: SessionRecord): number | null {
  if (session.isSandbox) return null;
  if (session.sectionState) {
    if (session.sectionState.phase === 'on_break') return null;
    const active = session.sectionState.sections[session.sectionState.currentSectionIndex];
    if (active?.deadlineAt) {
      const parsed = Date.parse(active.deadlineAt);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }
  if (session.deadlineAt) {
    const parsed = Date.parse(session.deadlineAt);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (session.timeLimitSec && session.timeLimitSec > 0 && session.startedAt) {
    const startMs = Date.parse(session.startedAt);
    if (Number.isFinite(startMs)) return startMs + session.timeLimitSec * 1000;
  }
  return null;
}

export const SUBMIT_GRACE_MS = 5_000;

export function isSessionExpired(session: SessionRecord, nowMs = Date.now()): boolean {
  if (session.status !== 'in_progress' || session.isSandbox) return false;
  const deadlineMs = getEffectiveDeadlineMs(session);
  return deadlineMs !== null && nowMs >= deadlineMs;
}

/**
 * True only after the server submit grace window has elapsed.
 * Background/read auto-expiry MUST use this so in-flight checkpoint/submit requests
 * within the grace window are never overwritten with stale answers.
 */
export function isSessionPastGrace(session: SessionRecord, nowMs = Date.now()): boolean {
  if (session.status !== 'in_progress' || session.isSandbox) return false;
  const deadlineMs = getEffectiveDeadlineMs(session);
  return deadlineMs !== null && nowMs > deadlineMs + SUBMIT_GRACE_MS;
}

export async function findActiveSessionId(repo: AppRepository, studentId: string): Promise<string | null> {
  for (const s of await repo.listActiveSessions(studentId)) {
    const resolved = await resolveOrExpireSession(repo, s);
    if (resolved.status === 'in_progress') return resolved.sessionId;
  }
  return null;
}

export async function resolveSessionForCaller(
  repo: AppRepository,
  sessionId: string,
  callerStudentId: string
): Promise<{ session: SessionRecord | null; forbidden: boolean }> {
  const own = await repo.getSession(sessionId, callerStudentId);
  if (own) return { session: own, forbidden: false };
  const anyOwner = await repo.getSession(sessionId);
  if (!anyOwner) return { session: null, forbidden: false };
  if ((anyOwner.studentId || 'default-student') !== callerStudentId) {
    return { session: anyOwner, forbidden: true };
  }
  return { session: anyOwner, forbidden: false };
}

export async function finalizeSessionRecord(input: {
  repo: AppRepository;
  session: SessionRecord;
  checkpoint: SessionCheckpoint;
  expectedRevision?: number;
  assisted: boolean;
  completedAtIso: string;
  expiredAutoSubmitted?: boolean;
  rejectValidationErrors?: boolean;
}): Promise<{
  alreadySubmitted: boolean;
  session: SessionRecord;
  submissionSummary: SessionSubmissionPayload;
}> {
  const {
    repo,
    session,
    checkpoint,
    expectedRevision,
    assisted,
    completedAtIso,
    expiredAutoSubmitted = false,
    rejectValidationErrors = true,
  } = input;

  if (session.status === 'submitted' && session.submissionSummary) {
    return {
      alreadySubmitted: true,
      session,
      submissionSummary: session.submissionSummary,
    };
  }

  const ownerId = session.studentId || 'default-student';
  let nextSectionState: SessionSectionState | undefined;
  let effectiveCheckpoint = checkpoint;
  if (session.sectionState) {
    nextSectionState = structuredClone(session.sectionState);
    const activeSec = nextSectionState.sections[nextSectionState.currentSectionIndex];
    if (activeSec && activeSec.status !== 'completed') {
      activeSec.status = 'completed';
      activeSec.completedAt = completedAtIso;
      activeSec.elapsedSec = computeActiveSectionElapsedSec(activeSec, completedAtIso, expiredAutoSubmitted);
      if (expiredAutoSubmitted) activeSec.expiredAutoAdvanced = true;
    }
    nextSectionState.breakStartedAt = undefined;
    const totalSectionElapsed = nextSectionState.sections.reduce(
      (sum, b) => sum + (b.status === 'completed' ? b.elapsedSec : 0),
      0
    );
    effectiveCheckpoint = {
      ...checkpoint,
      elapsedSec: totalSectionElapsed,
    };
  }

  const answersByPartId = effectiveCheckpoint.answersByPartId || {};
  const { pairs } = await resolveSessionQuestionPairs(repo, session);

  const allValidationErrors: string[] = [];
  const reviewResults: Record<string, MarkingResult[]> = {};

  for (const { question } of pairs) {
    if (question.formatType === 'WRIT_TYPED_TASK') {
      reviewResults[question.questionId] = [];
      continue;
    }
    const { results, validationErrors } = gradeSubmission(question, answersByPartId);
    if (validationErrors.length > 0) {
      allValidationErrors.push(...validationErrors);
    }
    reviewResults[question.questionId] = results;
  }

  if (rejectValidationErrors && allValidationErrors.length > 0) {
    throw new SessionValidationError(allValidationErrors.join(' '));
  }

  const touchedSkillIds = Array.from(
    new Set(
      pairs.flatMap((p) =>
        p.question.formatType === 'WRIT_TYPED_TASK' ? [] : p.question.parts.map((pt) => pt.skillId)
      )
    )
  );
  const [configData, skillStates, questionMemory, recentBySkill, evidenceMap] = await Promise.all([
    repo.getActiveConfig(),
    repo.getSkillStates(ownerId),
    repo.getQuestionMemory(ownerId),
    repo.listRecentAttemptsForSkills
      ? repo.listRecentAttemptsForSkills(ownerId, touchedSkillIds, 20)
      : repo.listPartAttempts(200, ownerId, false).then((rows) => {
          const map = new Map<string, boolean[]>();
          for (const a of rows) {
            const list = map.get(a.skillId);
            if (list) list.push(a.isCorrect);
            else map.set(a.skillId, [a.isCorrect]);
          }
          return map;
        }),
    repo.getQuestionEvidence(ownerId),
  ]);

  const totalPartsCount = pairs.reduce((acc, p) => acc + p.question.parts.length, 0);
  const perPartTimeSec = Math.max(
    5,
    Math.round((effectiveCheckpoint.elapsedSec || 60) / Math.max(1, totalPartsCount))
  );
  const recordedQuestionTimes = effectiveCheckpoint.questionTimeSecById || {};

  let repairsCleared = 0;
  let newRepairs = 0;
  let timeTrapCount = 0;
  let rushedMissCount = 0;

  const newAttempts: PartAttemptRecord[] = [];
  const updatedSkillsMap = new Map<string, SkillState>();
  const updatedMemoryMap = new Map<string, QuestionMemoryState>();
  const updatedEvidenceMap = new Map<string, QuestionMasteryEvidence>();
  const writingSubmissionsToSave: {
    submissionId: string;
    studentId: string;
    sessionId: string;
    questionId: string;
    planNotes: string;
    responseText: string;
    wordCount: number;
    timeSpentSec: number;
    deterministicMetricsJson: string;
    submittedAt: string;
  }[] = [];

  const writingReview: {
    submissionId: string;
    questionId: string;
    metrics: WritingDeterministicMetrics;
    evaluations: WritingEvaluationRecord[];
    responseText?: string;
    planNotes?: string;
  }[] = [];

  let totalObjectiveSlots = 0;
  let correctObjectiveSlots = 0;
  let savedWritingSubmission: SessionSubmissionPayload['writingSubmission'];

  for (const { question, evidenceRevision } of pairs) {
    if (question.formatType === 'WRIT_TYPED_TASK') {
      const keyedDraft = effectiveCheckpoint.writingDraftsByQuestionId?.[question.questionId];
      const responseText = keyedDraft?.responseText ?? effectiveCheckpoint.writingDraft?.responseText ?? '';
      const planNotes = keyedDraft?.planNotes ?? effectiveCheckpoint.writingDraft?.planNotes ?? '';
      const spec = question.writingSpec || {
        genre: 'essay',
        audience: 'General',
        purpose: 'Inform',
        recommendedWordRange: [200, 450],
        timeLimitSec: 1800,
      };
      const metrics = computeWritingMetrics(spec, responseText);
      const submissionId = `wsub_${session.sessionId}_${question.questionId}`.slice(0, 120);
      const writSec = nextSectionState?.sections.find((s) => s.section === 'WRIT');
      const writTimeSpentSec = writSec ? writSec.elapsedSec : (effectiveCheckpoint.elapsedSec || 0);
      const subRecord = {
        submissionId,
        studentId: ownerId,
        sessionId: session.sessionId,
        questionId: question.questionId,
        planNotes,
        responseText,
        wordCount: metrics.wordCount,
        timeSpentSec: writTimeSpentSec,
        deterministicMetricsJson: JSON.stringify(metrics),
        submittedAt: completedAtIso,
      };
      if (!session.isSandbox) {
        writingSubmissionsToSave.push(subRecord);
        savedWritingSubmission = {
          submissionId: subRecord.submissionId,
          sessionId: subRecord.sessionId,
          questionId: subRecord.questionId,
          planNotes: subRecord.planNotes,
          responseText: subRecord.responseText,
          wordCount: subRecord.wordCount,
          timeSpentSec: subRecord.timeSpentSec,
          deterministicMetricsJson: subRecord.deterministicMetricsJson,
          submittedAt: subRecord.submittedAt,
          evaluations: [],
        };
      }
      writingReview.push({
        submissionId,
        questionId: question.questionId,
        metrics,
        evaluations: [],
        responseText,
        planNotes,
      });
      continue;
    }

    const qResults = reviewResults[question.questionId] || [];
    const allPartsCorrect = qResults.length > 0 && qResults.every((r) => r.isCorrect);
    const prevMem =
      updatedMemoryMap.get(question.questionFamilyId) || questionMemory[question.questionFamilyId];
    const isSpacedReview = Boolean(prevMem && Date.parse(prevMem.nextDueAt) <= Date.now());
    const rawQTime = recordedQuestionTimes[question.questionId];
    const hasRealQTime = typeof rawQTime === 'number' && Number.isFinite(rawQTime) && rawQTime > 0;
    const partCount = Math.max(1, question.parts.length);
    const questionPartTimeSec = hasRealQTime
      ? Math.max(1, Math.min(Math.max(effectiveCheckpoint.elapsedSec || 3600, 3600), Math.round(rawQTime / partCount)))
      : perPartTimeSec;

    if (hasRealQTime && !allPartsCorrect) {
      const targetSum = question.parts.reduce((s, p) => s + (p.targetTimeSec || 60), 0);
      if (rawQTime >= Math.max(90, targetSum * 1.8)) {
        timeTrapCount++;
      } else if (rawQTime <= 15 && qResults.some((r) => r.selectedAnswer !== null)) {
        rushedMissCount++;
      }
    }

    for (let i = 0; i < question.parts.length; i++) {
      const part = question.parts[i];
      const resItem = qResults.find((r) => r.partId === part.partId);
      const isCorrect = Boolean(resItem?.isCorrect);
      totalObjectiveSlots++;
      if (isCorrect) correctObjectiveSlots++;

      newAttempts.push({
        attemptId: `att_${session.sessionId}_${part.partId}`.slice(0, 120),
        studentId: ownerId,
        sessionId: session.sessionId,
        questionId: question.questionId,
        questionFamilyId: question.questionFamilyId,
        questionVersion: question.version,
        evidenceRevision,
        partId: part.partId,
        skillId: part.skillId,
        difficultyAtAttempt: part.difficultyCalibrated ?? part.difficultyInitial,
        selectedAnswer: resItem?.selectedAnswer ?? null,
        isCorrect,
        timeSpentSec: questionPartTimeSec,
        isSpacedReview,
        isSandbox: Boolean(session.isSandbox),
        isLegacy: false,
        assisted,
        ...(part.trapTags && part.trapTags.length > 0 ? { trapTags: part.trapTags } : {}),
        createdAt: completedAtIso,
      });

      const isIsolatedBenchmarkItem =
        question.poolType === 'benchmark_holdout' ||
        (session.mode === 'benchmark_exam' && question.poolType === 'official_calibration');

      if (!session.isSandbox && !isIsolatedBenchmarkItem) {
        const prevSkill = updatedSkillsMap.get(part.skillId) || skillStates[part.skillId];
        const nextSkillState = updateSkillState({
          prevSkillState: prevSkill,
          skillId: part.skillId,
          isCorrect,
          timeSpentSec: questionPartTimeSec,
          targetTimeSec: part.targetTimeSec,
          config: configData.config,
          nowIso: completedAtIso,
        });
        const priorForSkill = recentBySkill.get(part.skillId) || [];
        const recentForSkill = [isCorrect, ...priorForSkill];
        recentBySkill.set(part.skillId, recentForSkill);
        nextSkillState.plateauStatus = detectPlateauStatus({
          recentIsCorrectDesc: recentForSkill,
          ewmaAccuracy: nextSkillState.ewmaAccuracy,
          config: configData.config,
        });
        updatedSkillsMap.set(part.skillId, nextSkillState);
      }
    }

    const skipPracticeMastery =
      question.poolType === 'benchmark_holdout' ||
      question.poolType === 'official_calibration';

    if (!session.isSandbox && !skipPracticeMastery) {
      let nextEv: QuestionMasteryEvidence | undefined;
      if (question.qcStatus === 'active') {
        const evKey = buildEvidenceKey(question.questionFamilyId, evidenceRevision);
        const prevEv = updatedEvidenceMap.get(evKey) || evidenceMap[evKey];
        nextEv = advanceQuestionEvidence({
          prev: prevEv,
          question,
          evidenceRevision,
          allPartsClean: allPartsCorrect,
          assisted,
          isSandbox: false,
          submittedAtIso: completedAtIso,
          policy: configData.config.masteryPolicy,
        });
        if (prevEv?.status === 'needs_repair' && nextEv.status !== 'needs_repair') {
          repairsCleared++;
        } else if (prevEv?.status !== 'needs_repair' && nextEv.status === 'needs_repair') {
          newRepairs++;
        }
        updatedEvidenceMap.set(evKey, nextEv);
      }

      const nextMemory = updateFamilyMemoryOnce({
        prevMemory: prevMem,
        questionFamilyId: question.questionFamilyId,
        allPartsCorrect,
        config: configData.config,
        nowIso: completedAtIso,
        lastEvidenceStatus: nextEv?.status,
      });
      updatedMemoryMap.set(question.questionFamilyId, nextMemory);
    }
  }

  const savedSkillStates = !session.isSandbox ? Array.from(updatedSkillsMap.values()) : [];
  const savedQuestionMemory = !session.isSandbox ? Array.from(updatedMemoryMap.values()) : [];
  const savedEvidence = !session.isSandbox ? Array.from(updatedEvidenceMap.values()) : [];
  const savedAttempts = !session.isSandbox ? newAttempts : [];

  const submissionSummary: SessionSubmissionPayload = {
    ok: true,
    correctSlots: correctObjectiveSlots,
    totalSlots: totalObjectiveSlots,
    completedAt: completedAtIso,
    checkpoint: effectiveCheckpoint,
    attempts: savedAttempts,
    skillStates: savedSkillStates,
    questionMemory: savedQuestionMemory,
    evidenceUpdates: savedEvidence,
    writingSubmission: savedWritingSubmission,
    reviewResults,
    ...(Object.keys(recordedQuestionTimes).length > 0 ? { questionTimeSecById: recordedQuestionTimes } : {}),
    sessionImpact: {
      repairsCleared,
      newRepairs,
      timeTrapCount,
      rushedMissCount,
    },
    writingReview,
  };

  const finalized = await repo.finalizeSessionAtomically({
    sessionId: session.sessionId,
    studentId: ownerId,
    checkpoint: effectiveCheckpoint,
    sectionState: nextSectionState,
    expectedRevision,
    correctSlots: correctObjectiveSlots,
    totalSlots: totalObjectiveSlots,
    completedAtIso,
    expiredAutoSubmitted,
    submissionSummary,
    attempts: savedAttempts,
    skillStates: savedSkillStates,
    questionMemory: savedQuestionMemory,
    evidenceUpdates: savedEvidence,
    writingSubmissions: writingSubmissionsToSave,
  });

  // Automatically persist the official BenchmarkReportRecord for completed benchmark exams
  if (!session.isSandbox && finalized.session.mode === 'benchmark_exam') {
    try {
      const existingReport = await repo.getBenchmarkReport(finalized.session.sessionId, ownerId);
      if (!existingReport) {
        const report = buildBenchmarkReportRecord({
          session: finalized.session,
          questions: pairs.map((p) => p.question),
          reviewResults,
          writingReview,
        });
        await repo.saveBenchmarkReport(report);
      }
    } catch (err) {
      console.error('Failed to persist benchmark report on finalize:', err);
    }
  }

  // Keep today's cached daily difficulty calibration fresh immediately after practice finishes
  if (!session.isSandbox && savedSkillStates.length > 0 && finalized.session.mode !== 'benchmark_exam') {
    try {
      const todayKey = getSydneyDateString(completedAtIso);
      const existingPlan = await repo.getDailyFocusPlan(ownerId, todayKey);
      if (existingPlan) {
        const mergedSkills: Record<string, SkillState> = { ...skillStates };
        for (const st of savedSkillStates) mergedSkills[st.skillId] = st;
        const recentAttempts = await repo.listPartAttempts(60, ownerId, false);
        const sectionDifficulty = computeSectionDifficultyCalibration({
          skillStates: mergedSkills,
          recentAttempts,
        });
        await repo.saveDailyFocusPlan(ownerId, {
          ...existingPlan,
          sectionDifficulty,
          algorithmAdjustments: {
            ...(existingPlan.algorithmAdjustments || {}),
            zpdDifficultyOffset: deriveOverallZpdOffset(sectionDifficulty),
          },
        });
      }
    } catch {
      // Non-critical cache refresh; never fail session submission
    }
  }

  return finalized;
}

export async function ensureBenchmarkReportForSession(
  repo: AppRepository,
  sessionId: string,
  studentId: string,
  afterMark = false
): Promise<BenchmarkReportRecord | null> {
  const existing = await repo.getBenchmarkReport(sessionId, studentId);
  if (existing && (!afterMark || existing.writingStatus === 'graded')) return existing;

  const session = await repo.getSession(sessionId, studentId);
  if (session?.mode !== 'benchmark_exam' || session.status !== 'submitted' || session.isSandbox) return null;

  const { pairs } = await resolveSessionQuestionPairs(repo, session);
  let reviewResults: Record<string, MarkingResult[]> = {};
  if (session.submissionSummary?.reviewResults) {
    reviewResults = session.submissionSummary.reviewResults;
  } else {
    const answers = session.checkpoint?.answersByPartId ?? {};
    for (const pair of pairs) {
      if (pair.question.formatType === 'WRIT_TYPED_TASK') {
        reviewResults[pair.question.questionId] = [];
        continue;
      }
      reviewResults[pair.question.questionId] = gradeSubmission(pair.question, answers).results;
    }
  }

  const writingReview = await repo.listWritingSubmissions(studentId, session.sessionId);

  const built = buildBenchmarkReportRecord({
    session,
    questions: pairs.map((p) => p.question),
    reviewResults,
    writingReview,
  });
  await repo.saveBenchmarkReport(built);
  return built;
}

// Also strip estimates and stale coaching from legacy reports saved before marking.
export function publicSitting(report: BenchmarkReportRecord): BenchmarkSitting {
  if (report.writingStatus === 'graded') return report;
  const { sessionId, batchId, batchLabel, completedAtIso, writingSubmissionId, writingStatus } = report;
  return { sessionId, batchId, batchLabel, completedAtIso, writingSubmissionId, writingStatus };
}

/** Include legacy submitted benchmarks that pre-date persisted reports. */
export async function backfillBenchmarkReports(
  repo: AppRepository,
  studentId: string,
  savedReports: BenchmarkReportRecord[],
  sessions: Pick<SessionRecord, 'sessionId' | 'mode' | 'status' | 'isSandbox'>[]
): Promise<BenchmarkReportRecord[]> {
  const savedIds = new Set(savedReports.map((r) => r.sessionId));
  const missing = sessions.filter((s) =>
    s.mode === 'benchmark_exam' && s.status === 'submitted' && !s.isSandbox && !savedIds.has(s.sessionId)
  );
  // The history window can contain more benchmark exams than the report page.
  // Fetch older saved reports together before rebuilding genuinely missing ones.
  const olderReports = await repo.listBenchmarkReportsBySessionIds(studentId, missing.map((s) => s.sessionId));
  const reports = [...savedReports, ...olderReports];
  for (const r of olderReports) savedIds.add(r.sessionId);
  for (const s of missing) {
    if (savedIds.has(s.sessionId)) continue;
    const report = await ensureBenchmarkReportForSession(repo, s.sessionId, studentId);
    if (report) reports.push(report);
  }
  return reports.sort((a, b) => Date.parse(b.completedAtIso) - Date.parse(a.completedAtIso));
}

/**
 * Computes whether a learner is currently locked out from starting another benchmark exam.
 * - First benchmark (no completed benchmarks yet) is always unlocked.
 * - After completing a benchmark, requires `requiredCorrectPracticeAnswers` (default 100) live
 *   non-sandbox correct practice/drill/mock answers earned strictly after the latest benchmark.
 * - Admin unlock override (`learnerPrefs.benchmarkUnlockOverrideAtIso >= latestCompletedIso`)
 *   bypasses the lockout for the next benchmark and automatically re-arms once that benchmark completes.
 */
export async function computeBenchmarkLockStatus(input: {
  repo: AppRepository;
  studentId: string;
  config: LearningConfig;
  learnerPrefs?: LearnerPreferences | null;
  reports?: BenchmarkReportRecord[];
  recentSessions?: Pick<SessionRecord, 'mode' | 'status' | 'isSandbox' | 'completedAt'>[];
}): Promise<BenchmarkLockStatus> {
  const { repo, studentId, config } = input;
  const requiredCorrect = Math.max(
    0,
    Math.round(
      config.benchmarkPolicy?.requiredCorrectPracticeAnswers ??
        DEFAULT_BENCHMARK_POLICY.requiredCorrectPracticeAnswers
    )
  );
  const prefs =
    input.learnerPrefs !== undefined
      ? input.learnerPrefs
      : await repo.getLearnerPreferences(studentId);
  const reports = input.reports ?? (await repo.listBenchmarkReports(studentId, 50));

  let latestCompletedMs = 0;
  let latestCompletedIso: string | null = null;
  for (const r of reports) {
    const ms = Date.parse(r.completedAtIso);
    if (Number.isFinite(ms) && ms > latestCompletedMs) {
      latestCompletedMs = ms;
      latestCompletedIso = r.completedAtIso;
    }
  }
  if (!latestCompletedIso) {
    const summaries = input.recentSessions ?? await repo.listSessionSummaries(50, studentId, false);
    for (const s of summaries) {
      if (s.mode === 'benchmark_exam' && s.status === 'submitted' && !s.isSandbox && s.completedAt) {
        const ms = Date.parse(s.completedAt);
        if (Number.isFinite(ms) && ms > latestCompletedMs) {
          latestCompletedMs = ms;
          latestCompletedIso = s.completedAt;
        }
      }
    }
  }

  const overrideIso = prefs?.benchmarkUnlockOverrideAtIso ?? null;
  const overrideMs = overrideIso ? Date.parse(overrideIso) : NaN;

  if (!latestCompletedIso || requiredCorrect === 0) {
    return {
      isLocked: false,
      requiredCorrect,
      earnedCorrect: 0,
      remainingCorrect: 0,
      lastBenchmarkCompletedAtIso: latestCompletedIso,
      adminUnlocked: false,
      adminUnlockOverrideAtIso: overrideIso,
    };
  }

  const { correctPracticeAnswers } = await repo.getBenchmarkUnlockProgress(studentId, latestCompletedIso);
  const earnedCorrect = Math.max(0, correctPracticeAnswers);
  const remainingCorrect = Math.max(0, requiredCorrect - earnedCorrect);
  const adminUnlocked = Number.isFinite(overrideMs) && overrideMs >= latestCompletedMs;
  const isLocked = !adminUnlocked && remainingCorrect > 0;

  return {
    isLocked,
    requiredCorrect,
    earnedCorrect,
    remainingCorrect,
    lastBenchmarkCompletedAtIso: latestCompletedIso,
    adminUnlocked,
    adminUnlockOverrideAtIso: overrideIso,
  };
}

export async function resolveOrExpireSession(
  repo: AppRepository,
  session: SessionRecord
): Promise<SessionRecord> {
  if (!isSessionPastGrace(session)) return session;

  let target = session;
  const ownerId = target.studentId || 'default-student';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (target.status === 'submitted') return target;

    if (
      target.sectionState &&
      target.sectionState.phase === 'active' &&
      target.sectionState.currentSectionIndex < target.sectionState.sections.length - 1
    ) {
      const targetIdx = target.sectionState.currentSectionIndex;
      try {
        const updated = await repo.updateSessionProgressState(
          target.sessionId,
          ownerId,
          (s) => {
            if (
              !s.sectionState ||
              s.sectionState.phase !== 'active' ||
              s.sectionState.currentSectionIndex !== targetIdx ||
              targetIdx >= s.sectionState.sections.length - 1
            ) {
              return;
            }
            const sec = s.sectionState.sections[targetIdx];
            const completedAt = sec.deadlineAt || new Date().toISOString();
            sec.status = 'completed';
            sec.completedAt = completedAt;
            sec.elapsedSec = sec.timeLimitSec;
            sec.expiredAutoAdvanced = true;
            const nextSec = s.sectionState.sections[targetIdx + 1];
            s.sectionState.currentSectionIndex = targetIdx + 1;
            s.sectionState.phase = 'on_break';
            s.sectionState.breakStartedAt = completedAt;
            s.deadlineAt = undefined;
            const totalElapsed = computeTotalSectionedElapsedSec(s.sectionState);
            s.checkpoint = {
              ...(s.checkpoint || {
                currentIndex: 0,
                elapsedSec: 0,
                answersByPartId: {},
                flaggedQuestionIds: [],
              }),
              currentIndex: nextSec.startIndex,
              elapsedSec: totalElapsed,
            };
          },
          target.checkpointRevision ?? 1
        );
        return updated.session;
      } catch (err) {
        if (err instanceof RevisionConflictError && attempt === 0) {
          const fresh = await repo.getSession(target.sessionId, target.studentId);
          if (fresh) {
            target = fresh;
            if (!isSessionPastGrace(target)) return target;
            continue;
          }
        }
        throw err;
      }
    }

    const activeDeadlineIso =
      target.sectionState?.sections[target.sectionState.currentSectionIndex]?.deadlineAt;
    const deadlineMs = getEffectiveDeadlineMs(target);
    const completedAtIso =
      activeDeadlineIso ||
      target.deadlineAt ||
      (deadlineMs !== null ? new Date(deadlineMs).toISOString() : new Date().toISOString());
    const baseCheckpoint: SessionCheckpoint = target.checkpoint
      ? {
          ...target.checkpoint,
          elapsedSec: target.timeLimitSec ?? target.checkpoint.elapsedSec ?? 0,
        }
      : {
          currentIndex: 0,
          elapsedSec: target.timeLimitSec ?? 0,
          answersByPartId: {},
          flaggedQuestionIds: [],
        };

    try {
      const finalized = await finalizeSessionRecord({
        repo,
        session: target,
        checkpoint: baseCheckpoint,
        expectedRevision: target.checkpointRevision ?? 1,
        assisted: false,
        completedAtIso,
        expiredAutoSubmitted: true,
        rejectValidationErrors: false,
      });
      return finalized.session;
    } catch (err) {
      if (err instanceof RevisionConflictError && attempt === 0) {
        const fresh = await repo.getSession(target.sessionId, target.studentId);
        if (fresh) {
          target = fresh;
          if (!isSessionPastGrace(target)) return target;
          continue;
        }
      }
      throw err;
    }
  }
  return target;
}
