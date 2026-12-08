import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const base=process.env.MERIT_V3_BROWSER_BASE??'http://127.0.0.1:8765';
const shotDir=process.env.MERIT_V3_SCREENSHOTS??'/tmp/merit-v3-browser';
await mkdir(shotDir,{recursive:true});

test('V3 student component, first-time modal, dismissal and reopening',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  for(const {width,height,name} of [
   {width:1366,height:900,name:'desktop'},
   {width:768,height:1024,name:'tablet'},
   {width:390,height:844,name:'mobile'}
  ]){
   const page=await browser.newPage({viewport:{width,height}});
   await page.goto(base+'/tests/merit-v3-fixture.html');
   await page.waitForFunction(()=>typeof window.v3TestRender==='function');
   const dialog=page.getByRole('dialog',{name:'How to earn school merits'});
   await dialog.waitFor();
   assert.equal(await page.locator('.mv3-rule strong').textContent(),'8');
   assert.match(await page.locator('.mv3-home__top strong').textContent(),/5 \/ 8/);
   assert.equal(await page.getByRole('progressbar',{name:'Progress towards your next school merit'}).getAttribute('aria-valuenow'),'75');
   await page.screenshot({path:`${shotDir}/merits-v3-${name}-intro.png`,fullPage:true});
   await page.getByRole('button',{name:'Got it!'}).click();
   await dialog.waitFor({state:'detached'});
   await page.getByRole('button',{name:'How to Earn Merits'}).click();
   await dialog.waitFor();
   await page.keyboard.press('Escape');
   await dialog.waitFor({state:'detached'});
   await page.evaluate(()=>window.v3TestRender(83,true));
   assert.match(await page.locator('.mv3-home__top strong').textContent(),/69%/);
   assert.equal(await page.locator('[data-mv3-layer]').count(),0);
   await page.screenshot({path:`${shotDir}/merits-v3-${name}-home.png`,fullPage:true});
   const overflowing=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+4);
   assert.equal(overflowing,false,`Horizontal overflow at ${width}px`);
   await page.close();
  }
 }finally{await browser.close()}
});

test('public demo uses simulated merit data and remains offline',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const outgoing=[];
  page.on('request',request=>{if(!request.url().startsWith(base))outgoing.push(request.url())});
  await page.goto(base+'/demo.html#vocabulary');
  await page.getByRole('button',{name:'How to Earn Merits'}).waitFor({timeout:20000});
  assert.match(await page.locator('.mv3-eyebrow').first().textContent(),/SIMULATED/);
  const csp=await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert.match(csp,/connect-src 'none'/);
  assert.deepEqual(outgoing,[]);
  await page.screenshot({path:`${shotDir}/merits-v3-public-demo.png`,fullPage:true});
 }finally{await browser.close()}
});
