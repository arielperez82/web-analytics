import { expect, test } from '@playwright/test';

import { signIn, stubApi } from './support';

test('the theme is chosen from the account menu, applies at once and survives a reload', async ({
  page,
}) => {
  await stubApi(page, {});
  await signIn(page);

  await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue(
    'dark'
  );
});

test('the account menu stays reachable when the sidebar is collapsed', async ({
  page,
}) => {
  await stubApi(page, {});
  await signIn(page);

  await page.getByRole('button', { name: 'Sidebar' }).click();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('contrast');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast');
});
