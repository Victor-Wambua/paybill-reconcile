import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { loadAndMatch } from './helpers';

const ROUTES = ['#/', '#/data', '#/review', '#/review/1', '#/reconcile', '#/help'];
const results: string[] = [];

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 1440]) {
    test(`axe: every view at ${width} px, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 900 });
      await loadAndMatch(page);
      for (const r of ROUTES) {
        await page.goto(`/${r}`);
        await page.waitForTimeout(400);
        const out = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
          .analyze();
        const bad = out.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        const minor = out.violations.filter(
          (v) => v.impact !== 'serious' && v.impact !== 'critical',
        );
        results.push(
          `${scheme} ${width} ${r}: ${bad.length} serious/critical, ${minor.length} minor${minor.length ? ` (${minor.map((m) => m.id).join(', ')})` : ''}`,
        );
        expect(
          bad.map(
            (v) =>
              `${v.id}: ${v.nodes
                .map((n) => n.target.join(' '))
                .slice(0, 3)
                .join(' | ')}`,
          ),
          `${scheme} ${width} ${r}`,
        ).toEqual([]);
      }
    });
  }
}

test.afterAll(() => {
  console.log(`\n${results.join('\n')}`);
});
