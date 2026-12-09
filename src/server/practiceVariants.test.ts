import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { QuestionItem } from '../shared/contracts.ts';
import { createApp } from './app.ts';
import {
  GEMINI_PRACTICE_GEN_FALLBACK_MODEL,
  GEMINI_PRACTICE_GEN_MODEL,
  getGeminiPracticeGenFallbackModel,
  getGeminiPracticeGenModel,
  normalizeGeminiError,
} from './geminiClient.ts';
import {
  generatePracticeVariantsWithGemini,
  isQuestionEligibleForPracticeVariants,
  normalizeGeneratedPracticeVariants,
} from './geminiPracticeVariants.ts';
import {
  enforcePracticeGenRateLimit,
  PRACTICE_GEN_PER_DAY_LIMIT,
  PRACTICE_GEN_PER_MINUTE_LIMIT,
  SlidingWindowRateLimiter,
} from './rateLimit.ts';
import { MemoryRepository } from './storage/memoryRepository.ts';

function makeSeedMathQuestion(): QuestionItem {
  return {
    questionId: 'seed_math_01',
    questionFamilyId: 'fam_math_01',
    version: 1,
    section: 'MATH',
    formatType: 'MATH_MCQ_5',
    poolType: 'practice',
    qcStatus: 'active',
    parts: [
      {
        partId: 'seed_math_01_p1',
        partIndex: 0,
        promptText: 'Maya spent 1/3 of her money on a book and 1/4 of the remainder on a pen. She had $18 left. How much did she start with?',
        skillId: 'MATH.FRAC.FRACTION_CHAINS',
        difficultyInitial: 3.5,
        targetTimeSec: 65,
        cognitiveDemand: 'apply_procedural',
        options: [
          { key: 'A', text: '$24' },
          { key: 'B', text: '$30' },
          { key: 'C', text: '$36' },
          { key: 'D', text: '$42' },
          { key: 'E', text: '$48' },
        ],
        correctAnswerKey: 'C',
        workedExplanation:
          'After spending 1/3, 2/3 remains. Spending 1/4 of that leaves 3/4 of 2/3 = 1/2. Since 1/2 is $18, she started with $36.',
      },
    ],
    provenance: {
      sourceType: 'human_authored',
      verifierAgreed: true,
      auditorReviewed: true,
    },
  };
}

function makeSeedThinkQuestion(): QuestionItem {
  return {
    questionId: 'seed_think_01',
    questionFamilyId: 'fam_think_01',
    version: 1,
    section: 'THINK',
    formatType: 'THINK_MCQ_4',
    poolType: 'practice',
    qcStatus: 'active',
    parts: [
      {
        partId: 'seed_think_01_p1',
        partIndex: 0,
        promptText: 'All swans in the reserve are black. None of the black birds nest near the pier. Which statement must be true?',
        skillId: 'THINK.DEDUCT.SET_SYLLOGISMS',
        difficultyInitial: 3.2,
        targetTimeSec: 55,
        cognitiveDemand: 'analyze_infer',
        options: [
          { key: 'A', text: 'Some swans nest near the pier.' },
          { key: 'B', text: 'No swans in the reserve nest near the pier.' },
          { key: 'C', text: 'All black birds are swans.' },
          { key: 'D', text: 'Birds near the pier are white.' },
        ],
        correctAnswerKey: 'B',
        workedExplanation: 'Swans are a subset of black birds, and black birds are disjoint from pier nesters, so no swans nest near the pier.',
      },
    ],
    provenance: {
      sourceType: 'human_authored',
      verifierAgreed: true,
      auditorReviewed: true,
    },
  };
}

test('practice generator defaults to gemini-4-hydrogen and honors env override', () => {
  assert.equal(GEMINI_PRACTICE_GEN_MODEL, 'gemini-4-hydrogen');
  const prev = process.env.GEMINI_PRACTICE_GEN_MODEL;
  try {
    delete process.env.GEMINI_PRACTICE_GEN_MODEL;
    assert.equal(getGeminiPracticeGenModel(), 'gemini-4-hydrogen');
    process.env.GEMINI_PRACTICE_GEN_MODEL = 'gemini-4-hydrogen-custom';
    assert.equal(getGeminiPracticeGenModel(), 'gemini-4-hydrogen-custom');
  } finally {
    if (prev === undefined) delete process.env.GEMINI_PRACTICE_GEN_MODEL;
    else process.env.GEMINI_PRACTICE_GEN_MODEL = prev;
  }
});

