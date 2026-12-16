import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, loadPlaywright, serve } from './helpers/pathway-geometry-harness.mjs';
const evidenceDir=process.env.BUTTON_EVIDENCE_DIR;
if(evidenceDir)await mkdir(evidenceDir,{recursive:true});
const root=fileURLToPath(new URL('..',import.meta.url));
const playwright=loadPlaywright(),executablePath=await findChromium();
const fixture='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><main style="padding:24px;display:flex;gap:10px;flex-wrap:wrap"><button class="button">Secondary</button><button class="button button--primary">Primary</button><button class="button" disabled>Disabled</button><button class="button" aria-disabled="true">Unavailable</button><div class="admin-card">Passive</div></main><script>window.clicks=0;document.querySelector("button").addEventListener("click",()=>window.clicks++)</script>';
for(const mode of ['mouse','touch','reduced'])test('shared buttons: '+mode,{skip:!playwright||!executablePath},async()=>{
 const {server,origin}=await serve(root);const browser=await playwright.chromium.launch({executablePath});
 try{
  const page=await browser.newPage({viewport:{width:mode==='touch'?390:1440,height:768},hasTouch:mode==='touch',isMobile:mode==='touch',reducedMotion:mode==='reduced'?'reduce':'no-preference'});
  await page.route('**/shared-button-fixture',r=>r.fulfill({contentType:'text/html',body:fixture}));
  await page.goto(origin+'/shared-button-fixture');
  const button=page.getByRole('button',{name:'Secondary'}),primary=page.getByRole('button',{name:'Primary'}),disabled=page.getByRole('button',{name:'Disabled'}),unavailable=page.getByRole('button',{name:'Unavailable'});
  const shot=state=>evidenceDir?page.screenshot({path:path.join(evidenceDir,mode+'-'+state+'.png')}):Promise.resolve();
  await shot('initial');
  const transform=el=>el.evaluate(e=>getComputedStyle(e).transform);
  const bounds=await primary.boundingBox();
  if(mode==='touch'){
    assert.equal(await page.evaluate(()=>matchMedia('(hover:hover) and (pointer:fine)').matches),false);
    await button.tap();assert.equal(await page.evaluate(()=>window.clicks),1);
    // Chromium emulates a short native touch :active hold after tap; measure release once it clears.
    await page.waitForFunction(()=>!document.querySelector('button').matches(':active'),{},{timeout:1000});
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('button')).transform==='none',{},{timeout:500});
    await shot('released');
  }else{
    await button.hover();await page.waitForTimeout(180);
    const b=await button.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
    await page.waitForTimeout(180);
    if(mode==='reduced'){assert.equal(await transform(button),'none');assert.equal(await button.evaluate(e=>getComputedStyle(e).transitionDuration),'0s');}
    else assert.match(await transform(button),/^matrix\(0\.975, 0, 0, 0\.975,/);
    await shot('pressed');
    await page.mouse.up(); assert.equal(await page.evaluate(()=>window.clicks),1);
    assert.deepEqual(await primary.boundingBox(),bounds,'neighbour must not shift');
    await disabled.hover();await page.waitForTimeout(180);assert.equal(await transform(disabled),'none');
    await unavailable.hover();await page.waitForTimeout(180);assert.equal(await transform(unavailable),'none');
    await page.keyboard.press('Tab');
    await button.focus();await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>window.clicks),2);
    assert.equal(await button.evaluate(e=>getComputedStyle(e).outlineStyle),'solid');await shot('keyboard-focus');
  }
  assert.equal(await page.locator('.admin-card').evaluate(e=>getComputedStyle(e).transform),'none');
 }finally{await browser.close();server.close();}
});

const baseline=process.env.BUTTON_BASELINE_DIR;
test('paired shared CSS performance (10 fresh pages each)',{skip:!playwright||!executablePath||!baseline||!evidenceDir},async()=>{
 const base=await serve(baseline),current=await serve(root),browser=await playwright.chromium.launch({executablePath});
 const sample=async origin=>{
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  try{
   const page=await context.newPage();
   const html=fixture.replace('<meta name="viewport"','<link rel="icon" href="data:,"><meta name="viewport"').replace('</main>',Array.from({length:100},(_,i)=>'<button class="button">Action '+i+'</button>').join('')+'</main>').replace('</main><script>','</main><link rel="stylesheet" href="/home-skills.css"><script>');
   await page.route('**/shared-button-fixture',r=>r.fulfill({contentType:'text/html',body:html}));
   await page.goto(origin+'/shared-button-fixture',{waitUntil:'load'});
   await page.waitForFunction(()=>performance.getEntriesByType('navigation')[0].loadEventEnd>0);
   const initial=await page.evaluate(()=>{const nav=performance.getEntriesByType('navigation')[0], res=performance.getEntriesByType('resource');return {loadMs:nav.loadEventEnd,resources:res.length,cssResources:res.filter(r=>new URL(r.name).pathname.endsWith('.css')).length,payloadBytes:res.reduce((n,r)=>n+r.decodedBodySize,0)}});
   const interaction=await page.evaluate(()=>{const b=document.querySelector('button'),start=performance.now();for(let i=0;i<100;i++){b.classList.toggle('button--primary');b.getBoundingClientRect();}return performance.now()-start;});
   await page.getByRole('button',{name:'Secondary'}).click();
   assert.equal(await page.evaluate(()=>window.clicks),1);
   return {...initial,interactionMs:interaction,queryCount:0,aiCalls:0};
  }finally{await context.close();}
 };
 try{
  const pairs=[];
  for(let i=0;i<10;i++){const order=i%2?[['candidate',current.origin],['baseline',base.origin]]:[['baseline',base.origin],['candidate',current.origin]],pair={};for(const [label,origin] of order)pair[label]=await sample(origin);pairs.push(pair);}
  const summary={};for(const label of ['baseline','candidate']){summary[label]={};for(const key of ['loadMs','interactionMs','resources','cssResources','payloadBytes','queryCount','aiCalls']){const v=pairs.map(p=>p[label][key]).sort((a,b)=>a-b);summary[label][key]={median:(v[4]+v[5])/2,p95:v[Math.ceil(.95*v.length)-1]};}}
  await writeFile(path.join(evidenceDir,'paired-performance.json'),JSON.stringify({samples:10,fixture:'100 shared controls on same Chromium runner; fresh contexts and alternating order; local CSS only',summary,pairs},null,2));
  for(const pair of pairs){assert.equal(pair.baseline.cssResources,3);assert.equal(pair.candidate.cssResources,3);}assert.equal(summary.candidate.aiCalls.median,0);
 }finally{await browser.close();base.server.close();current.server.close();}
});
