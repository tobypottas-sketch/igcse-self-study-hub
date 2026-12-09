import { mkdir, writeFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const origin = 'http://127.0.0.1:4173';
const demo = origin + '/demo.html';
const storageKey = 'igcse-hub:public-demo:v1';
const sizes = [[1440, 900], [768, 1024], [390, 844]];

for (const [width, height] of sizes) {
  test(`public demo journey at ${width} × ${height}`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    const directory = testInfo.outputPath('demo-evidence');
    await mkdir(directory, { recursive: true });
    const requests = [];
    const blocked = [];
    const errors = [];
    const timings = {};
    page.on('request', request => requests.push({ url: request.url(), method: request.method(), type: request.resourceType() }));
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/') || request.method() !== 'GET' || ['fetch', 'xhr', 'websocket'].includes(request.resourceType())) {
        blocked.push(request.url());
        await route.abort();
      } else await route.continue();
    });
    page.on('dialog', dialog => dialog.accept());

    async function capture(label) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      // Route changes enable previously inactive stylesheets. Measure after styles,
      // fonts, artwork and finite question transitions have settled, not during the switch.
      if(label==='battle') {
        await expect.poll(()=>page.evaluate(()=>[...document.querySelectorAll('[data-demo-battles-sheet]')].every(sheet=>sheet.media==='all'&&!!sheet.sheet)),{message:'Battle stylesheets active',timeout:5000}).toBe(true);
      }
      await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
      await page.evaluate(async () => {
        const visible = [...document.images].filter(image => {
          const rect = image.getBoundingClientRect();
          return rect.top < innerHeight && rect.bottom > 0;
        });
        const question = document.querySelector('[data-study-question]');
        const transitions = (question?.getAnimations({ subtree: true }) ?? [])
          .filter(animation => Number.isFinite(animation.effect.getComputedTiming().endTime));
        await Promise.allSettled([...visible.map(image => image.decode()), ...transitions.map(animation => animation.finished)]);
      });
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      // Preserve the strict viewport assertion; report actual overflowing elements if it fails.
      const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
        overflow:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.right>innerWidth+1;}).slice(0,12).map(el=>({tag:el.tagName,className:String(el.className),right:Math.round(el.getBoundingClientRect().right)}))}));
      expect(geometry.scrollWidth, label+' '+JSON.stringify(geometry)).toBeLessThanOrEqual(geometry.width+1);
      await page.screenshot({ path: directory + '/' + label + '.png', animations: 'disabled' });
    }

    async function open(path, name) {
      const start = performance.now();
      await page.goto(demo + path);
      await expect(page.getByRole('heading', { name, exact: true }).first()).toBeVisible();
      timings[path || 'home'] = Math.round(performance.now() - start);
    }

    try {
      await open('', 'Welcome, Demo Student');
      await capture('home');
      const role = width === 1440 ? 'student' : width === 768 ? 'teacher' : 'admin';
      const authSentinel = JSON.stringify({ role, access_token: 'sentinel' });
      await page.evaluate(({ storageKey, authSentinel }) => {
        localStorage.setItem('sb-test-auth-token', authSentinel);
        localStorage.setItem(storageKey, '{broken');
      }, { storageKey, authSentinel });
      await page.reload();
      await expect(page.getByText('4,200 demo XP')).toBeVisible();
      await page.locator('a[data-app="vocabulary_paraphrase"]').click();
      const intro = page.getByRole('dialog', { name: 'How to earn school merits' });
      await expect(intro).toBeVisible();
      await intro.getByRole('button', { name: 'Got it!' }).click();
      await expect(intro).toHaveCount(0);
      // Scroll every card into view so lazy artwork is actually decoded and revealed.
      for (let unit = 1; unit <= 13; unit += 1) {
        const art = page.locator('[data-unit-art="' + unit + '"]');
        await art.scrollIntoViewIfNeeded();
        await expect(art).toHaveClass(/is-png-ready/);
        await expect(art.locator('img[data-art-png]')).toBeVisible();
      }
      const unitStart = performance.now();
      await page.locator('[data-action="open-unit"][data-unit="13"]').click();
      await expect(page.getByRole('heading', { name: 'Success and Fame' })).toBeVisible();
      await expect(page.locator('.vocab-pathways')).toBeVisible();
      timings['#unit-13'] = Math.round(performance.now() - unitStart);
      await expect(page.locator('[data-unit-hero-art="13"]')).toHaveClass(/is-png-ready/);
      for (const art of await page.locator('[data-pathway-art][data-art-slot]').all()) {
        await art.scrollIntoViewIfNeeded();
        await expect(art).toHaveClass(/is-png-ready/);
      }
      await capture('unit-overview');
      await page.locator('[data-pathway="meaning"]').click();
      await expect(page.getByRole('dialog', { name: 'How do you want to practise?' })).toBeVisible();
      await page.getByRole('button', { name: /Recommended/ }).click();
      await expect(page.locator('[data-choice-answer]').first()).toBeVisible();
      await capture('vocabulary-activity');
      for (let i = 0; i < 10; i += 1) {
        await page.locator('[data-choice-answer]').first().click();
        await page.locator('[data-action="next-question"]').click();
        if (i < 9) {
          const inView = await page.locator('[data-study-question]').evaluate(card => {
            const { top, bottom } = card.getBoundingClientRect();
            return top <= 20 || bottom <= innerHeight;
          });
          expect(inView).toBe(true);
        }
      }
      await expect(page.locator('[data-study-completion]')).toBeVisible();
      await capture('mission-completion');
      const mission = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).missions, storageKey);
      expect(Object.keys(mission)).toHaveLength(1);

      await open('#shop', 'XP REWARDS SHOP');
      await expect(page.locator('[data-reward-id="dreamwave"]')).toHaveCount(0);
      for (const category of ['themes', 'frames', 'badges', 'titles', 'effects', 'avatars']) {
        await page.locator('button.vocab-reward-tab[data-category="' + category + '"]').click();
        const cards = page.locator('article.vocab-shop-card');
        expect(await cards.count()).toBeGreaterThan(0);
        for (const card of await cards.all()) {
          const image = card.locator('.vocab-reward-picture > img');
          await image.scrollIntoViewIfNeeded();
          await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
        }
      }
      await page.locator('button.vocab-reward-tab[data-category="themes"]').click();
      await capture('shop');
      await page.getByRole('button', { name: /^Avatars \(/ }).click();
      const avatar = page.locator('article[data-reward-id="avatar-pixel-bot"]');
      await avatar.getByRole('button', { name: 'Claim' }).click();
      await avatar.getByRole('button', { name: 'Equip' }).click();
      await expect(avatar.getByRole('button', { name: 'Equipped' })).toBeDisabled();
      await capture('shop-equipped');

      await open('#diagnostic', 'Vocabulary Diagnostic');
      await page.getByRole('button', { name: 'Start sample diagnostic' }).click();
      await capture('diagnostic');
      for (let i = 0; i < 6; i += 1) {
        await page.locator('[data-demo-option]').first().click();
        await page.locator('[data-quiz-next]').click();
      }
      await expect(page.getByRole('heading', { name: 'Practice complete' })).toBeVisible();

      await open('#email', 'Informal Email Writing Studio');
      await page.locator('#demo-draft').fill('A draft that stays on this browser.');
      await page.reload();
      await expect(page.locator('#demo-draft')).toHaveValue('A draft that stays on this browser.');
      await open('#review', 'Write with confidence.');
      await page.getByRole('button', { name: 'Open Writing Studio →' }).click();
      await page.getByRole('button', { name: 'Continue to Write →' }).click();
      await page.locator('#wa-answer-editor').fill('The review draft stays in this demo.');
      await capture('writing');
      await page.reload();
      await page.getByRole('button', { name: 'Open Writing Studio →' }).click();
      await expect(page.locator('#wa-answer-editor')).toHaveValue('The review draft stays in this demo.');

      await open('#homework', 'My Homework');
      await expect(page.getByText('Unit 4 — Transport practice', { exact: true })).toBeVisible();
      await capture('homework');
      await open('#achievements', 'Achievements');
      await expect(page.getByRole('dialog', { name: 'Achievements' })).toBeVisible();
      await expect(page.getByText('First Steps', { exact: true })).toBeVisible();
      await open('#leaderboard', '🏆 Leaderboard');
      await page.getByRole('dialog', { name: '🏆 Leaderboard' }).getByRole('button', { name: 'All Classes' }).click();
      await expect(page.getByRole('dialog', { name: '🏆 Leaderboard' })).toBeVisible();
      await capture('leaderboard');
      await open('#battle', 'Vocabulary Battles');
      await expect(page.getByRole('heading', { name: 'Weekly Champions' })).toBeVisible();
      await capture('battle');

      await open('?mode=staff&user=pretend#admin', 'Page unavailable');
      await page.getByRole('button', { name: 'Reset Demo' }).click();
      await expect(page.getByRole('heading', { name: 'Welcome, Demo Student' })).toBeVisible();
      expect(await page.evaluate(key => [localStorage.getItem(key), localStorage.getItem('sb-test-auth-token')], storageKey))
        .toEqual([null, authSentinel]);
      expect(blocked).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await writeFile(directory + '/network-and-timing.json', JSON.stringify({ width, height, requests, blocked, errors, timings }, null, 2));
    }
  });
}
