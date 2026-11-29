// Checks the deployed page in fresh browser contexts (no cache, no service worker from an earlier visit).
// Usage: npm run live-check [url]
import { chromium, devices } from '@playwright/test';

const url = process.argv[2] ?? 'https://victor-wambua.github.io/paybill-reconcile/';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const out = [];
const fail = [];

for (const width of [320, 390, 768, 1440]) {
  const context = await browser.newContext({
    ...(width < 700 ? devices['Pixel 7'] : {}),
    isMobile: false,
    viewport: { width, height: width < 700 ? 844 : 900 },
    serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  const errors = [];
  const hosts = new Set();
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  context.on('request', (r) => hosts.add(new URL(r.url()).host));
  const res = await page.goto(url);
  const overflow = async () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  const status = res?.status();
  await page.getByRole('heading', { level: 1 }).waitFor();
  let walked = '';
  if (width === 390) {
    await page.getByRole('button', { name: 'Load the sample statement and accounts' }).click();
    await page.getByRole('button', { name: 'Run matching', exact: true }).click();
    await page
      .getByRole('heading', { name: /How the .* rows were settled/ })
      .waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Open the review queue' }).click();
    await page.getByLabel('Best suggestion').selectOption('strong');
    await page.locator('tbody a.row-link').first().click();
    await page.getByRole('button', { name: 'Accept this suggestion' }).click();
    await page.getByRole('status').filter({ hasText: 'Accepted.' }).waitFor();
    await page.goto(`${url}#/reconcile`);
    await page.getByText('Balanced.').waitFor();
    walked = ' walked: load, match, review, accept, reconcile (Balanced)';
  }
  const o = await overflow();
  if (o > 0) fail.push(`${width}px: page scrolls sideways by ${o}px`);
  if (errors.length) fail.push(`${width}px: console errors ${errors.join(' | ')}`);
  if (hosts.size !== 1) fail.push(`${width}px: hosts ${[...hosts].join(', ')}`);
  if (status !== 200) fail.push(`${width}px: HTTP ${status}`);
  out.push(
    `${width}px: HTTP ${status}, overflow ${o}px, console errors ${errors.length}, hosts ${[...hosts].join(', ')}${walked}`,
  );
  await context.close();
}
await browser.close();
console.log(out.join('\n'));
if (fail.length) {
  console.error(fail.join('\n'));
  process.exit(1);
}
