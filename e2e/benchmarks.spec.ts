import { expect, test } from '@playwright/test';
import { V3_STARTER_MANIFEST_EXAMPLE } from '../src/shared/v3Schema';

test.use({ hasTouch: true, viewport: { width: 1366, height: 1024 } });

test('a benchmark marks once, then reveals rising cutoffs, a saved brief and direct question review', async ({ page }) => {
  await expect(await page.request.post('/api/auth/admin-login', { data: { password: 'admin-dev' } })).toBeOK();
  const questions = V3_STARTER_MANIFEST_EXAMPLE.questions.slice(1);
  const sitting = {
    sessionId: 'exam-a', batchLabel: 'official_pt1', completedAtIso: new Date().toISOString(),
    writingStatus: 'pending', writingSubmissionId: 'essay-a',
  };
  const sections = Object.fromEntries(['READ', 'MATH', 'THINK', 'WRIT'].map((section, i) => [section, {
    section, total: [38, 35, 40, 20][i], correct: [29, 26, 32, 16][i], unanswered: 0, accuracyPct: 80, band: 'next_15',
  }]));
  const report = { ...sitting, difficulty: 'real_exam', sections, writingStatus: 'graded', scaledScore120: 95.2 };
  const aiCoaching = { parentSummaryEn: 'Your saved plan', rankedPriorities: [], actionPlanEn: [] };
  const grade = { totalMarks: 16, maxTotalMarks: 20, criteriaScores: [], priorityFixes: [], topStrengths: [] };
  let marks = 0, briefs = 0, ready = false;
  let release!: () => void;
  const marking = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/student/sessions/exam-a', route => route.fulfill({ json: {
    session: { sessionId: 'exam-a', mode: 'benchmark_exam', title: 'Test', status: 'submitted', correctSlots: 0, totalSlots: 1 },
    questions, reviewResults: {}, writingReview: [{
      submissionId: 'essay-a', questionId: questions[1].questionId, responseText: 'My essay.',
      metrics: { wordCount: 2 }, evaluations: ready ? [grade] : [],
    }],
  } }));
  await page.route('**/api/student/benchmarks', route => route.fulfill({ json: {
    benchmarkBatches: [], reports: [ready ? { ...report, aiCoaching } : sitting],
  } }));
  await page.route('**/api/student/writing/essay-a/evaluate', async route => {
    marks++;
    await marking;
    ready = true;
    await route.fulfill({ json: { report, evaluations: [grade] } });
  });
  await page.route('**/api/student/benchmarks/exam-a/analyze', route => {
    briefs++;
    return route.fulfill({ json: { report: { ...report, aiCoaching } } });
  });

  await page.goto('/session/exam-a');
  await expect(page.getByText(/Marking your writing/)).toBeVisible();
  await expect.poll(() => marks).toBe(1);
  await page.getByRole('button', { name: 'Official benchmark report' }).tap();
  await expect(page.getByText(/Marking your writing/)).toBeVisible();
  await expect(page.getByText(/14\s*\/\s*20|\/ 120|Est. state rank/)).toHaveCount(0);
  expect(briefs).toBe(0);
  release();
  await expect(page.getByText('Your saved plan')).toBeVisible();
  await expect(page.getByText(/16 \/ 20 rubric marks/)).toBeVisible();
  const chart = page.getByRole('region', { name: 'Estimated school cutoffs' });
  const school = chart.getByRole('combobox');
  for (const type of ['Co-ed', 'Boys only', 'Girls only']) {
    await expect(chart.getByText(type, { exact: true }).first()).toBeVisible();
  }
  const previous = await chart.getByRole('button', { name: 'Previous school' }).boundingBox();
  const next = await chart.getByRole('button', { name: 'Next school' }).boundingBox();
  expect(next!.y).toBe(previous!.y);
  expect(next!.x - previous!.x - previous!.width).toBeLessThanOrEqual(10);
  await expect(school.locator('option').first()).toHaveText('Smiths Hill');
  await expect(school.locator('option').last()).toHaveText('James Ruse');
  await chart.getByRole('button', { name: 'Girls' }).tap();
  await expect(school.locator('option')).toHaveCount(14);
  await chart.getByRole('button', { name: 'Top 5' }).tap();
  await expect(school).toHaveValue('james_ruse');
  await chart.getByRole('button', { name: 'Previous school' }).tap();
  await expect(school).not.toHaveValue('james_ruse');
  await chart.getByRole('button', { name: 'Closest 5' }).tap();
  await expect(school.locator('option')).toHaveCount(5);
  await page.setViewportSize({ width: 390, height: 844 });
  await chart.locator('summary').tap();
  await expect(chart.getByRole('row')).toHaveCount(15);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByText('Refresh brief')).toHaveCount(0);
  await page.getByRole('button', { name: 'Question-by-question review' }).tap();
  await expect(page.getByTestId('review-progress-strip')).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Your saved plan')).toBeVisible();
  expect(marks).toBe(1);
  expect(briefs).toBe(1);
});

