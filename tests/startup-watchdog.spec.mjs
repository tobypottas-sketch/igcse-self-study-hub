import { test, expect } from 'playwright/test';

const base = 'http://127.0.0.1:4173/';
const panel = page => page.locator('#hub-startup-error');
const microsoft = page => page.getByRole('link', { name: 'Sign in with Microsoft' });

async function freezeClock(page) {
  const time = new Date('2026-01-01T10:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 60_000));
}

test('main module failure exhausts bounded retries then manual retry recovers', async ({ page, browserName }) => {
  let fail = true;
  let failedRequests = 0;
  await page.route('**/src/app.js?*', route => { if (fail) { failedRequests++; return route.abort('internetdisconnected'); } return route.continue(); });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await expect(panel(page)).toBeVisible({ timeout: 20000 });
  expect(failedRequests).toBe(4);
  expect(new URL(page.url()).searchParams.get('hub_retry_count')).toBe('3');
  await expect(page.getByRole('alert')).toContainText('HUB-START-02');

  const product = browserName === 'webkit' ? 'Safari' : 'Chrome';
  const versionPattern = browserName === 'webkit' ? /Version\/([\d.]+)/ : /Chrome\/([\d.]+)/;
  const userAgent = await page.evaluate(() => navigator.userAgent);
  const version = versionPattern.exec(userAgent)?.[1];
  expect(version).toBeTruthy();
  const build = await page.locator('#hub-build').innerText();
  const entry = await page.locator('script[src*="src/app.js?v="]').getAttribute('src');
  const entryRevision = new URL(entry, base).searchParams.get('v');
  expect(entryRevision).toBeTruthy();
  expect(build).toBe('Build ' + entryRevision);
  const release = await page.locator('#hub-build').getAttribute('data-release');
  expect(release).toMatch(/^\d{4}\.\d{2}\.\d{2}-r\d+$/);
  await expect(page.locator('#hub-startup-details')).toHaveText('Browser: ' + product + ' ' + version + ' · Release: ' + release);
  expect(new URL(page.url()).searchParams.has('hub_retry')).toBe(true);

  fail = false;
  await panel(page).getByRole('button', { name: 'Try again' }).click();
  await expect(microsoft(page)).toBeVisible();
  await expect(panel(page)).toBeHidden();
  expect(new URL(page.url()).searchParams.has('hub_retry')).toBe(false);
});

test('slow startup remains visible at 20 seconds; bounded timeout and late startup recovery', async ({ page }) => {
  await freezeClock(page);
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  let requested;
  const bundleRequested = new Promise(resolve => { requested = resolve; });
  await page.route('**/src/vendor/supabase-*.js', async route => {
    requested();
    await pending;
    await route.continue();
  });

  try {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await bundleRequested;
    await page.locator('#app').evaluate(app => {
      app.innerHTML = '<div class="notice">Checking your connection…</div>';
    });
    await page.clock.runFor(19_999);
    await expect(panel(page)).toBeHidden();
    await page.clock.runFor(1);
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#hub-startup-slow')).toBeVisible();
    await expect(page.locator('#app')).toBeVisible();
    await page.clock.runFor(70_000);
    await expect(panel(page)).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('HUB-START-03');
    await expect(page.locator('#app')).toBeHidden();
    await panel(page).getByRole('button', { name: 'Try again' }).focus();
  } finally {
    resume();
  }

  await expect(microsoft(page)).toBeVisible();
  await expect(panel(page)).toBeHidden();
  await expect(page.locator('#app')).toBeFocused();
});

test('healthy cold and warm starts keep the watchdog inactive through sign-in navigation', async ({ page }) => {
  await page.clock.install();
  // Keep routing disabled so Playwright leaves the real HTTP cache enabled.
  await page.goto(base);
  for (const pass of ['cold', 'warm']) {
    if (pass === 'warm') await page.reload();
    await expect(microsoft(page), pass).toBeVisible();
    await expect(panel(page), pass).toBeHidden();
    await page.getByText('Use your Hub password', { exact: true }).click();
    await expect(page.locator('input[name="password"]'), pass).toBeEditable();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true }), pass).toBeEnabled();
    await page.clock.fastForward(20_001);
    await expect(panel(page), pass).toBeHidden();
  }

  await microsoft(page).click();
  await expect(page).toHaveURL(/microsoft-sign-in\.html\?mode=standalone$/);
  const signIn = page.getByRole('button', { name: 'Sign in with Microsoft' });
  await expect(signIn).toBeVisible();
  await expect(signIn).toBeEnabled();
  await page.goBack();
  await expect(microsoft(page)).toBeVisible();
  await page.clock.fastForward(20_001);
  await expect(panel(page)).toBeHidden();
});

test('Microsoft sign-in starts Azure OAuth from the Hub entry point', async ({ page }) => {
  await page.route('**/auth/v1/authorize?*', route => route.fulfill({
    contentType: 'text/html', body: '<h1>Simulated OAuth provider</h1>'
  }));
  await page.goto(base);
  await microsoft(page).click();
  const authorization = page.waitForRequest(request => new URL(request.url()).pathname === '/auth/v1/authorize');
  await page.getByRole('button', { name: 'Sign in with Microsoft' }).click();
  const url = new URL((await authorization).url());
  expect(url.searchParams.get('provider')).toBe('azure');
  expect(url.searchParams.get('code_challenge')).toBeTruthy();
  await expect(page.getByRole('heading', { name: 'Simulated OAuth provider' })).toBeVisible();
});

test('the Hub login screen loads when access to browser storage throws', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, name, {
        get() { throw new DOMException('Storage is blocked', 'SecurityError'); }
      });
    }
  });
  await page.goto(base);
  await expect(microsoft(page)).toBeVisible();
  await page.getByText('Use your Hub password', { exact: true }).click();
  await expect(page.locator('input[name="password"]')).toBeEditable();
  await expect(panel(page)).toBeHidden();
});
