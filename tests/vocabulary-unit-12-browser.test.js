import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright, serve } from './helpers/pathway-geometry-harness.mjs';
import { FAKE_SUPABASE } from './helpers/question-latency-harness.mjs';
import { membershipRowsForUnit } from '../scripts/generate-set-membership-sql.mjs';
import { unitCheckFor } from '../content/vocabulary/checks/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const playwright = loadPlaywright();
const executablePath = await findChromium() ?? playwright?.chromium.executablePath();
const browserTest = playwright && executablePath && existsSync(executablePath) ? test : test.skip;
const members = membershipRowsForUnit(12).map(({ unit, pathway, set, position, occurrenceId }) => ({
  unit_number:unit, pathway_id:pathway, set_number:set, position, occurrence_id:occurrenceId
}));
const fakeSupabase = FAKE_SUPABASE.replace('releases/unit-01.js', 'releases/unit-12.js')
  .replace(/data:\[.*?\], error:null \};(?=\n  const sets)/, `data:${JSON.stringify(members)}, error:null };`)
  .replace('unit_number:1, set_number:1', 'unit_number:12, set_number:1')
  .replace('function builder(table) {', `function builder(table) {
    if (table === 'vocabulary_unit_check_attempts') {
      const rows = JSON.parse(sessionStorage.getItem('unit12-checks') || '[]');
      const query = {
        select:() => query, eq:() => query,
        order:async () => ({ data:rows, error:null }),
        insert(row) { rows.push(row); sessionStorage.setItem('unit12-checks', JSON.stringify(rows)); return query; },
        single:async () => ({ data:rows.at(-1), error:null })
      };
      return query;
    }`)
  .replace('from:builder, functions:{ invoke }', `from:builder, functions:{ invoke },
    rpc:async name => name === 'start_vocabulary_mission'
      ? { data:{ mission_id:'u12-test-mission',mission_seed:'u12-test-seed',pathway_stage:'recognise',set_number:1,set_phase:'stage',weak_target_ids:[] },error:null }
      : { data:null,error:{ message:'Unsupported fixture RPC' } }`);

const shots = process.env.UNIT12_SHOTS_DIR;
const capture = async (page, filename) => {
  if (!shots) return;
  await mkdir(shots, { recursive:true });
  await page.screenshot({ path:path.join(shots, filename + '.png'), animations:'disabled' });
};

