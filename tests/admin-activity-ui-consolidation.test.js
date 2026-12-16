// Student Activity UI consolidation: structure and compactness only, synthetic anonymised data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright } from './helpers/pathway-geometry-harness.mjs';
import { openActivityDemo } from './helpers/admin-activity-harness.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const browserTest = loadPlaywright() && await findChromium() ? test : test.skip;

for (const width of [1280, 820, 390]) {
  browserTest(`activity list at ${width}px: unit-specific progress and no automatic attention flag`, async () => {
    const demo = await openActivityDemo({ root, width });
    try {
      await demo.show('list');
      const { page } = demo;
      assert.equal(await page.locator('[data-activity-row]').count(), 14);
      const text = await page.evaluate(() => { const clone = document.querySelector('.activity-table').cloneNode(true); clone.querySelectorAll('.vocab-sr').forEach(el => el.remove()); return clone.textContent; });
      assert.doesNotMatch(text, /Meaning: recognise|No Unit Check yet|None new/i);
      assert.equal(await page.locator('.activity-table[data-single-class="true"]').count(), 1);
      assert.ok(await page.locator('[data-activity-row] .vocab-pill[data-tone="done"]').count() >= 1, 'merits show as alert pills');
      assert.equal(await page.locator('[data-action="activity-student"]').count(), 14);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal page scroll');
      assert.ok(await page.evaluate(() => { const w = document.querySelector('.admin-table-wrap'); return w.scrollWidth <= w.clientWidth + 1; }), 'table does not scroll sideways');
      assert.deepEqual(demo.errors(), []);
    } finally { await demo.close(); }
  });
}

browserTest('activity detail keeps every section and its actions', async () => {
  const demo = await openActivityDemo({ root, width: 1280 });
  try {
    await demo.show('detail');
    const text = await demo.page.locator('.activity-detail-grid').innerText();
    for (const heading of ['Recorded engagement', 'Vocabulary progression', 'Vocabulary merits', 'Unit Checks', 'Recent activity']) assert.match(text, new RegExp(heading));
    assert.equal(await demo.page.locator('[data-action="activity-back"]').count(), 1);
    assert.equal(await demo.page.locator(".activity-rows li[data-pathway]").count(), 6);
    assert.doesNotMatch(text,/needs attention|stalled/i);
    assert.deepEqual(demo.errors(), []);
  } finally { await demo.close(); }
});

for(const width of [390,768,1440])browserTest(`Administration separation, retained access and responsive header at ${width}px`,async()=>{
 const demo=await openActivityDemo({root,width});
 try{
  const {page}=demo;
  await page.evaluate(async()=>{const {renderAdmin}=await import('/src/views/admin.js');const base={profile:{role:'admin',display_name:'Synthetic Admin'},accounts:[],classes:[]};const show=section=>renderAdmin(document.querySelector('#app'),{...base,section});show('accounts');document.querySelector('#app').addEventListener('click',event=>{const action=event.target.closest('[data-action]')?.dataset.action;if(action==='admin')show('accounts');else if(action?.startsWith('admin-section-'))show(action.slice('admin-section-'.length));});});
  await page.getByRole('heading',{name:'Administration',exact:true}).waitFor();
  const nav=page.getByRole('navigation',{name:'Administration sections'});
  assert.equal(await nav.getByRole('button').count(),3);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await nav.getByRole('button',{name:'Classes',exact:true}).click();
  assert.equal(await page.locator('[data-admin-section="classes"]').count(),1);
  await nav.getByRole('button',{name:'Bulk Import',exact:true}).click();
  assert.equal(await page.locator('[data-admin-section="import"]').count(),1);
  await page.getByRole('button',{name:'Activity & merits'}).click();
  assert.equal(await nav.count(),0);
  await page.getByRole('heading',{name:'Activity & merits',exact:true}).waitFor();
  await page.getByRole('button',{name:'Administration',exact:true}).click();
  await page.getByRole('heading',{name:'Administration',exact:true}).waitFor();
  assert.deepEqual(demo.errors(),[]);
 }finally{await demo.close();}
});
