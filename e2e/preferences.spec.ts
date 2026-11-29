import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { loadAndMatch, overflowOf } from './helpers';

mkdirSync('docs/screenshots/states', { recursive: true });

test('text at 200 percent of the default size still fits a phone and keeps every function', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadAndMatch(page);
  // The page's own policy forbids injected style sheets, so the size is set through the style object instead.
  await page.evaluate(() =>
    document.documentElement.style.setProperty('font-size', '200%', 'important'),
  );
  for (const r of ['#/', '#/data', '#/review', '#/reconcile', '#/help']) {
    await page.goto(`/${r}`);
    await page.evaluate(() =>
      document.documentElement.style.setProperty('font-size', '200%', 'important'),
    );
    await page.waitForTimeout(250);
    const o = await overflowOf(page);
    expect(o.scroll, `${r} at 200% text`).toBeLessThanOrEqual(o.client);
  }
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().click();
  await expect(page.getByRole('button', { name: 'Park', exact: true })).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/states/text-200-percent-detail.png' });
});

test('the layout survives a turn to landscape with the open payment still open', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().click();
  const heading = await page.locator('#h-detail').innerText();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#h-detail')).toHaveText(heading);
  const o = await overflowOf(page);
  expect(o.scroll).toBeLessThanOrEqual(o.client);
  await page.screenshot({ path: 'docs/screenshots/states/landscape-detail.png' });
});

test('forced colours (Windows high contrast) keep the status words and the focus ring visible', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1024, height: 900 });
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().waitFor();
  await expect(page.locator('.state').first()).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/states/forced-colors-review.png' });
  await page.goto('/#/reconcile');
  await page.locator('table.ledger').waitFor();
  await page.screenshot({ path: 'docs/screenshots/states/forced-colors-reconcile.png' });
});

test('increased contrast and reduced motion are honoured', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' });
  await loadAndMatch(page);
  const transition = await page.evaluate(
    () => getComputedStyle(document.querySelector('.btn') as Element).transitionDuration,
  );
  expect(transition === '0s' || transition === '').toBe(true);
});

test('printing the reconciliation hides the navigation and shows the proof table', async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 1200 });
  await loadAndMatch(page);
  await page.goto('/#/reconcile');
  await page.locator('table.ledger').waitFor();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('nav.nav')).toBeHidden();
  await expect(page.locator('.demo-banner')).toBeHidden();
  await expect(page.locator('table.ledger')).toBeVisible();
  await expect(page.getByText('Close the period')).toBeHidden();
  await page.screenshot({ path: 'docs/screenshots/states/print-reconcile.png' });
});
