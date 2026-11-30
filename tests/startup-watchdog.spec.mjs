import { test, expect } from 'playwright/test';
const base = 'http://127.0.0.1:4173/';
test('main module failure exposes independent recovery and retry', async ({ page }) => {
  let fail = true;
  await page.route('**/src/app.js*', route => fail ? route.abort() : route.continue());
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#startup-recovery')).toBeVisible({ timeout: 25000 });
  await expect(page.locator('#startup-recovery')).toContainText('HUB-START-02');
  fail = false;
  await page.locator('#startup-retry').click();
  await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toBeVisible();
  await expect(page.locator('#startup-recovery')).toBeHidden();
});
test('successful startup cancels watchdog', async ({ page }) => {
  await page.goto(base);
  await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toBeVisible();
  await page.waitForTimeout(21000);
  await expect(page.locator('#startup-recovery')).toBeHidden();
});
test('stalled client bundle exposes recovery', async ({ page }) => {
  await page.route('**/src/vendor/supabase-*.js', async route => {
    await new Promise(resolve => setTimeout(resolve, 24000));
    await route.abort().catch(() => {});
  });
  await page.goto(base, { waitUntil: 'commit' });
  await expect(page.locator('#startup-recovery')).toBeVisible({ timeout: 25000 });
});
