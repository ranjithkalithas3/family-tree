import { test, expect } from '@playwright/test';

// These tests deliberately mock every Supabase HTTP request. The QA workflow
// uses placeholder credentials and cannot connect to the production project.
test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => console.log('[browser pageerror]', error.stack ?? error.message));
  page.on('console', message => {
    if (message.type() === 'error') console.log('[browser console error]', message.text());
  });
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

test('public visitors never see admin bulk-delete controls', async ({ page }) => {
  await page.goto('/#/list/people');
  await expect(page.locator('[aria-label="Admin bulk delete"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /delete selected/i })).toHaveCount(0);
});

test('unknown routes safely return to the public tree', async ({ page }) => {
  await page.goto('/#/route-that-does-not-exist');
  await expect(page.getByText('No family data. An admin needs to import the GEDCOM file first.')).toBeVisible();
});

import { parseGedcom } from '../src/gedcom/parser';
import { toTamil, remember } from '../src/lib/tamil';
import { normalizePersonName } from '../src/lib/name';

test('GEDCOM parser reads individuals, dates, places and family links', async () => {
  const parsed = parseGedcom([
    '0 HEAD',
    '0 @I1@ INDI', '1 NAME John /Smith/', '1 SEX M', '1 BIRT', '2 DATE 1 JAN 1980', '2 PLAC Chennai', '1 FAMS @F1@',
    '0 @I2@ INDI', '1 NAME Jane /Smith/', '1 SEX F', '1 DEAT', '2 DATE 2 FEB 2020',
    '0 @I3@ INDI', '1 NAME Child /Smith/', '1 FAMC @F1@',
    '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@', '1 MARR', '2 DATE 2005', '2 PLAC Madurai',
    '0 TRLR'
  ].join('\r\n'));
  expect(parsed.individuals.size).toBe(3);
  expect(parsed.individuals.get('@I1@')?.givenName).toBe('John');
  expect(parsed.individuals.get('@I1@')?.surname).toBe('Smith');
  expect(parsed.individuals.get('@I1@')?.birthPlace).toBe('Chennai');
  expect(parsed.individuals.get('@I2@')?.deceased).toBe(true);
  expect(parsed.families.get('@F1@')?.children).toEqual(['@I3@']);
  expect(parsed.families.get('@F1@')?.marriagePlace).toBe('Madurai');
});

test('Tamil transliteration preserves multi-word spacing and known surnames', async () => {
  expect(toTamil('Kali Nadar')).toBe('காளி நாடார்');
  expect(toTamil('Kali   Nadar')).toBe('காளி   நாடார்');
  remember([{ en: 'QA Manual Name', ta: 'சோதனை கைமுறை பெயர்' }]);
  expect(toTamil('QA Manual Name')).toBe('சோதனை கைமுறை பெயர்');
});

test('GEDCOM parser accepts BOM and flattened records', async () => {
  const parsed = parseGedcom('\uFEFF0 HEAD 1 GEDC 2 VERS 5.5.1 0 @I1@ INDI 1 NAME Flat /Record/ 1 SEX M 0 TRLR');
  expect(parsed.individuals.size).toBe(1);
  expect(parsed.individuals.get('@I1@')?.givenName).toBe('Flat');
});

test('GEDCOM parser ignores malformed lines and unsupported record types safely', async () => {
  const parsed = parseGedcom('not a GEDCOM line\n0 @S1@ SOUR\n1 TITL ignored\n0 @I1@ INDI\n1 NAME Safe /Person/');
  expect(parsed.individuals.size).toBe(1);
  expect(parsed.families.size).toBe(0);
});


test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    console.log('[failed page URL]', page.url());
    console.log('[failed page body]', (await page.locator('body').innerText()).slice(0, 4000));
  }
});


