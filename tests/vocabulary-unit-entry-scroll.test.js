import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright, serve } from './helpers/pathway-geometry-harness.mjs';
import { FAKE_SUPABASE } from './helpers/question-latency-harness.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const playwright = loadPlaywright();
const executablePath = await findChromium() ?? playwright?.chromium.executablePath();
const browserTest = executablePath && existsSync(executablePath) ? test : test.skip;
const units = [7, 11, 1, 2, 3, 4, 5, 6, 8, 9, 10];
const releases = units.map(n => 'unit-' + String(n).padStart(2, '0'));
const fixture = FAKE_SUPABASE
  .replace("import unit from '/content/vocabulary/releases/unit-01.js';", releases.map((release, index) =>
    `import release${index} from '/content/vocabulary/releases/${release}.js';`).join('\n')
    + `\nconst unit = Object.fromEntries(['occurrences', 'items', 'contexts', 'activities'].map(key => [key, [${releases.map((_, index) => 'release' + index)}].flatMap(release => release[key])]));`)
  .replace("if (prop === 'single')", `if (prop === 'eq') return (column, value) => {
      if (column === 'unit_number') q.unit = Number(value);
      return proxy;
    };
    if (prop === 'in') return (column, values) => {
      q.include = { column, values:new Set(values) };
      return proxy;
    };
    if (prop === 'single')`)
  .replace('Promise.resolve(run(target)).then(resolve, reject)', `(async () => {
      if (target.unit && window.__holdUnitReads) await window.__holdUnitReads;
      const result = run(target);
      if (target.table === 'vocabulary_pathway_sets' && window.__refreshSets) {
        result.data = [{ pathway_id:'meaning', unit_number:target.unit, set_number:1,
          stage:'match', phase:'stage', status:'active', completed_stages:['recognise'] }];
      }
      if (target.unit && Array.isArray(result.data)) {
        result.data = result.data.filter(row => !row.unit_number || row.unit_number === target.unit);
      }
      if (target.include && Array.isArray(result.data)) {
        const { column, values } = target.include;
        result.data = result.data.filter(row => values.has(row[column]));
      }
      return result;
    })().then(resolve, reject)`)
  .replace("role:'student'", "role:window.__sandbox ? 'admin' : 'student', must_change_password:false")
  .replace("if (name !== 'vocabulary-attempt-action')", "if (name === 'vocabulary-diagnostic') return { data:{ completed:true }, error:null };\n  if (name !== 'vocabulary-attempt-action')");

