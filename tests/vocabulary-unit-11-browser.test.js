import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright, serve } from './helpers/pathway-geometry-harness.mjs';
import { FAKE_SUPABASE } from './helpers/question-latency-harness.mjs';
import { membershipRowsForUnit } from '../scripts/generate-set-membership-sql.mjs';
import { unitCheckFor } from '../content/vocabulary/checks/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const playwright = loadPlaywright();
const executablePath = await findChromium();
const browserTest = playwright && executablePath ? test : test.skip;
const members = membershipRowsForUnit(11).map(({ unit, pathway, set, position, occurrenceId }) => ({
  unit_number:unit, pathway_id:pathway, set_number:set, position, occurrence_id:occurrenceId
}));
const fakeSupabase = FAKE_SUPABASE.replace('releases/unit-01.js', 'releases/unit-11.js')
  .replace(/data:\[.*?\], error:null \};(?=\n  const sets)/, `data:${JSON.stringify(members)}, error:null };`)
  .replace('unit_number:1, set_number:1', 'unit_number:11, set_number:1')
  .replace('function builder(table) {', `function builder(table) {
    if (table === 'vocabulary_unit_check_attempts') {
      const rows = JSON.parse(sessionStorage.getItem('unit11-checks') || '[]');
      const query = {
        select:() => query, eq:() => query,
        order:async () => ({ data:rows, error:null }),
        insert(row) { rows.push(row); sessionStorage.setItem('unit11-checks', JSON.stringify(rows)); return query; },
        single:async () => ({ data:rows.at(-1), error:null })
      };
      return query;
    }`)
  .replace('from:builder, functions:{ invoke }', `from:builder, functions:{ invoke },
    rpc:async name => name === 'start_vocabulary_mission'
      ? { data:{ mission_id:'u11-test-mission',mission_seed:'u11-test-seed',pathway_stage:'recognise',set_number:1,set_phase:'stage',weak_target_ids:[] },error:null }
      : { data:null,error:{ message:'Unsupported fixture RPC' } }`);

const shots = process.env.UNIT11_SHOTS_DIR;
const capture = async (page, filename) => {
  if (!shots) return;
  await mkdir(shots, { recursive:true });
  await page.screenshot({ path:path.join(shots, filename + '.png'), animations:'disabled' });
};

for (const width of [390, 820, 1440]) {
  browserTest(`Unit 11 student entry, pathways, banner and activities at ${width}px`, async () => {
    const { server, origin } = await serve(root);
    const browser = await playwright.chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport:{ width, height:950 }, reducedMotion:'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/src/supabase.js', route => route.fulfill({ contentType:'text/javascript', body:fakeSupabase }));
      await page.route('**/src/vocabulary/router.js*', route => route.fulfill({
        contentType:'text/javascript', body:"import './app.js'; import './unit-check-controller.js';"
      }));
      await page.goto(`${origin}/vocabulary.html`);
      const card = page.locator('.vocab-unit-card[data-unit="11"]');
      await card.waitFor();
      assert.match(await card.innerText(), /Human Achievements/);
      await card.click();
      await page.locator('.vocab-pathway-card[data-pathway="meaning"]:not([disabled])').waitFor();
      await page.waitForFunction(() => {
        const img = document.querySelector('[data-unit-hero-art] img[data-art-png]');
        return img?.complete && img?.naturalWidth && getComputedStyle(img).opacity === '1';
      });
      assert.equal(await page.locator('.vocab-pathway-card:not([disabled])').count(), 6);
      assert.ok(await page.evaluate(() => {
        const hero = document.querySelector('.vocab-unit-hero').getBoundingClientRect();
        const art = document.querySelector('[data-unit-hero-art] img').getBoundingClientRect();
        const progress = document.querySelector('.vocab-progress-row').getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth + 1
          && art.top >= hero.top && art.bottom <= hero.bottom + 1
          && (art.top >= progress.bottom || art.left >= progress.right);
      }), 'banner artwork fits without clipping or covering progress');
      await capture(page, `unit-11-overview-${width}`);

      // Use the normal unit and game controls. The server fixture supplies published content and student state.
      if (width === 1440) {
        await page.locator('.vocab-pathway-card[data-pathway="meaning"]').click();
        await page.locator('[data-action="start-recommended"][data-pathway="meaning"]').click();
        await page.locator('.vocab-shell--session [data-choice-answer]').first().waitFor();
        await capture(page, 'unit-11-meaning');
        await page.locator('[data-action="leave-session"]').click();
        await page.locator('.vocab-pathway-card[data-pathway="meaning"]').waitFor();
      }
      if (width === 390) {
        for (const form of Object.values(unitCheckFor(11).forms)) {
          await page.locator('[data-unit-check-action="start"]').click();
          for (const question of form.questions) {
            const options = page.locator(`[data-question-id="${question.id}"]`);
            if (question.choices) {
              const values = await options.evaluateAll(rows => rows.map(row => row.value));
              await options.nth(values.indexOf(question.answer)).locator('..').click();
            } else {
              await options.fill(question.answer);
            }
            if (question === form.questions[0]) await capture(page, `unit-11-check-form-${form.id.toLowerCase()}`);
            if (question !== form.questions.at(-1)) await page.locator('[data-unit-check-action="next"]').click();
          }
          await page.locator('[data-unit-check-action="submit"]').click();
          await page.locator('[data-unit-check-action="back-unit"]').waitFor();
          await capture(page, `unit-11-check-complete-${form.id.toLowerCase()}`);
          await page.locator('[data-unit-check-action="back-unit"]').click();
        }
        assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('unit11-checks'))
          .map(row => [row.unit_number,row.form_id,row.score])), [[11,'A',10],[11,'B',10],[11,'C',10]]);
      }
      for (const [game, start] of [['blitz','blitz-start'],['connections','cx-start']]) {
        await page.locator(`[data-games-entry] [data-game="${game}"]`).click();
        await page.locator(`[data-game-act="${start}"]`).click();
        await page.locator(`.gm-shell[data-game="${game}"][data-phase="play"]`).waitFor();
        if (width === 390) await capture(page, `unit-11-${game}`);
        await page.locator('.gm-shell [data-game-act="lobby"]').click();
        await page.locator('[data-game-act="exit-unit"]').click();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      server.close();
    }
  });
}
