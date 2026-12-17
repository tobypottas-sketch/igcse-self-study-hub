import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {findChromium,loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const playwright=loadPlaywright(), executablePath=await findChromium();
if(process.env.REQUIRE_WRITING_TACTILE_BROWSER==='1'&&!playwright)throw Error('Writing tactile browser suite requires Playwright');
const fixture=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/writing-academy.css"><link rel="stylesheet" href="/student-feedback.css"><main id="writingAcademy" style="padding:20px;min-height:0"><button class="wa-action" id="active">Action</button> <button class="wa-action" disabled>Disabled</button> <button class="wa-action" aria-disabled="true">Unavailable</button> <a class="wa-tool-link" href="#target">Next</a><details><summary>Reference</summary><p>Reference text</p></details><div class="wa-path" id="passive">Passive card</div></main><section class="student-feedback"><button class="sf-button">Feedback</button></section><script>window.clicks=0;document.getElementById("active").addEventListener("click",()=>window.clicks++)</script>`;
for(const mode of ['mouse','touch','reduced'])test('writing controls: '+mode,{skip:!playwright},async()=>{
 const {server,origin}=await serve(root);
 const browser=await playwright.chromium.launch(executablePath?{executablePath}:{});
 try{
  const page=await browser.newPage({viewport:{width:mode==='touch'?390:1100,height:850},hasTouch:mode==='touch',isMobile:mode==='touch',reducedMotion:mode==='reduced'?'reduce':'no-preference'});
  await page.route('**/writing-tactile-fixture',r=>r.fulfill({contentType:'text/html',body:fixture}));
  await page.goto(origin+'/writing-tactile-fixture');
  const style=(el,property)=>el.evaluate((e,p)=>getComputedStyle(e)[p],property);
  const action=page.getByRole('button',{name:'Action',exact:true});
  const unavailable=page.getByRole('button',{name:'Unavailable'});
  const disabled=page.getByRole('button',{name:'Disabled',exact:true});
  const clickCount=()=>page.evaluate(()=>window.clicks);
  if(mode==='touch'){
   await action.tap(); assert.equal(await clickCount(),1);
   await page.waitForFunction(()=>!document.querySelector('#active').matches(':active')&&getComputedStyle(document.querySelector('#active')).scale==='none');
  } else {
   const adjacent=await unavailable.boundingBox();
   for(const el of [action,page.getByRole('link',{name:'Next'}),page.getByText('Reference',{exact:true}),page.getByRole('button',{name:'Feedback'})]){
    const b=await el.boundingBox();
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2); await page.mouse.down();
    await page.waitForTimeout(160);
    assert.equal(await style(el,'scale'),mode==='reduced'?'none':'0.975');
    assert.equal(await style(el,'filter'),'brightness(0.9)');
    await page.mouse.up();
   }
   assert.equal(await clickCount(),1);
   assert.deepEqual(await unavailable.boundingBox(),adjacent);
   for(const el of [disabled,unavailable]){
    const b=await el.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
    await page.waitForTimeout(160); assert.equal(await style(el,'scale'),'none');await page.mouse.up();
   }
   await page.keyboard.press('Tab');await action.focus();await page.keyboard.press('Enter');
   assert.equal(await clickCount(),2);assert.equal(await style(action,'outlineStyle'),'solid');
  }
  assert.equal(await style(page.locator('#passive'),'scale'),'none');
 }finally{await browser.close();server.close();}
});

test('shared Hub fallback covers semantic native and custom controls without scaling disabled or passive elements',{skip:!playwright},async()=>{
 const {server,origin}=await serve(root),browser=await playwright.chromium.launch(executablePath?{executablePath}:{});
 try{for(const reducedMotion of ['reduce','no-preference']){
  const page=await browser.newPage({reducedMotion});
  await page.route('**/shared-tactile-fixture',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/theme.css"><div style="display:grid;gap:14px;width:250px;padding:30px"><button id="b">Action</button><a href="#target">Link</a><div role="tab">Tab</div><div role="option">Option</div><div role="switch">Switch</div><details><summary>Details</summary></details><input type="checkbox"><button disabled>Disabled</button><div role="option" aria-disabled="true">Unavailable</div><div id="passive">Passive</div></div>'}));
  await page.goto(origin+'/shared-tactile-fixture');
  for(const selector of ['#b','a','[role=tab]','[role=option]:not([aria-disabled])','[role=switch]','summary','input[type=checkbox]','button:disabled','[aria-disabled=true]','#passive']){
   const el=page.locator(selector),rect=await el.boundingBox();await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await page.mouse.down();
   const active=!['button:disabled','[aria-disabled=true]','#passive'].includes(selector);
   assert.equal(await el.evaluate(e=>getComputedStyle(e).filter),active?'brightness(0.9)':'none',selector);
   assert.equal(await el.evaluate(e=>getComputedStyle(e).transform),'none');await page.mouse.up();
  }await page.close();
 }}finally{await browser.close();server.close();}
});
test('legacy Review custom task options provide pressed response and reduced-motion feedback',{skip:!playwright},async()=>{
 const {server,origin}=await serve(root),browser=await playwright.chromium.launch(executablePath?{executablePath}:{});
 try{for(const reducedMotion of ['reduce','no-preference']){
  const page=await browser.newPage({reducedMotion});
  // Isolate the existing authenticated Review app in this browser fixture; never contact hosted Supabase.
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:'export async function getSupabaseClient(){return {auth:{onAuthStateChange(){}}};}'}));
  await page.route('**/src/auth.js',route=>route.fulfill({contentType:'text/javascript',body:'export async function getCurrentProfile(){return {role:"teacher",active:true,must_change_password:false};}'}));
  await page.goto(origin+'/review-writing.html');await page.locator('html.review-auth-ready').waitFor();await page.locator('#questionCombo').click();
  const option=page.locator('#questionList [role=option]').first();await option.waitFor({state:'visible'});const b=await option.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.waitForTimeout(160);
  assert.equal(await option.evaluate(e=>getComputedStyle(e).filter),'brightness(0.9)');
  assert.equal(await option.evaluate(e=>getComputedStyle(e).transform==='none'),reducedMotion==='reduce');await page.mouse.up();await page.close();
 }}finally{await browser.close();server.close();}
});
