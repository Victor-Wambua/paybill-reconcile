// Measures a 10,000-row run in a real browser, with and without a 4x CPU slowdown.
// Usage: npm run perf   (builds, serves the build, runs both profiles, writes docs/perf-results.json)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { generate } from './sample-gen.mjs';

const PORT = 4320;
const ROWS = Number(process.env.PERF_ROWS ?? 10000);
const dir = mkdtempSync(join(tmpdir(), 'perf-'));
const gen = generate({ rows: ROWS, accounts: 1500, seed: 7, monthDays: 30 });
writeFileSync(join(dir, 'statement.csv'), gen.statementCsv);
writeFileSync(join(dir, 'accounts.csv'), gen.accountsCsv);

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'ignore',
});
const url = `http://localhost:${PORT}/`;
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(url)).ok) break;
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 500));
}

async function profile(name, cpuRate) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (cpuRate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
  await page.addInitScript(() => {
    window.__gaps = { max: 0, over100: 0, tasks: 0, longMs: 0 };
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      const gap = now - last - 20;
      last = now;
      if (gap > window.__gaps.max) window.__gaps.max = gap;
      if (gap > 100) window.__gaps.over100++;
    }, 20);
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        window.__gaps.tasks++;
        window.__gaps.longMs += e.duration;
      }
    }).observe({ entryTypes: ['longtask'] });
  });
  const t = {};
  const time = async (label, fn) => {
    const s = performance.now();
    await fn();
    t[label] = Math.round(performance.now() - s);
  };
  await page.goto(url + '#/data');
  const inputs = page.locator('input[type=file]');
  await time('owed: read, parse, preview (1,500 accounts)', async () => {
    await inputs.nth(1).setInputFiles(join(dir, 'accounts.csv'));
    await page.getByRole('button', { name: /^Load [\d,]+ invoices$/ }).waitFor({ timeout: 300000 });
  });
  await time('owed: import', async () => {
    await page.getByRole('button', { name: /^Load [\d,]+ invoices$/ }).click();
    await page.getByText('Accounts loaded', { exact: true }).waitFor({ timeout: 300000 });
  });
  await time(`statement: read, parse, preview (${ROWS.toLocaleString('en-KE')} rows)`, async () => {
    await inputs.nth(0).setInputFiles(join(dir, 'statement.csv'));
    await page.getByRole('button', { name: /^Load [\d,]+ rows$/ }).waitFor({ timeout: 300000 });
  });
  await time('statement: import', async () => {
    await page
      .getByLabel(/Set aside|Load the rest/)
      .check({ timeout: 1000 })
      .catch(() => undefined);
    await page.getByRole('button', { name: /^Load [\d,]+ rows$/ }).click();
    await page.getByText('Statement loaded', { exact: true }).waitFor({ timeout: 300000 });
  });
  await page.evaluate(() => {
    window.__gaps = { max: 0, over100: 0, tasks: 0, longMs: 0 };
  });
  await time('match (in the worker)', async () => {
    await page.getByRole('button', { name: 'Run matching', exact: true }).click();
    await page
      .getByRole('heading', { name: /How the .* rows were settled/ })
      .waitFor({ timeout: 600000 });
  });
  const during = await page.evaluate(() => window.__gaps);
  await time('open the review queue (first page of 50)', async () => {
    await page.goto(url + '#/review');
    await page.locator('tbody a.row-link').first().waitFor({ timeout: 120000 });
  });
  await time('open the reconciliation', async () => {
    await page.goto(url + '#/reconcile');
    await page.locator('table.ledger').waitFor({ timeout: 120000 });
  });
  const total = await page.locator('.ledger tr.total td').last().innerText();
  const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  await browser.close();
  return {
    name,
    cpuThrottle: `${cpuRate}x`,
    rows: ROWS,
    timingsMs: t,
    mainThreadDuringMatching: {
      longestStallMs: Math.round(during.max),
      stallsOver100ms: during.over100,
      longTasks: during.tasks,
      longTaskTotalMs: Math.round(during.longMs),
    },
    statementTotal: total.replace(/\s/g, ' '),
    jsHeapBytes: heap,
  };
}

const results = [];
try {
  results.push(await profile('no throttling', 1));
  results.push(await profile('4x CPU throttle', 4));
} finally {
  server.kill();
}
const out = {
  measuredAt: new Date().toISOString(),
  note: 'Lab run in headless Chromium on the builder machine; synthetic statement; not a physical phone. The CPU throttle is applied to the page; the worker (parsing, SQLite, matching) did not slow down with it in these runs, so treat the worker timings as unthrottled.',
  results,
};
writeFileSync(
  new URL('../docs/perf-results.json', import.meta.url),
  JSON.stringify(out, null, 2) + '\n',
);
console.log(JSON.stringify(out, null, 2));