for (const width of [390, 820, 1440]) {
  browserTest(`Unit 12 student entry, scroll reset, pathways, banner and activities at ${width}px`, async () => {
    const { server, origin } = await serve(root);
    let browser;
    try {
      browser = await playwright.chromium.launch({ executablePath });
      const page = await browser.newPage({ viewport:{ width, height:950 }, reducedMotion:'reduce' });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/src/supabase.js', route => route.fulfill({ contentType:'text/javascript', body:fakeSupabase }));
      await page.route('**/src/vocabulary/router.js*', route => route.fulfill({
        contentType:'text/javascript', body:"import './app.js'; import './unit-check-controller.js';"
      }));
      if (width === 1440) {
        const views = await readFile(new URL('../src/vocabulary/views.js', import.meta.url), 'utf8');
        await page.route('**/src/vocabulary/views.js*', route => route.fulfill({
          contentType:'text/javascript',
          body:views.replace('export function renderVocabularyQuestion(', 'function originalRenderVocabularyQuestion(') + `
            export function renderVocabularyQuestion(root, options) {
              window.__unit12Question = options.question;
              window.__unit12Progress = options.sessionLabel;
              return originalRenderVocabularyQuestion(root, options);
            }
          `
        }));
      }
      await page.goto(`${origin}/vocabulary.html`);
      const card = page.locator('.vocab-unit-card[data-unit="12"]');
      await card.waitFor();
      assert.match(await card.innerText(), /Organisations and Volunteers/);
      assert.ok(await card.evaluate(element => {
        const title = element.querySelector('.vocab-unit-card__title');
        const art = element.querySelector('[data-unit-art="12"]').getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(title);
        const lines = [...range.getClientRects()];
        return lines.length <= 2 && title.scrollWidth <= title.clientWidth + 1
          && lines.every(line => line.right <= art.left + 2 || line.top >= art.bottom - 2);
      }), 'unit title fits cleanly without overlapping the card artwork');
      // Simulate scrolling down the Home screen before clicking Unit 12 to verify unit-entry scroll reset.
      await page.evaluate(() => { document.body.style.minHeight = '2200px'; window.scrollTo(0, 600); });
      assert.ok(await page.evaluate(() => window.scrollY >= 300), 'home page starts scrolled down before clicking unit');
      if (width === 390) {
        await card.scrollIntoViewIfNeeded();
        await capture(page, 'unit-12-selection-390');
      }
      await card.click();
      await page.locator('.vocab-pathway-card[data-pathway="meaning"]:not([disabled])').waitFor();
      assert.equal(await page.evaluate(() => window.scrollY), 0, 'opening Unit 12 resets viewport scroll to the top');
      await page.waitForFunction(() => {
        const img = document.querySelector('[data-unit-hero-art] img[data-art-png]');
        return img?.complete && img?.naturalWidth && getComputedStyle(img).opacity === '1';
      });
      assert.equal(await page.locator('.vocab-pathway-card:not([disabled])').count(), 6);
      assert.ok(await page.evaluate(() => {
        const hero = document.querySelector('.vocab-unit-hero').getBoundingClientRect();
        const art = document.querySelector('[data-unit-hero-art] img').getBoundingClientRect();
        const progress = document.querySelector('.vocab-progress-row').getBoundingClientRect();
        const stages = document.querySelector('.vocab-stage-strip')?.getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth + 1
          && hero.top >= 0
          && art.top >= hero.top && art.bottom <= hero.bottom + 1
          && (art.top >= progress.bottom || art.left >= progress.right)
          && (!stages || art.top >= stages.bottom - 1 || art.left >= stages.right - 1);
      }), 'banner artwork fits without clipping or covering progress or stage strip and hero opens at top');
      await capture(page, `unit-12-overview-${width}`);

      if (width === 1440) {
        // Also verify Administrator Student Sandbox preview opens Unit 12 at the top of the overview.
        const sandboxPage = await browser.newPage({ viewport:{ width:1440, height:950 }, reducedMotion:'reduce' });
        await sandboxPage.route('**/src/supabase.js', route => route.fulfill({ contentType:'text/javascript', body:fakeSupabase }));
        await sandboxPage.route('**/src/vocabulary/router.js*', route => route.fulfill({
          contentType:'text/javascript', body:"import './app.js'; import './unit-check-controller.js';"
        }));
        await sandboxPage.goto(`${origin}/vocabulary.html?preview=1&sandbox=1`);
        const sandboxCard = sandboxPage.locator('.vocab-unit-card[data-unit="12"]');
        await sandboxCard.waitFor();
        await sandboxPage.evaluate(() => { document.body.style.minHeight = '2200px'; window.scrollTo(0, 600); });
        await sandboxCard.click();
        await sandboxPage.locator('.vocab-pathway-card[data-pathway="meaning"]:not([disabled])').waitFor();
        assert.equal(await sandboxPage.evaluate(() => window.scrollY), 0, 'Administrator Student Sandbox opens Unit 12 at top');
        await capture(sandboxPage, 'unit-12-sandbox-overview-1440');
        await sandboxPage.close();

        const startMeaning = async () => {
          await page.locator('.vocab-pathway-card[data-pathway="meaning"]').click();
          await page.locator('[data-action="start-recommended"][data-pathway="meaning"]').click();
          await page.locator('.vocab-shell--session [data-choice-answer]').first().waitFor();
        };
        await startMeaning();
        await capture(page, 'unit-12-meaning');
        assert.equal(await page.locator('.vocab-shell--session[data-unit-theme=organisations-and-volunteers]').count(), 1);
        for (let done = 0; done < 10; done += 1) {
          const progress = await page.evaluate(() => window.__unit12Progress);
          assert.equal(progress, `${done} / 10 activities`);
          const choice = await page.evaluate(() => {
            const { acceptedAnswers } = window.__unit12Question.markingReference;
            return [...document.querySelectorAll('[data-choice-answer]')]
              .findIndex(button => acceptedAnswers.includes(button.dataset.choiceAnswer));
          });
          assert.ok(choice >= 0);
          await page.locator('[data-choice-answer]').nth(choice).click();
          await page.locator('[data-action="next-question"]').click();
          if (done === 2) {
            await page.reload();
            await card.click();
            await startMeaning();
          }
        }
        await page.locator('[data-session-finish-heading]').waitFor();
        await capture(page, 'unit-12-meaning-completion');
        await page.reload();
        await card.click();
      }
      if (width === 390) {
        for (const form of Object.values(unitCheckFor(12).forms)) {
          await page.locator('[data-unit-check-action="start"]').click();
          for (const question of form.questions) {
            const options = page.locator(`[data-question-id="${question.id}"]`);
            if (question.choices) {
              const values = await options.evaluateAll(rows => rows.map(row => row.value));
              await options.nth(values.indexOf(question.answer)).locator('..').click();
            } else {
              await options.fill(question.answer);
            }
            if (question === form.questions[0]) await capture(page, `unit-12-check-form-${form.id.toLowerCase()}`);
            if (question !== form.questions.at(-1)) await page.locator('[data-unit-check-action="next"]').click();
          }
          await page.locator('[data-unit-check-action="submit"]').click();
          await page.locator('[data-unit-check-action="back-unit"]').waitFor();
          await capture(page, `unit-12-check-complete-${form.id.toLowerCase()}`);
          await page.locator('[data-unit-check-action="back-unit"]').click();
        }
        assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('unit12-checks'))
          .map(row => [row.unit_number,row.form_id,row.score])), [[12,'A',10],[12,'B',10],[12,'C',10]]);
      }
      for (const [game, start] of [['blitz','blitz-start'],['connections','cx-start']]) {
        await page.locator(`[data-games-entry] [data-game="${game}"]`).click();
        await page.locator(`[data-game-act="${start}"]`).click();
        await page.locator(`.gm-shell[data-game="${game}"][data-phase="play"]`).waitFor();
        if (width === 390) await capture(page, `unit-12-${game}`);
        await page.locator('.gm-shell [data-game-act="lobby"]').click();
        await page.locator('[data-game-act="exit-unit"]').click();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      server.close();
    }
  });
}
