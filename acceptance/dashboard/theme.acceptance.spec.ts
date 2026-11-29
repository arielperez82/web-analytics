import { expect, test } from '@playwright/test';

import { signIn, stubApi } from './support';

test('the theme is picked on the settings page, applies at once and survives a reload', async ({
  page,
}) => {
  await stubApi(page, {});
  await signIn(page);

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Settings' })
  ).toBeVisible();
  await page.getByTitle('Dark').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
});

test('settings is reachable from the collapsed sidebar and the theme can be picked by keyboard', async ({
  page,
}) => {
  await stubApi(page, {});
  await signIn(page);

  await page.getByRole('button', { name: 'Sidebar' }).click();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'System' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
