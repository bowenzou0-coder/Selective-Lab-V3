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