test('isQuestionEligibleForPracticeVariants allows MATH/THINK single-part MCQs and rejects READ/WRIT', () => {
  const mathQ = makeSeedMathQuestion();
  const thinkQ = makeSeedThinkQuestion();
  assert.equal(isQuestionEligibleForPracticeVariants(mathQ), true);
  assert.equal(isQuestionEligibleForPracticeVariants(thinkQ), true);

  const readQ: QuestionItem = {
    ...mathQ,
    section: 'READ',
    formatType: 'READ_FICTION_MCQ',
  };
  const writQ: QuestionItem = {
    ...mathQ,
    section: 'WRIT',
    formatType: 'WRIT_TYPED_TASK',
  };
  assert.equal(isQuestionEligibleForPracticeVariants(readQ), false);
  assert.equal(isQuestionEligibleForPracticeVariants(writQ), false);
});

test('generatePracticeVariantsWithGemini makes strictly 1 call, repairs mismatched answer key via correctAnswerText, filters bad variants, and sanitizes tables', async () => {
  const seed = makeSeedMathQuestion();
  let calls = 0;
  let capturedPrompt = '';

  const response = await generatePracticeVariantsWithGemini({
    seedQuestion: seed,
    count: 5,
    avoidPrompts: ['Previous prompt about ribbons'],
    generateTextFn: async (promptJson) => {
      calls += 1;
      capturedPrompt = promptJson;
      return JSON.stringify({
        variants: [
          // Valid variant 1 with tableData
          {
            promptText: 'Liam used 1/5 of his timber for a shelf and 1/2 of the remainder for a box. He had 12 m left. How much timber did he start with?',
            tableData: {
              caption: 'Timber usage',
              headers: ['Stage', 'Fraction used'],
              rows: [
                ['Shelf', '1/5'],
                ['Box', '1/2 of remainder'],
              ],
            },
            workedExplanation: 'After 1/5, 4/5 remains. Half of 4/5 is 2/5. Since 2/5 equals 12 m, 1/5 is 6 m and total is 30 m.',
            correctAnswerText: '30 m',
            options: [
              { key: 'A', text: '20 m' },
              { key: 'B', text: '24 m' },
              { key: 'C', text: '30 m' },
              { key: 'D', text: '36 m' },
              { key: 'E', text: '40 m' },
            ],
            // Intentionally wrong letter; normalizer should repair using correctAnswerText ('30 m' -> 'C')
            correctAnswerKey: 'B',
            distractorNote: 'Subtracting 1/5 + 1/2 from the whole gives the wrong remainder.',
          },
          // Invalid variant (duplicate option text) — should be skipped cleanly
          {
            promptText: 'Broken duplicate option question with more than twelve characters.',
            workedExplanation: 'Some explanation that has enough characters to pass.',
            correctAnswerText: '10',
            options: [
              { key: 'A', text: '10' },
              { key: 'B', text: '10' },
              { key: 'C', text: '20' },
              { key: 'D', text: '30' },
              { key: 'E', text: '40' },
            ],
            correctAnswerKey: 'A',
          },
          // Invalid variant (copies seed prompt verbatim) — should be skipped cleanly
          {
            promptText: seed.parts[0].promptText,
            workedExplanation: 'Same explanation copied from seed question.',
            correctAnswerText: '$36',
            options: seed.parts[0].options,
            correctAnswerKey: 'C',
          },
          // Valid variant 2
          {
            promptText: 'A tank loses 1/4 of its water on Monday and 1/3 of the remaining water on Tuesday, leaving 45 L. How much water was in the tank originally?',
            workedExplanation: 'Remaining fraction = (3/4) × (2/3) = 1/2. Since 1/2 = 45 L, original volume = 90 L.',
            correctAnswerText: '90 L',
            options: [
              { key: 'A', text: '60 L' },
              { key: 'B', text: '75 L' },
              { key: 'C', text: '80 L' },
              { key: 'D', text: '90 L' },
              { key: 'E', text: '108 L' },
            ],
            correctAnswerKey: 'D',
          },
        ],
      });
    },
  });

  assert.equal(calls, 1);
  assert.equal(response.modelId, 'gemini-4-hydrogen');
  assert.equal(response.seedQuestionId, 'seed_math_01');
  assert.equal(response.items.length, 2);
  assert.equal(response.items[0].correctAnswerKey, 'C');
  assert.equal(response.items[0].visual?.visualType, 'structured_table');
  assert.equal(response.items[0].visual?.tableData?.rows.length, 2);
  assert.ok(response.items[0].variantId.startsWith('ephem_'));
  assert.equal(response.items[1].correctAnswerKey, 'D');
  assert.match(capturedPrompt, /Previous prompt about ribbons/);
});

