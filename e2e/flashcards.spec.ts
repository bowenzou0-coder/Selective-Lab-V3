import { expect, test } from '@playwright/test';

test('flashcards show the same deck in search and study, and support rating and undo', async ({ page }) => {
  const request = page.request;
  await expect(await request.post('/api/auth/admin-login', { data: { password: 'admin-dev' } })).toBeOK();
  const note = 'Four equal parts make a whole.';
  await expect(await request.post('/api/flashcards/cards', {
    data: { deckName: 'Fractions', front: 'One quarter as a percentage', back: '25%', extra: note },
  })).toBeOK();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/flashcards/browse');
  await expect(page.getByRole('button', { name: 'Leeches', exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole('searchbox').fill('quarter');
  await expect(page.getByText(note)).toBeVisible();
  await expect(page.getByRole('option', { name: 'Fractions' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Decks', exact: true }).click();
  await page.setViewportSize({ width: 1366, height: 1024 });
  await page.getByRole('button', { name: 'Start today’s session' }).click();
  await page.getByRole('button', { name: /Show answer/ }).click();
  await expect(page.getByText(note)).toHaveCSS('font-size', '18px');
  await page.getByRole('button', { name: /Easy/ }).click();
  await expect(page.getByText(note)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('One quarter as a percentage')).toBeVisible();
});
