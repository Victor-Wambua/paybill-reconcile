import { expect, type Page } from '@playwright/test';

export async function loadSample(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Load the sample statement and accounts' }).click();
  await expect(page.getByRole('button', { name: 'Run matching' })).toBeVisible({ timeout: 60_000 });
}

export async function runMatching(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Run matching' }).click();
  await expect(page.getByRole('heading', { name: /How the .* payments were settled/ })).toBeVisible(
    { timeout: 60_000 },
  );
}

export async function loadAndMatch(page: Page): Promise<void> {
  await loadSample(page);
  await runMatching(page);
}

export const PAGES = ['#/', '#/data', '#/review', '#/reconcile', '#/help'] as const;

/** The widest element on the page must not be wider than the window. */
export async function overflowOf(page: Page): Promise<{ client: number; scroll: number }> {
  return page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
}