test('normalizeGeneratedPracticeVariants accepts fenced JSON for THINK 4-option questions', () => {
  const seed = makeSeedThinkQuestion();
  const fenced = '```json\n' + JSON.stringify({
    variants: [
      {
        promptText: 'All ferries in Bayview are electric. None of the electric vessels dock at Wharf 3. Which statement must be true?',
        workedExplanation: 'Every Bayview ferry is electric, and no electric vessel docks at Wharf 3, so no Bayview ferry docks at Wharf 3.',
        correctAnswerText: 'No Bayview ferries dock at Wharf 3.',
        options: [
          { key: 'A', text: 'No Bayview ferries dock at Wharf 3.' },
          { key: 'B', text: 'All electric vessels are Bayview ferries.' },
          { key: 'C', text: 'Some Bayview ferries dock at Wharf 3.' },
          { key: 'D', text: 'Wharf 3 only serves diesel ferries.' },
        ],
        correctAnswerKey: 'A',
      },
    ],
  }) + '\n```';

  const items = normalizeGeneratedPracticeVariants({
    rawJsonText: fenced,
    seedQuestion: seed,
    targetCount: 5,
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].formatType, 'THINK_MCQ_4');
  assert.equal(items[0].options.length, 4);
  assert.equal(items[0].correctAnswerKey, 'A');
});

test('normalizeGeneratedPracticeVariants strips raw markdown bold, unescapes newlines, and fixes plain unit powers', () => {
  const seed = makeSeedMathQuestion();
  const items = normalizeGeneratedPracticeVariants({
    rawJsonText: JSON.stringify({
      variants: [
        {
          promptText: 'A **garden bed** has area 24 cm2.\\n\\nWhat is the **SMALLEST** perimeter in cm?',
          workedExplanation: '1) Check **factor pairs** of 24 cm2.\\n2) 4 × 6 gives perimeter 20 cm (Option B).',
          correctAnswerText: '20 cm',
          options: [
            { key: 'A', text: '18 cm' },
            { key: 'B', text: '20 cm' },
            { key: 'C', text: '22 cm' },
            { key: 'D', text: '24 cm' },
            { key: 'E', text: '28 cm' },
          ],
          correctAnswerKey: 'B',
          distractorNote: 'Using **1 × 24** gives the largest perimeter instead of the smallest.',
        },
      ],
    }),
    seedQuestion: seed,
    targetCount: 5,
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].promptText, 'A garden bed has area 24 cm².\n\nWhat is the SMALLEST perimeter in cm?');
  assert.equal(items[0].workedExplanation.includes('**'), false);
  assert.match(items[0].workedExplanation, /24 cm²/);
  assert.equal(items[0].distractorNote?.includes('**'), false);
});