async function openFromScrolledList(page, unit, nested) {
  const card = page.locator(`.vocab-unit-card[data-unit="${unit}"]`);
  await card.waitFor();
  return card.evaluate((button, nested) => {
    const app = document.getElementById('vocabularyApp');
    const scroller = nested ? app : document.scrollingElement;
    scroller.scrollTo({ top:1000, behavior:'instant' });
    const previous = scroller.scrollTop;
    const frames = [];
    const readFrame = () => {
      const header = app.querySelector('.vocab-topbar--unit');
      if (header) frames.push({
        top:scroller.scrollTop,
        header:header.getBoundingClientRect().top,
        bottom:header.getBoundingClientRect().bottom,
        viewport:innerHeight
      });
    };
    window.__holdUnitReads = new Promise(resolve => { window.__releaseUnitReads = resolve; });
    button.click();
    const overviewWasImmediate = Boolean(app.querySelector('.vocab-unit-hero'));
    readFrame();
    window.__unitScrollFrames = frames;
    window.__sampleUnitScroll = readFrame;
    const tick = () => {
      if (window.__unitScrollFrames !== frames) return;
      readFrame();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return { previous, overviewWasImmediate };
  }, nested);
}

const shots = process.env.UNIT_SCROLL_SHOTS_DIR;
async function capture(page, name) {
  if (!shots) return;
  await mkdir(shots, { recursive:true });
  await page.screenshot({ path:`${shots}/${name}.png`, animations:'disabled' });
}

for (const [name, width, height, sandbox, nested, embedded] of [
  ['student desktop', 1440, 950, false, false],
  ['student tablet', 820, 900, false, false],
  ['student mobile', 390, 844, false, false],
  ['Student Sandbox mobile', 390, 844, true, false],
  ['embedded Student Sandbox desktop', 1440, 950, true, false, true],
  ['nested scrolling container', 820, 900, false, true]
]) {
  browserTest(`Unit entry resets the scroll position in ${name}`, async () => {
    const { server, origin } = await serve(root);
    let browser;
    try {
      browser = await playwright.chromium.launch({ executablePath });
      const host = await browser.newPage({ viewport:{ width, height } });
      let page = host;
      page.setDefaultTimeout(8000);
      await page.addInitScript(value => { window.__sandbox = value; }, sandbox);
      await page.route('**/src/supabase.js', route => route.fulfill({ contentType:'text/javascript', body:fixture }));
      if (sandbox) {
        if (embedded) {
          const hostUrl = `${origin}/sandbox-test-host`;
          await host.route(hostUrl, route => route.fulfill({
            contentType:'text/html',
            body:'<!doctype html><iframe title="Student Sandbox workspace" src="/admin-sandbox.html?embedded=1" style="width:1180px;height:760px"></iframe>'
          }));
          await host.goto(hostUrl);
          page = host.frame({ url:`${origin}/admin-sandbox.html?embedded=1` });
          assert.ok(page, 'the same-origin Sandbox iframe is loaded');
        } else {
          await page.goto(`${origin}/admin-sandbox.html`);
        }
        await page.locator('a[href="vocabulary.html?preview=1&sandbox=1"]').click();
      } else {
        await page.goto(`${origin}/vocabulary.html`);
      }
      await page.locator('.vocab-unit-card').first().waitFor().catch(async error => {
        throw new Error(await page.locator('#vocabularyApp').innerText(), { cause:error });
      });
      if (nested) await page.addStyleTag({ content:'#vocabularyApp { height: 75vh; overflow-y: auto; }' });
      for (const unit of (nested ? [7] : units)) {
        for (const cached of [false, true]) {
          // A changed server response forces the cached unit to repaint once.
          await page.evaluate(value => { window.__refreshSets = value; }, cached && !sandbox);
          if (cached && !sandbox) {
            await page.evaluate(() => {
              const app = document.getElementById('vocabularyApp');
              let renders = 0;
              const observer = new MutationObserver(() => {
                if (app.querySelector('.vocab-topbar--unit') && ++renders === 2) {
                  window.__cachedUnitRepaint = true;
                  observer.disconnect();
                }
              });
              window.__cachedUnitRepaint = false;
              observer.observe(app, { childList:true });
            });
          }
          const start = await openFromScrolledList(page, unit, nested);
          assert.ok(start.previous > 0, 'the unit list had a non-zero scroll offset');
          assert.equal(start.overviewWasImmediate, cached);
          if (!cached) {
            await page.locator(`.vocab-unit-card[data-unit="${unit}"][aria-busy="true"]`).waitFor();
            await page.evaluate(() => window.__releaseUnitReads());
          }
          const overview = page.locator(`.vocab-shell[data-unit-number="${unit}"] .vocab-unit-hero`);
          await overview.locator('h1').waitFor().catch(async error => {
            throw new Error(await page.locator('#vocabularyApp').innerText(), { cause:error });
          });
          if (cached) await page.evaluate(() => window.__releaseUnitReads());
          if (cached && !sandbox) await page.waitForFunction(() => window.__cachedUnitRepaint);
          await page.waitForFunction(() => window.__unitScrollFrames.length >= 5);
          if (width === 390 && !cached && [7, 9, 10, 11].includes(unit)) {
            await page.waitForFunction(() => document.querySelector('[data-unit-hero-art] img')?.naturalWidth);
            assert.ok(await overview.evaluate(hero => {
              const art = hero.querySelector('[data-unit-hero-art] img').getBoundingClientRect();
              const mastery = hero.querySelector('[data-learning-progress]').getBoundingClientRect();
              return art.top >= mastery.bottom;
            }), `Unit ${unit} artwork leaves the mobile mastery breakdown visible`);
            if (!sandbox && [7, 11].includes(unit)) await capture(page, `unit-${unit}-mobile`);
          }
          const frames = await page.evaluate(() => {
            window.__sampleUnitScroll();
            const sampled = window.__unitScrollFrames;
            window.__unitScrollFrames = null;
            return sampled;
          });
          assert.ok(frames.every(frame => frame.top === 0 && frame.header >= 0 && frame.bottom <= frame.viewport),
            `Unit ${unit} (${cached ? 'cached' : 'cold'}) header stayed visible: ${JSON.stringify(frames[0])}`);
          await page.locator('[data-action="back-units"]').evaluate(button => button.click());
          await page.waitForFunction(() => !document.querySelector('[data-vocab-loading-status]')
            && Boolean(document.querySelector('.vocab-unit-card')));
        }
      }
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
}
