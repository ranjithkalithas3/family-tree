import { test, expect } from '@playwright/test';

// These tests deliberately mock every Supabase HTTP request. The QA workflow
// uses placeholder credentials and cannot connect to the production project.
test.beforeEach(async ({ page }) => {
  await page.route('**/rest/v1/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'content-range': '0-0/0' },
      body: '[]',
    });
  });
  await page.route('**/auth/v1/**', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });
});

test('public family tree route loads without authentication', async ({ page }) => {
  await page.goto('/#/tree');
  await expect(page.getByText('No family data. An admin needs to import the GEDCOM file first.')).toBeVisible();
  await expect(page.getByRole('link', { name: /sign in/i })).toBeVisible();
});

test('login page exposes email and password controls', async ({ page }) => {
  await page.goto('/#/login');
  await expect(page.getByRole('heading', { name: /family tree/i })).toBeVisible();
  await expect(page.getByText('Email', { exact: true })).toBeVisible();
  await expect(page.locator('input[type="password"]')).toBeVisible();
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
});

test('public page does not overflow the mobile viewport horizontally', async ({ page }) => {
  await page.goto('/#/tree');
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
});

test('unknown routes safely return to the public tree', async ({ page }) => {
  await page.goto('/#/route-that-does-not-exist');
  await expect(page.getByText('No family data. An admin needs to import the GEDCOM file first.')).toBeVisible();
});
