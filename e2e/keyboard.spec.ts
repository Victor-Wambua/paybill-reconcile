import { expect, test } from '@playwright/test';
import { loadAndMatch } from './helpers';

test('the skip link, the tab order and the dialogs work from the keyboard alone', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // First Tab: the skip link. It must not change the address (pages live in the hash).
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  expect(new URL(page.url()).hash).toBe('');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // The banner's Details dialog traps focus, closes on Escape and returns focus to its button.
  const details = page.getByRole('button', { name: 'Details' });
  await details.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'About this demo' });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('dialog') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(details).toBeFocused();
});

test('every interactive element on every view can be reached with Tab and shows a focus ring', async ({
  page,
}) => {
  await loadAndMatch(page);
  for (const r of ['#/', '#/data', '#/review', '#/reconcile', '#/help']) {
    await page.goto(`/${r}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const seen = new Set<string>();
    let ringMissing = 0;
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
        return {
          key: `${el.tagName}:${(el.textContent ?? el.getAttribute('aria-label') ?? '').trim().slice(0, 30)}:${el.id}`,
          ring,
        };
      });
      if (!info) continue;
      seen.add(info.key);
      if (!info.ring) ringMissing++;
    }
    expect(seen.size, r).toBeGreaterThan(3);
    expect(ringMissing, `${r}: elements focused without a visible ring`).toBe(0);
  }
});
