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
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveAttribute(
    'data-collapsed',
    'true'
  );
  await page.getByRole('radio', { name: 'System' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

for (const viewport of [
  { name: 'desktop', width: 1100, height: 700 },
  { name: 'phone', width: 375, height: 700 },
]) {
  test(`the account menu opens fully inside the ${viewport.name} viewport`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await stubApi(page, {});
    await signIn(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    const box = await page
      .getByRole('dialog', { name: 'Account' })
      .boundingBox();

    expect(box).not.toBeNull();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      viewport.width
    );
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
      viewport.height
    );
    await expect(page.getByRole('link', { name: 'Settings' })).toBeInViewport();
  });
}

test('the chosen theme icon is marked and others are not', async ({ page }) => {
  await stubApi(page, {});
  await signIn(page);
  await page.goto('/settings');

  await page.getByTitle('Light').click();

  const transparent = 'rgba(0, 0, 0, 0)';
  await expect(page.getByTitle('Light')).not.toHaveCSS(
    'background-color',
    transparent
  );
  await expect(page.getByTitle('Dark')).toHaveCSS(
    'background-color',
    transparent
  );
});
