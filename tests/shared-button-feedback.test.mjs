import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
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
