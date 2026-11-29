// Runs Lighthouse (mobile profile: simulated slow 4G and 4x CPU slowdown) against the built app and writes a summary.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';

// The four categories the quality bar names. Lighthouse's experimental categories are not part of it.
const STANDARD = ['performance', 'accessibility', 'best-practices', 'seo'];
const PORT = 4330;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'ignore',
});
const base = `http://localhost:${PORT}/`;
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(base)).ok) break;
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 500));
}

const chrome = await chromeLauncher.launch({
  chromePath: process.env.CHROME_PATH || undefined,
  chromeFlags: ['--headless=new', '--no-sandbox'],
});
const out = {
  measuredAt: new Date().toISOString(),
  profile: 'Lighthouse mobile: simulated Slow 4G, 4x CPU slowdown, Moto G Power viewport',
  pages: [],
};
try {
  for (const [name, path] of [
    ['Home (first load)', ''],
    ['Help', '#/help'],
  ]) {
    const run = await lighthouse(base + path, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
    });
    const lhr = run?.lhr;
    if (!lhr) continue;
    const a = lhr.audits;
    const bytes = a['network-requests'].details.items
      .filter((i) => i.transferSize)
      .reduce((s, i) => s + i.transferSize, 0);
    const js = a['network-requests'].details.items
      .filter((i) => i.resourceType === 'Script')
      .reduce((s, i) => s + i.transferSize, 0);
    out.pages.push({
      page: name,
      url: base + path,
      scores: Object.fromEntries(
        Object.entries(lhr.categories)
          .filter(([k]) => STANDARD.includes(k))
          .map(([k, v]) => [k, Math.round((v.score ?? 0) * 100)]),
      ),
      metrics: {
        lcpMs: Math.round(a['largest-contentful-paint'].numericValue),
        fcpMs: Math.round(a['first-contentful-paint'].numericValue),
        cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)),
        tbtMs: Math.round(a['total-blocking-time'].numericValue),
        speedIndexMs: Math.round(a['speed-index'].numericValue),
      },
      notFullScore: Object.fromEntries(
        Object.entries(lhr.categories)
          .map(([k, v]) => [
            k,
            v.auditRefs
              .filter((r) => r.weight > 0 && a[r.id].score !== null && a[r.id].score < 1)
              .map((r) => `${r.id}: ${a[r.id].title}`),
          ])
          .filter(([, v]) => v.length),
      ),
      transferBytes: bytes,
      scriptTransferBytes: js,
      requests: a['network-requests'].details.items.length,
    });
  }
} finally {
  await chrome.kill();
  server.kill();
}
mkdirSync(new URL('../docs/lighthouse/', import.meta.url), { recursive: true });
writeFileSync(
  new URL('../docs/lighthouse/summary.json', import.meta.url),
  JSON.stringify(out, null, 2) + '\n',
);
console.log(JSON.stringify(out, null, 2));
