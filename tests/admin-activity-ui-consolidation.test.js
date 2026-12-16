// Student Activity UI consolidation: structure and compactness only, synthetic anonymised data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright } from './helpers/pathway-geometry-harness.mjs';
import { openActivityDemo } from './helpers/admin-activity-harness.mjs';

const evidenceDir=process.env.ADMIN_EVIDENCE_DIR;
if(evidenceDir)await mkdir(evidenceDir,{recursive:true});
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
  if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'administration-'+width+'-accounts.png'),fullPage:true});
  assert.equal(await nav.getByRole('button').count(),3);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await nav.getByRole('button',{name:'Classes',exact:true}).click();
  assert.equal(await page.locator('[data-admin-section="classes"]').count(),1);
  if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'administration-'+width+'-classes.png'),fullPage:true});
  await nav.getByRole('button',{name:'Bulk Import',exact:true}).click();
  assert.equal(await page.locator('[data-admin-section="import"]').count(),1);
  if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'administration-'+width+'-import.png'),fullPage:true});
  await page.getByRole('button',{name:'Activity & merits'}).click();
  assert.equal(await nav.count(),0);
  await page.getByRole('heading',{name:'Activity & merits',exact:true}).waitFor();
  if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'administration-'+width+'-activity.png'),fullPage:true});
  await page.getByRole('button',{name:'Administration',exact:true}).click();
  await page.getByRole('heading',{name:'Administration',exact:true}).waitFor();
  assert.deepEqual(demo.errors(),[]);
 }finally{await demo.close();}
});

test('paired administration rendering benchmark against exact baseline',{skip:!process.env.ADMIN_BASELINE_DIR||!(loadPlaywright()&&await findChromium())},async()=>{
 const a=await openActivityDemo({root:process.env.ADMIN_BASELINE_DIR,width:1440}),b=await openActivityDemo({root,width:1440});
 const results={baseline:[],candidate:[]};
 try{
  const sample=async d=>d.page.evaluate(async()=>{
    const {renderAdmin}=await import('/src/views/admin.js');
    const profile={role:'admin',display_name:'Synthetic Administrator'};
    const classes=Array.from({length:5},(_,i)=>({id:'c'+i,className:'G9 ESL '+i,active:true,students:[],teachers:[]}));
    const accounts=Array.from({length:100},(_,i)=>({id:'s'+i,displayName:'Synthetic Student '+i,email:'s'+i+'@example.invalid',role:'student',active:true,currentClass:classes[i%5].className,currentClassId:classes[i%5].id}));
    const root=document.querySelector('#app'),model={profile,classes,accounts};
    const start=performance.now();renderAdmin(root,{...model,section:'accounts'});void root.offsetHeight;
    const accountsMs=performance.now()-start,begin=performance.now();renderAdmin(root,{...model,section:'classes'});void root.offsetHeight;
    return {accountsMs,classesMs:performance.now()-begin};
  });
  await sample(a);await sample(b);
  for(let i=0;i<10;i++)for(const key of i%2?['candidate','baseline']:['baseline','candidate'])results[key].push(await sample(key==='baseline'?a:b));
  const stats=rows=>Object.fromEntries(Object.keys(rows[0]).map(key=>{const v=rows.map(row=>row[key]).sort((a,b)=>a-b);return[key,{median:(v[4]+v[5])/2,p95:v[9]}]}));
  const report={results,baseline:stats(results.baseline),candidate:stats(results.candidate),conditions:'Same Chromium runner, 1440px, synthetic roster of 100 accounts and five classes. CPU render and layout only; no queries issued by renderAdmin. Data loaders untouched.'};
  if(evidenceDir)await writeFile(path.join(evidenceDir,'admin-performance.json'),JSON.stringify(report,null,2));
  console.log('PAIRED_ADMIN_PERFORMANCE '+JSON.stringify(report));
 }finally{await a.close();await b.close();}
});
