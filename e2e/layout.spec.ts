import { expect, test } from '@playwright/test';
import { loadAndMatch, overflowOf, PAGES } from './helpers';

const WIDTHS = [320, 360, 390, 412, 768, 1024, 1280, 1440, 1920];

test('no page scrolls sideways at any width, and no figure is broken across lines', async ({
  page,
}) => {
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().click();
  const routes = [...PAGES, '#/review/1'];
  const failures: string[] = [];
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const r of routes) {
      await page.goto(`/${r}`);
      await page.waitForTimeout(250);
      const o = await overflowOf(page);
      if (o.scroll > o.client)
        failures.push(`${r} at ${w}: page is ${o.scroll}px wide in a ${o.client}px window`);
      // A figure is broken when the text inside it sits on more than one line.
      const broken = await page.evaluate(
        () =>
          [...document.querySelectorAll('.money, .num')].filter((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const tops = new Set(
              [...range.getClientRects()]
                .filter((r) => r.width > 0)
                .map((r) => Math.round(r.top / 4)),
            );
            return tops.size > 1;
          }).length,
      );
      if (broken > 0) failures.push(`${r} at ${w}: ${broken} figures wrap`);
    }
  }
  expect(failures).toEqual([]);
});

test('touch targets are at least 44 px tall on a phone', async ({ page }) => {
  await loadAndMatch(page);
  for (const r of PAGES) {
    await page.goto(`/${r}`);
    await page.waitForTimeout(200);
    const small = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'button:not(.small), a.btn:not(.small), .nav a, select, input[type=text], input[type=search]',
        ),
      ]
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((e) => ({
          t: (e.textContent ?? '').trim().slice(0, 30),
          h: e.getBoundingClientRect().height,
        }))
        .filter((x) => x.h < 43.5),
    );
    expect(small, r).toEqual([]);
  }
});

test('the demo banner is one line on a phone and the product starts above the fold', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const banner = await page.locator('.demo-banner').boundingBox();
  expect(banner?.height).toBeLessThanOrEqual(56);
  const h1 = await page.locator('h1').boundingBox();
  expect(h1?.y).toBeLessThan(200);
  const cta = await page
    .getByRole('button', { name: 'Load the sample statement and accounts' })
    .boundingBox();
  expect(cta && cta.y + cta.height).toBeLessThan(844);
});