test('responsive layout fits narrow phones through large desktop widths', async ({ page }) => {
  await page.goto('/#/tree');
  for (const width of [320, 360, 375, 390, 430, 600, 768, 800, 801, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: width <= 430 ? 780 : 900 });
    await page.waitForTimeout(30);
    const layout = await page.evaluate(() => {
      const header = document.querySelector('.app-header')?.getBoundingClientRect();
      const search = document.querySelector('.header-search')?.getBoundingClientRect();
      const content = document.querySelector('.main-content')?.getBoundingClientRect();
      return {
        viewport: document.documentElement.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        headerRight: header?.right ?? 0,
        searchLeft: search?.left ?? 0,
        searchRight: search?.right ?? 0,
        contentRight: content?.right ?? 0,
        viewportMeta: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
      };
    });
    expect(layout.documentWidth, `document overflow at ${width}px: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(width + 1);
    expect(layout.bodyWidth, `body overflow at ${width}px: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(width + 1);
    expect(layout.headerRight).toBeLessThanOrEqual(width + 1);
    expect(layout.searchRight).toBeLessThanOrEqual(width + 1);
    expect(layout.searchLeft).toBeGreaterThanOrEqual(-1);
    expect(layout.contentRight).toBeLessThanOrEqual(width + 1);
    expect(layout.viewportMeta).not.toMatch(/user-scalable=no|maximum-scale=1(?:\.0)?(?:,|$)/i);
  }
});

test('mobile navigation remains reachable above the device safe area', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/#/tree');
  const nav = page.locator('.sidebar');
  await expect(nav).toBeVisible();
  const box = await nav.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.y + box!.height).toBeGreaterThanOrEqual(600);
  await expect(page.locator('.header-search input')).toBeVisible();
});


test('person name normalization preserves internal spaces exactly', async () => {
  expect(normalizePersonName('  QA_TEST_ First  Name  ')).toBe('QA_TEST_ First  Name');
});

test('unconnected filter shows a visible paused-generation notice and preserves selection', async ({ page }) => {
  const user = {
    id: 'qa-admin-user',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'qa-admin@example.test',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const session = {
    access_token: 'qa-access-token',
    token_type: 'bearer',
    expires_in: 3600,
    refresh_token: 'qa-refresh-token',
    user,
  };
  await page.route('**/auth/v1/token?grant_type=password', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(session),
  }));
  await page.route('**/rest/v1/user_roles*', route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'content-range': '0-0/1' }, body: JSON.stringify([{ role: 'admin' }]),
  }));
  const people = [
    { id: 'p1', given_name: 'Parent', surname: 'One', sex: 'M', is_living: true },
    { id: 'p2', given_name: 'Parent', surname: 'Two', sex: 'F', is_living: true },
    { id: 'c1', given_name: 'Child', surname: 'One', sex: 'U', is_living: true },
    { id: 'u1', given_name: 'Unconnected', surname: 'Person', sex: 'U', is_living: true },
  ];
  await page.route('**/rest/v1/public_persons*', route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'content-range': '0-3/4' }, body: JSON.stringify(people),
  }));
  await page.route('**/rest/v1/public_families*', route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'content-range': '0-0/1' },
    body: JSON.stringify([{ id: 'f1', husband_id: 'p1', wife_id: 'p2', created_at: '2020-01-01T00:00:00Z' }]),
  }));
  await page.route('**/rest/v1/public_family_children*', route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'content-range': '0-0/1' },
    body: JSON.stringify([{ family_id: 'f1', child_id: 'c1', child_order: 0, sort_order: 0 }]),
  }));
  await page.goto('/#/login');
  await page.locator('form input[inputmode="email"]').fill('qa-admin@example.test');
  await page.locator('input[type="password"]').fill('test-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/#\/home$/);
  await page.goto('/#/list/people');
  const generation = page.getByLabel('Filter by generation');
  const connection = page.getByLabel('Filter connected people');
  await expect(generation).toBeVisible();
  await generation.selectOption('2');
  await connection.selectOption('unconnected');
  const notice = page.getByRole('status');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Generation filter paused while showing unconnected people');
  await expect(notice).toContainText('Your previous selection will be restored');
  await expect(generation).toHaveValue('2');
  await expect(page.getByRole('link', { name: 'Unconnected Person' })).toBeVisible();
});
