import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../../server.ts';
import type { BankImportManifest, QuestionItem, SessionRecord, StudentQuestionView } from '../shared/contracts.ts';
import { AUTH_COOKIE_NAME, signSessionToken } from './auth.ts';
import { MemoryRepository } from './storage/memoryRepository.ts';

function cookieFor(sub: string): string {
  const token = signSessionToken({
    role: 'student',
    studentId: `google_${sub}`,
    email: `${sub}@gmail.com`,
    authMethod: 'google',
    googleSub: sub,
  });
  return `${AUTH_COOKIE_NAME}=${token}`;
}

function makeMathQuestion(idx: number, diff: number, trapTags: string[] = []): QuestionItem {
  return {
    questionId: `2026-11-30_b01_math_${String(idx).padStart(2, '0')}_v1`,
    questionFamilyId: `2026-11-30_b01_math_${String(idx).padStart(2, '0')}`,
    version: 1,
    section: 'MATH',
    formatType: 'MATH_MCQ_5',
    poolType: 'practice',
    qcStatus: 'active',
    parts: [
      {
        partId: `p_math_${idx}`,
        partIndex: 0,
        promptText: `Solve item ${idx}`,
        skillId: 'MATH.NUM.NUMBER_SEQUENCES',
        difficultyInitial: diff,
        targetTimeSec: 60,
        cognitiveDemand: 'apply_procedural',
        trapTags,
        options: [
          { key: 'A', text: '10' },
          { key: 'B', text: '20' },
          { key: 'C', text: '30' },
          { key: 'D', text: '40' },
          { key: 'E', text: '50' },
        ],
        correctAnswerKey: 'A',
        workedExplanation: `Answer for ${idx} is A.`,
        distractorRationales: { B: 'Off by a factor of 2.' },
      },
    ],
    provenance: { sourceType: 'human_authored', verifierAgreed: true, auditorReviewed: true },
  };
}

