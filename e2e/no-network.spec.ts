import { expect, test } from '@playwright/test';
import { loadAndMatch } from './helpers';

test('a full run contacts no host other than the page’s own, and uploads nothing', async ({
  page,
  baseURL,
}) => {
  const own = new URL(baseURL ?? 'http://localhost:4310/').host;
  const seen: { url: string; method: string; body: string | null }[] = [];
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  // Requests made by the worker and by the page both show up here, because the context sees every one.
  page
    .context()
    .on('request', (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() }));
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().click();
  await page.getByRole('button', { name: 'Park', exact: true }).click();
  await page.getByLabel(/Why\?/).fill('Waiting');
  await page.getByRole('button', { name: 'Park', exact: true }).last().click();
  await expect(page.getByRole('status').filter({ hasText: 'Parked.' })).toHaveCount(1);
  await page.goto('/#/reconcile');
  await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Matched payments (CSV)' }).click(),
  ]);
  await page.goto('/#/help');

  const hosts = [...new Set(seen.map((r) => new URL(r.url).host))];
  expect(hosts).toEqual([own]);
  expect(failed).toEqual([]);
  expect(seen.filter((r) => r.method !== 'GET')).toEqual([]);
  expect(seen.filter((r) => r.body)).toEqual([]);
  // Record what was fetched, for the acceptance table.
  test.info().annotations.push({
    type: 'requests',
    description: `${seen.length} requests, all to ${hosts.join(', ')}`,
  });
});
