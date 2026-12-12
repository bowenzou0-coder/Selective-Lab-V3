import { expect, test } from '@playwright/test';
import { clearPinStudent, studentLogin } from './demo';

test('PIN student tours all four tabs, completes calibration and reads worked explanations', async ({ page, request }) => {
  await clearPinStudent(request);
  await studentLogin(page);
  const tour = page.getByRole('dialog');
  const steps = [
    ['/', 'Welcome to Selective Lab', 'Start walkthrough'],
    ['/', 'Dashboard — your daily home', 'Next'],
    ['/', 'Section drills & Coach mode', 'Next'],
    ['/', 'Mock exam simulator', 'Next'],
    ['/benchmarks', 'Official benchmarks', 'Next'],
    ['/progress', 'Progress, repairs & recurring traps', 'Next'],
    ['/settings', 'Settings — make it yours', 'Continue to sample exam'],
  ];
  for (const [path, title, next] of steps) {
    await expect(page).toHaveURL(url => url.pathname === path);
    await expect(tour).toHaveAccessibleName(title);
    await expect(tour).toBeVisible();
    await expect(tour).toBeInViewport({ ratio: 1 });
    await tour.getByRole('button', { name: next, exact: true }).click();
  }
  await expect(page).toHaveURL(url => url.pathname === '/tutorial-exam');
  const dock = page.getByRole('complementary', { name: 'Interactive exam walkthrough guide' });
  await expect(dock).toBeVisible();
  for (let i = 0; i < 9; i++) {
    await dock.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await dock.getByRole('button', { name: 'Submit & tour review', exact: true }).click();
  for (let i = 0; i < 4; i++) {
    await dock.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await dock.getByRole('button', { name: 'Start calibration test', exact: true }).click();
  await expect(page).toHaveURL(/\/session\//);
  const strip = page.getByTestId('exam-progress-strip');
  await strip.getByRole('button', { name: /Go to question 2/ }).click();
  await expect(strip.locator('[aria-current]')).toHaveAccessibleName(/Go to question 2/);
  await strip.getByRole('button', { name: /Go to question 1/ }).press('Enter');
  // Diagnostic selection orders the starter questions. Follow the rendered order.
  for (let i = 1; i <= 2; i++) {
    await expect(page.getByText(`Question ${i} of 2`, { exact: true }).first()).toBeVisible();
    const math = page.getByRole('button', { name: /24 cm²/ });
    const gap = page.getByRole('button', { name: 'Place in Gap 1' });
    await expect(math.or(gap).first()).toBeVisible();
    if (await math.isVisible()) {
      await math.click();
    } else {
      await gap.first().click(); // Extract A
      await page.getByRole('button', { name: 'Gap 2', exact: true }).last().click();
      await page.getByRole('button', { name: 'Place in Gap 2' }).first().click(); // Extract B
    }
    if (i === 1) await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Finish test', exact: true }).first().click();
  await page.getByRole('button', { name: 'Confirm and submit' }).click();
  await expect(page.getByText(/^3\s*\/\s*3$/)).toBeVisible();
  for (const n of [1, 2]) {
    if (n === 1) {
      await page.getByRole('button', { name: '1, Correct', exact: true }).click();
    } else {
      const mark = page.getByTestId('review-progress-strip').getByRole('button', { name: 'Go to question 2, Correct' });
      await mark.click();
      await expect(mark).toHaveAttribute('aria-current', 'step');
    }
    await expect(page.getByText(/^Worked Explanation/).first()).toBeVisible();
    await expect(page.getByText(/directly elaborates on the speed|Therefore the answer is B/).first()).toBeVisible();
  }
});