async function startServer() {
  const repo = new MemoryRepository();
  const manifest: BankImportManifest = {
    manifestVersion: '1.0',
    batchLabel: '2026-11-30_b01',
    defaultPoolType: 'practice',
    defaultQcStatus: 'active',
    stimuli: [],
    questions: [
      makeMathQuestion(1, 4.1, ['unit_conversion_slip']),
      makeMathQuestion(2, 4.2, ['unit_conversion_slip']),
      makeMathQuestion(3, 4.6, ['reverse_operation_trap']),
      makeMathQuestion(4, 4.8, ['unit_conversion_slip']),
    ],
  };
  await repo.initAndSeedIfEmpty(manifest);
  const { app } = await createApp({ repo, skipSeed: false, skipVite: true });
  const server = await new Promise<http.Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port.');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const call = (path: string, init: { method?: string; cookie?: string; body?: unknown } = {}) =>
    fetch(`${baseUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(init.cookie ? { Cookie: init.cookie } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  return {
    repo,
    call,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test('Session creation returns stripped questions for 0ms launch, Coach Mode locks checked answers, and timing/traps flow to review & progress', async () => {
  const srv = await startServer();
  try {
    const alice = cookieFor('coach_alice');

    // 1. Create a Coach Mode section drill -> returns stripped questions directly
    const createRes = await srv.call('/api/student/sessions', {
      method: 'POST',
      cookie: alice,
      body: {
        mode: 'section_drill',
        sectionFilter: 'MATH',
        questionCount: 3,
        coachMode: true,
      },
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      sessionId: string;
      session: SessionRecord;
      questions: StudentQuestionView[];
    };
    assert.equal(created.session.coachMode, true);
    assert.equal(created.questions.length, 3);
    // Zero answer-key leakage on creation payload
    assert.equal(JSON.stringify(created.questions).includes('correctAnswerKey'), false);
    assert.equal(JSON.stringify(created.questions).includes('workedExplanation'), false);

    const q1 = created.questions[0];
    const q2 = created.questions[1];
    const q3 = created.questions[2];
    const p1 = q1.parts[0].partId;
    const p2 = q2.parts[0].partId;
    const p3 = q3.parts[0].partId;

    // 2. Coach check refuses unanswered question (400)
    const emptyCheck = await srv.call(`/api/student/sessions/${created.sessionId}/coach-check`, {
      method: 'POST',
      cookie: alice,
      body: { questionId: q1.questionId, answersByPartId: {}, expectedRevision: 1 },
    });
    assert.equal(emptyCheck.status, 400);

    // 3. Coach check grades q1 (wrong pick B), returns explanation + distractor rationale, and locks it
    const checkRes = await srv.call(`/api/student/sessions/${created.sessionId}/coach-check`, {
      method: 'POST',
      cookie: alice,
      body: { questionId: q1.questionId, answersByPartId: { [p1]: 'B' }, expectedRevision: 1 },
    });
    assert.equal(checkRes.status, 200);
    const checked = (await checkRes.json()) as {
      results: { isCorrect: boolean; correctAnswerKey: string; distractorRationale?: string }[];
      checkpointRevision: number;
      coachCheckedQuestionIds: string[];
    };
    assert.equal(checked.results[0].isCorrect, false);
    assert.equal(checked.results[0].correctAnswerKey, 'A');
    assert.equal(checked.results[0].distractorRationale, 'Off by a factor of 2.');
    assert.deepEqual(checked.coachCheckedQuestionIds, [q1.questionId]);

    // 4. Attempting to tamper with locked q1 via checkpoint keeps B locked while saving q2 & q3 + dwell times
    const cpRes = await srv.call(`/api/student/sessions/${created.sessionId}/checkpoint`, {
      method: 'PATCH',
      cookie: alice,
      body: {
        expectedRevision: checked.checkpointRevision,
        checkpoint: {
          currentIndex: 2,
          elapsedSec: 210,
          answersByPartId: { [p1]: 'A', [p2]: 'B', [p3]: 'B' },
          flaggedQuestionIds: [],
          questionTimeSecById: {
            [q1.questionId]: 140, // time trap (>= 1.8 * 60s and missed)
            [q2.questionId]: 10,  // rushed miss (<= 15s and missed)
            [q3.questionId]: 55,
          },
        },
      },
    });
    assert.equal(cpRes.status, 200);
    const cpSaved = (await cpRes.json()) as { checkpointRevision: number };

    // Reload mid-session only reveals q1's coachReviewResults, never unchecked q2/q3
    const midGet = await srv.call(`/api/student/sessions/${created.sessionId}`, { cookie: alice });
    assert.equal(midGet.status, 200);
    const midDetail = (await midGet.json()) as {
      session: SessionRecord;
      coachReviewResults?: Record<string, unknown>;
    };
    assert.equal(midDetail.session.checkpoint?.answersByPartId[p1], 'B', 'locked Coach Mode answer cannot be changed');
    assert.ok(midDetail.coachReviewResults?.[q1.questionId]);
    assert.equal(midDetail.coachReviewResults?.[q2.questionId], undefined);

    // 5. Submit session -> captures real dwell times, sessionImpact (1 time trap, 1 rushed miss), and trapTags
    const submitRes = await srv.call(`/api/student/sessions/${created.sessionId}/submit`, {
      method: 'POST',
      cookie: alice,
      body: {
        expectedRevision: cpSaved.checkpointRevision,
        checkpoint: {
          currentIndex: 2,
          elapsedSec: 210,
          answersByPartId: { [p1]: 'B', [p2]: 'B', [p3]: 'B' },
          flaggedQuestionIds: [],
          questionTimeSecById: {
            [q1.questionId]: 140,
            [q2.questionId]: 10,
            [q3.questionId]: 55,
          },
        },
      },
    });
    assert.equal(submitRes.status, 200);
    const submitted = (await submitRes.json()) as {
      sessionImpact?: { timeTrapCount: number; rushedMissCount: number; newRepairs: number };
      questionTimeSecById?: Record<string, number>;
    };
    assert.equal(submitted.sessionImpact?.timeTrapCount, 1);
    assert.equal(submitted.sessionImpact?.rushedMissCount, 1);
    assert.equal(submitted.sessionImpact?.newRepairs, 3);
    assert.equal(submitted.questionTimeSecById?.[q1.questionId], 140);

    // 6. Progress endpoint surfaces recurring trapTags (>=2 misses)
    const progRes = await srv.call('/api/student/progress?view=summary', { cookie: alice });
    assert.equal(progRes.status, 200);
    const prog = (await progRes.json()) as {
      recurringTraps?: { tag: string; section: string; missCount: number }[];
    };
    assert.ok(prog.recurringTraps && prog.recurringTraps.length >= 1);
    assert.equal(prog.recurringTraps[0].tag, 'unit_conversion_slip');
    assert.ok(prog.recurringTraps[0].missCount >= 2);

    // 7. Dashboard includes sectionDifficulty calibration & streakShield fields
    const dashRes = await srv.call('/api/student/dashboard?view=summary', { cookie: alice });
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as {
      streakDays: number;
      streakShieldAvailable?: number;
      dailyFocusPlan?: { sectionDifficulty?: Record<string, { tier: string }> };
    };
    assert.equal(dash.streakDays, 1);
    assert.equal(dash.streakShieldAvailable, 0);
    assert.ok(dash.dailyFocusPlan?.sectionDifficulty?.MATH?.tier);
  } finally {
    await srv.close();
  }
});
