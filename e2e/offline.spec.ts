import { expect, test } from '@playwright/test';
import { loadAndMatch } from './helpers';

test.use({ serviceWorkers: 'allow' });

test('after one visit the app opens offline and the saved work is still there', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    reg.active?.postMessage({ type: 'warm' });
  });
  await loadAndMatch(page);
  // Give the worker time to save, and the service worker time to finish caching the engine and the samples.
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/#/reconcile');
  await expect(page.getByText('Balanced.')).toBeVisible({ timeout: 30_000 });
  await context.setOffline(false);
});