test('generatePracticeVariantsWithGemini falls back to gemini-3.5-flash-lite on 503 high demand or 504 timeout and normalizes 503 cleanly', async () => {
  assert.equal(GEMINI_PRACTICE_GEN_FALLBACK_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(getGeminiPracticeGenFallbackModel(), 'gemini-3.5-flash-lite');

  const raw503 = normalizeGeminiError(
    new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'),
    'gemini-4-hydrogen'
  );
  assert.equal(raw503.statusCode, 503);
  assert.match(raw503.message, /temporarily experiencing high demand/i);
  assert.equal(raw503.message.includes('{"error"'), false);

  const seed = makeSeedThinkQuestion();
  const attemptedModels: string[] = [];
  const res = await generatePracticeVariantsWithGemini({
    seedQuestion: seed,
    count: 3,
    generateTextFn: async (_prompt, modelId) => {
      attemptedModels.push(modelId || '');
      if (modelId === 'gemini-4-hydrogen') {
        throw new Error('503 UNAVAILABLE: This model is currently experiencing high demand.');
      }
      return JSON.stringify({
        variants: [
          {
            promptText: 'All trams on Route 8 are green. None of the green vehicles enter the tunnel. Which statement must be true?',
            workedExplanation: 'Route 8 trams are green, and green vehicles do not enter the tunnel, so no Route 8 trams enter the tunnel.',
            correctAnswerText: 'No Route 8 trams enter the tunnel.',
            options: [
              { key: 'A', text: 'No Route 8 trams enter the tunnel.' },
              { key: 'B', text: 'Some Route 8 trams enter the tunnel.' },
              { key: 'C', text: 'All green vehicles are on Route 8.' },
              { key: 'D', text: 'Only blue vehicles enter the tunnel.' },
            ],
            correctAnswerKey: 'A',
          },
        ],
      });
    },
  });

  assert.deepEqual(attemptedModels, ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  assert.equal(res.modelId, 'gemini-3.5-flash-lite');
  assert.equal(res.items.length, 1);
});

test('enforcePracticeGenRateLimit enforces both 4/min and 24/day limits without wasting buckets on rejection', () => {
  let nowMs = 1_000_000;
  const minLimiter = new SlidingWindowRateLimiter({
    maxRequests: PRACTICE_GEN_PER_MINUTE_LIMIT,
    windowMs: 60_000,
    now: () => nowMs,
  });
  const dayLimiter = new SlidingWindowRateLimiter({
    maxRequests: PRACTICE_GEN_PER_DAY_LIMIT,
    windowMs: 24 * 60 * 60 * 1000,
    now: () => nowMs,
  });

  const makeMockRes = () => {
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let body: unknown = null;
    return {
      headers,
      get statusCode() {
        return statusCode;
      },
      get body() {
        return body;
      },
      setHeader(k: string, v: string) {
        headers[k] = v;
      },
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
        return this;
      },
    };
  };

  // First 4 calls in the same minute succeed
  for (let i = 0; i < 4; i++) {
    const res = makeMockRes();
    const out = enforcePracticeGenRateLimit(minLimiter, dayLimiter, 'student_a', res as never);
    assert.equal(out.allowed, true);
    if (out.allowed) {
      assert.equal(out.remainingToday, 24 - (i + 1));
    }
  }

  // 5th call in same minute is blocked with 429 and does NOT burn daily quota
  const blockedMin = makeMockRes();
  const minOut = enforcePracticeGenRateLimit(minLimiter, dayLimiter, 'student_a', blockedMin as never);
  assert.equal(minOut.allowed, false);
  assert.equal(blockedMin.statusCode, 429);
  assert.equal(dayLimiter.peek('practice_variants:student_a').remaining, 20);

  // Advance across 5 more minutes (20 more calls -> total 24/day)
  for (let batch = 0; batch < 5; batch++) {
    nowMs += 65_000;
    for (let i = 0; i < 4; i++) {
      const res = makeMockRes();
      const out = enforcePracticeGenRateLimit(minLimiter, dayLimiter, 'student_a', res as never);
      assert.equal(out.allowed, true);
    }
  }

  // Advance 1 more minute -> minute bucket is clear, but 25th call of the day is blocked with 429
  nowMs += 65_000;
  const blockedDay = makeMockRes();
  const dayOut = enforcePracticeGenRateLimit(minLimiter, dayLimiter, 'student_a', blockedDay as never);
  assert.equal(dayOut.allowed, false);
  assert.equal(blockedDay.statusCode, 429);
  // Minute bucket should NOT have been consumed by the rejected daily call
  assert.equal(minLimiter.peek('practice_variants:student_a').remaining, 4);
});

test('POST /api/student/sessions/:id/practice-variants enforces auth, submitted status, eligibility, and leaves DB untouched', async () => {
  const prevPin = process.env.ALLOW_LOCAL_DEV_PIN;
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.ALLOW_LOCAL_DEV_PIN = 'true';
  delete process.env.GEMINI_API_KEY;

  const repo = new MemoryRepository();
  const { app } = await createApp({ repo, skipVite: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${baseUrl}/api/student/sessions/s1/practice-variants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questionId: 'q1' }),
    });
    assert.equal(unauth.status, 401);

    // Sign in via dev PIN
    const loginRes = await fetch(`${baseUrl}/api/auth/student-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    // Create a MATH section drill session
    const createRes = await fetch(`${baseUrl}/api/student/sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'section_drill', sectionFilter: 'MATH', questionCount: 1 }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      session: { sessionId: string; checkpointRevision?: number };
      questions: { questionId: string }[];
    };
    const sid = created.session.sessionId;
    const qid = created.questions[0].questionId;

    // 2. While session is still in_progress -> 409
    const beforeSubmit = await fetch(`${baseUrl}/api/student/sessions/${sid}/practice-variants`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ questionId: qid }),
    });
    assert.equal(beforeSubmit.status, 409);

    // Submit the session
    const submitRes = await fetch(`${baseUrl}/api/student/sessions/${sid}/submit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ expectedRevision: created.session.checkpointRevision ?? 1 }),
    });
    assert.equal(submitRes.status, 200);

    const sessionsBefore = (await repo.listSessions()).length;
    const bankBefore = (await repo.listQuestions()).length;

    // 3. Missing questionId -> 400
    const missingQid = await fetch(`${baseUrl}/api/student/sessions/${sid}/practice-variants`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(missingQid.status, 400);

    // 4. Valid submitted MATH item without GEMINI_API_KEY -> 503 (clean service error, 0 DB writes)
    const noKey = await fetch(`${baseUrl}/api/student/sessions/${sid}/practice-variants`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ questionId: qid, count: 5 }),
    });
    assert.equal(noKey.status, 503);

    // Verify ZERO DB or question-bank writes occurred
    assert.equal((await repo.listSessions()).length, sessionsBefore);
    assert.equal((await repo.listQuestions()).length, bankBefore);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevPin === undefined) delete process.env.ALLOW_LOCAL_DEV_PIN;
    else process.env.ALLOW_LOCAL_DEV_PIN = prevPin;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