test('a full paper wraps into touch rows and the last question is reachable on phones', async ({ page }) => {
  await expect(await page.request.post('/api/auth/admin-login', { data: { password: 'admin-dev' } })).toBeOK();
  const base = V3_STARTER_MANIFEST_EXAMPLE.questions[1];
  const questions = Array.from({ length: 92 }, (_, i) => ({
    ...base, questionId: 'q' + i, parts: [{ ...base.parts[0], partId: 'part' + i }],
  }));
  await page.route('**/api/student/sessions/long', route => route.fulfill({ json: {
    session: { sessionId: 'long', mode: 'benchmark_exam', title: 'Full review', status: 'submitted', correctSlots: 0, totalSlots: 92 },
    questions, reviewResults: {},
  } }));
  await page.goto('/session/long?view=questions');
  const strip = page.getByTestId('review-progress-strip');
  await expect(strip.getByRole('button')).toHaveCount(92);
  const fits = () => strip.evaluate(el => el.scrollWidth <= el.clientWidth &&
    [...el.querySelectorAll('button')].every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44));
  expect(await fits()).toBe(true);
  await strip.getByRole('button', { name: /Go to question 23,/ }).tap();
  await expect(strip.locator('[aria-current]')).toHaveText('23');
  await page.setViewportSize({ width: 390, height: 844 });
  const selector = strip.getByRole('combobox');
  await expect(selector).toBeVisible();
  await selector.selectOption({ index: await selector.locator('option').count() - 1 });
  await strip.getByRole('button', { name: /Go to question 92,/ }).tap();
  await expect(strip.locator('[aria-current]')).toHaveText('92');
  expect(await fits()).toBe(true);
});

test('the required writing line and all instructions precede the image', async ({ page }) => {
  await expect(await page.request.post('/api/auth/admin-login', { data: { password: 'admin-dev' } })).toBeOK();
  const base = V3_STARTER_MANIFEST_EXAMPLE.questions[2];
  const stimulus = {
    ...V3_STARTER_MANIFEST_EXAMPLE.stimuli[1],
    mainTextMarkdown: 'The lantern flickered and the tide rose around the steps. '.repeat(8),
    visual: { visualType: 'image_asset', imageUrl: '/fixture.svg', altText: 'A lantern', caption: 'The last light' },
  };
  await page.route('**/fixture.svg', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"/>',
  }));
  await page.route('**/api/student/sessions/write', route => route.fulfill({ json: {
    session: { sessionId: 'write', mode: 'writing_sprint', title: 'Writing', status: 'in_progress',
      plannedQuestionIds: [base.questionId], startedAt: new Date().toISOString(), timeLimitSec: 1800,
      checkpoint: { currentIndex: 0, elapsedSec: 0, answersByPartId: {}, flaggedQuestionIds: [] } },
    questions: [{ ...base, stimulus }],
  } }));
  await page.goto('/session/write');
  const pane = page.locator('[data-tour="exam-passage"]');
  const line = pane.getByText(base.writingSpec!.mandatoryOpeningLine);
  await expect(line).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => document.fonts.ready);
  const caption = pane.getByText('The last light', { exact: false });
  await expect(caption).toBeInViewport({ ratio: 1 });
  const image = pane.getByRole('img');
  expect((await image.boundingBox())!.y).toBeGreaterThan((await caption.boundingBox())!.y);
  expect((await pane.getByRole('listitem').last().boundingBox())!.y).toBeLessThan((await caption.boundingBox())!.y);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(line).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Question and answer' }).tap();
  await expect(page.getByText(base.writingSpec!.mandatoryOpeningLine, { exact: true })).toBeVisible();
});

test('normal writing waits for a manual request even after reloading an interrupted review', async ({ page }) => {
  await expect(await page.request.post('/api/auth/admin-login', { data: { password: 'admin-dev' } })).toBeOK();
  const question = V3_STARTER_MANIFEST_EXAMPLE.questions[2];
  let marks = 0;
  let inFlight = true;
  await page.addInitScript(() => {
    sessionStorage.setItem('sl_writing_eval_pending:ordinary', JSON.stringify({ prevEvalCount: 0, startedAt: Date.now() }));
  });
  await page.route('**/api/student/sessions/normal', route => route.fulfill({ json: {
    session: { sessionId: 'normal', mode: 'writing_sprint', title: 'Writing', status: 'submitted', correctSlots: 0, totalSlots: 0 },
    questions: [question], reviewResults: {}, writingReview: [{
      submissionId: 'ordinary', questionId: question.questionId, responseText: 'My practice essay.',
      metrics: { wordCount: 3 }, evaluations: [], evaluatingInProgress: inFlight,
    }],
  } }));
  await page.route('**/api/student/writing/ordinary/evaluate', route => {
    marks++;
    expect(route.request().postDataJSON()).toEqual({ manual: true });
    return route.fulfill({ status: 503, json: { error: 'Test marking unavailable' } });
  });
  await page.goto('/session/normal');
  await expect(page.getByText('Marking your essay...', { exact: true })).toBeVisible();
  inFlight = false;
  const mark = page.getByRole('button', { name: 'Get feedback & Band A exemplar' });
  await expect(mark).toBeVisible();
  await page.reload();
  await expect(mark).toBeVisible();
  expect(marks).toBe(0);
  await mark.tap();
  await expect(page.getByText('Test marking unavailable')).toBeVisible();
  expect(marks).toBe(1);
});
