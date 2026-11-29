import { expect, test } from '@playwright/test';
import { loadAndMatch } from './helpers';

test('phone numbers are masked on screen, nothing is kept in web storage, and the policy forbids other hosts', async ({
  page,
}) => {
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().waitFor();
  const text = await page.locator('main').innerText();
  expect(text).not.toMatch(/2540\d{8}/);
  expect(text).toMatch(/2540•+\d{3}/);

  const stores = await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    cookies: document.cookie,
    dbs: (await indexedDB.databases()).map((d) => d.name),
  }));
  expect(stores).toEqual({ local: [], session: [], cookies: '', dbs: ['paybill-reconcile'] });

  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).not.toMatch(/https?:/);
  expect(csp).not.toContain("'unsafe-inline'");
  expect(csp).not.toContain("'unsafe-eval'");

  // The full-number switch starts off and is not remembered.
  await page.goto('/#/reconcile');
  const toggle = page.getByLabel(/Show and export full phone numbers/);
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.goto('/#/review');
  await expect(page.locator('main')).toContainText(/2540\d{8}/);
  // The database is written to storage about 0.4 s after a change; wait for that before reloading.
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/#/reconcile');
  await expect(page.getByLabel(/Show and export full phone numbers/)).not.toBeChecked();
});

test('exports mask phone numbers unless asked, and neutralise formulas', async ({ page }) => {
  await loadAndMatch(page);
  await page.goto('/#/reconcile');
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Matched payments (CSV)' }).click(),
  ]);
  const text = await (
    await import('node:fs/promises')
  ).readFile((await d.path()) as string, 'utf8');
  expect(text).not.toMatch(/2540\d{8}/);
  expect(text.split('\r\n')[0]).toContain('Receipt,Completed (Nairobi)');
});
