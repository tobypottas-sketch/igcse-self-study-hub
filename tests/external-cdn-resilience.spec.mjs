import { test, expect } from 'playwright/test';

// Simulated restrictions only: proves no page needs a third-party CDN; it is not mainland China evidence.
const BASE = 'http://127.0.0.1:4173/';
const REQUIRED = [/\.supabase\.co$/, /^login\.microsoftonline\.com$/, /\.workers\.dev$/, /^tobypottas-sketch\.github\.io$/];
const isLocal = host => host === '127.0.0.1:4173';

async function blockThirdParty(page) {
  const blocked = [];
  await page.route(url => ['http:', 'https:'].includes(url.protocol) && !isLocal(url.host) && !REQUIRED.some(rule => rule.test(url.hostname)), route => {
    blocked.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  return blocked;
}

const ENTRY_PAGES = ['index.html', 'microsoft-sign-in.html', 'vocabulary.html', 'vocabulary-battles.html', 'email-writing.html',
  'email-writing-app.html', 'essay-writing.html', 'review-writing.html', 'review-academy-preview.html', 'reading.html', 'listening.html', 'paraphrasing.html'];

for (const path of ENTRY_PAGES) {
  test(`${path} initialises without third-party CDN requests`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const blocked = await blockThirdParty(page);
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await expect(page.locator('body')).not.toBeEmpty();
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
  });
}

for (const [name, viewport] of [['mobile', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }], ['desktop', { width: 1280, height: 900 }]]) {
  test(`password sign-in is usable with CDNs blocked on ${name}, cold and warm cache`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const blocked = await blockThirdParty(page);
    for (const pass of ['cold', 'warm']) {
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await page.getByText('Use your Hub password', { exact: true }).click();
      await expect(page.locator('form[data-form="login"] input[name="password"]'), pass).toBeEditable();
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
    }
    expect(blocked).toEqual([]);
  });
}

test('password sign-in reaches Supabase from the local bundle and reports rejected credentials', async ({ page }) => {
  await blockThirdParty(page);
  let tokenRequests = 0;
  await page.route('**/auth/v1/token**', route => {
    tokenRequests++;
    return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }) });
  });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByText('Use your Hub password', { exact: true }).click();
  await page.locator('input[name="email"]').fill('student@example.com');
  await page.locator('input[name="password"]').fill('incorrect-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect.poll(() => tokenRequests).toBe(1);
  await expect(page.locator('form[data-form="login"]')).toBeVisible();
});

test('Microsoft SSO initiation and failed callback stay on the local bundle', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const blocked = await blockThirdParty(page);
  await page.goto(BASE + 'microsoft-sign-in.html?error=access_denied', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-pilot-status]')).toContainText('cancelled or unavailable');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toBeVisible();
  expect(blocked).toEqual([]);
  expect(errors).toEqual([]);
});

test('failed Supabase bundle load shows a retry that recovers after connectivity returns', async ({ page }) => {
  let offline = true;
  let blocked = 0;
  await page.route(url => /\/src\/vendor\/supabase-[^/]+\.js$/.test(url.pathname), route => {
    if (offline) { blocked++; return route.abort('internetdisconnected'); }
    return route.continue();
  });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await expect(page.getByRole('alert')).toContainText('HUB-START-01');
  expect(blocked).toBeGreaterThanOrEqual(2);
  offline = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toBeVisible();
});

test('slow connection still reaches a usable sign-in screen', async ({ page }) => {
  await blockThirdParty(page);
  await page.route(url => isLocal(url.host), async route => { await new Promise(resolve => setTimeout(resolve, 150)); return route.continue(); });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByText('Use your Hub password', { exact: true }).click({ timeout: 30_000 });
  await expect(page.locator('input[name="password"]')).toBeEditable();
});
