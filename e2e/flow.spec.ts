import { expect, test } from '@playwright/test';
import { loadAndMatch } from './helpers';

test('the whole guided path works on a phone: load, match, review, reconcile, export, close, refuse a re-import', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));

  await loadAndMatch(page);
  const summary = page.getByRole('table', { name: 'Payments by how they were settled' });
  await expect(summary).toContainText('Accepted on their own: exact account number');
  await expect(summary).toContainText('Accepted on their own: account number after tidying');
  await expect(summary).toContainText('Suggestion only');

  // Review: open a fuzzy suggestion and accept it.
  await page.getByRole('button', { name: 'Open the review queue' }).click();
  await page.getByRole('button', { name: /Search receipt/ }).count();
  await page.getByLabel('Best suggestion').selectOption('weak');
  const first = page.locator('tbody a.row-link').first();
  await first.click();
  await expect(page.locator('#h-detail')).toBeVisible();
  await expect(page.getByText('If accepted:').first()).toBeVisible();
  const id = new URL(page.url()).hash;
  await page.getByRole('button', { name: 'Accept this suggestion' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Accepted.' })).toHaveCount(1);
  expect(new URL(page.url()).hash).not.toBe(id);

  // Park one row with a reason (the reason is required).
  await page.getByRole('button', { name: 'Park', exact: true }).click();
  await page.getByRole('button', { name: 'Park', exact: true }).last().click();
  await expect(page.getByText('Say why, in a few words.')).toBeVisible();
  await page.getByLabel(/Why\?/).fill('Waiting for the customer to confirm');
  await page.getByRole('button', { name: 'Park', exact: true }).last().click();
  await expect(page.getByRole('status').filter({ hasText: 'Parked.' })).toHaveCount(1);

  // Split one payment across invoices.
  await page.getByRole('button', { name: 'Split across invoices' }).click();
  await page.getByLabel(/Find the account|Change the account/).fill('BB10008');
  await page.getByRole('list', { name: 'Matching accounts' }).getByRole('button').first().click();
  await expect(page.getByText(/Placed on invoices/)).toBeVisible();
  await page.getByLabel(/Why\?/).fill('Customer said which invoices');
  await page.getByRole('button', { name: 'Save the split' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Split across/ })).toHaveCount(1);

  // Reconcile adds up.
  await page.goto('/#/reconcile');
  await expect(page.getByText('Balanced.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Parked 1/ })).toBeVisible();
  const total = await page.getByRole('row', { name: /^Statement total/ }).innerText();
  expect(total).toMatch(/2,000/);

  // Exports download.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Exceptions (CSV)' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('exceptions-november-2026.csv');

  // Close the period, then try to load the same statement again.
  await page.getByRole('button', { name: 'Close November 2026' }).click();
  await page.getByRole('button', { name: 'Close the period' }).click();
  await expect(page.getByText('November 2026 is closed', { exact: true })).toBeVisible();
  await page.goto('/#/data');
  await expect(page.getByText('This period is closed')).toBeVisible();

  expect(errors).toEqual([]);
});

test('the review queue can be worked from the keyboard alone', async ({ page }) => {
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.locator('tbody a.row-link').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#h-detail')).toBeVisible();
  const first = await page.locator('#h-detail').innerText();
  await page.keyboard.press('j');
  await expect(page.locator('#h-detail')).not.toHaveText(first);
  await page.keyboard.press('k');
  await expect(page.locator('#h-detail')).toHaveText(first);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('p');
  await expect(page.getByLabel(/Why\?/)).toBeFocused();
});

test('a decision can be undone, and the undo stays in the history', async ({ page }) => {
  await loadAndMatch(page);
  await page.goto('/#/review');
  await page.getByRole('button', { name: /^Matched/ }).click();
  await page.locator('tbody a.row-link').first().click();
  await page.getByRole('button', { name: 'Undo this decision' }).click();
  await page.getByLabel(/Why\?/).fill('Decided by mistake');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('No decision yet')).toHaveCount(0);
  await expect(page.locator('.history li')).toHaveCount(2);
});

test('reset demo clears everything and returns to the first screen', async ({ page }) => {
  await loadAndMatch(page);
  await page.getByRole('button', { name: 'Details' }).click();
  await page.getByRole('button', { name: 'Reset demo' }).click();
  await page.getByRole('button', { name: 'Delete everything and reset' }).click();
  await expect(
    page.getByRole('button', { name: 'Load the sample statement and accounts' }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Load the sample statement and accounts' }),
  ).toBeVisible();
});

test('data survives a reload', async ({ page }) => {
  await loadAndMatch(page);
  await page.waitForTimeout(2000);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('/#/reconcile');
  await expect(page.getByText('Balanced.')).toBeVisible({ timeout: 30_000 });
});

test('a second tab is warned about, because two tabs overwrite each other', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(page.getByText('This app is open in another tab')).toBeVisible();
  await expect(other.getByText('This app is open in another tab')).toBeVisible();
});
