import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const browser=await chromium.launch();
await mkdir('test-results/daily-review',{recursive:true});
try {
 for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
  const page=await browser.newPage({viewport});
  const errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   if(!route.request().url().startsWith('http://127.0.0.1:4173/')){
    external.push(route.request().url());return route.abort();
   }
   return route.continue();
  });
  await page.goto('http://127.0.0.1:4173/tests/fixtures/retention-sandbox.html');
  await page.getByRole('button',{name:'Daily Review'}).click();
  await page.getByRole('button',{name:'Start Daily Review'}).click();
  await page.getByLabel('Type the word').fill('Congestion.');
  await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByText('Correct — well recalled.').waitFor();
  await page.screenshot({path:'test-results/daily-review/feedback-'+viewport.width+'.png'});
  await page.getByRole('button',{name:'Continue'}).click();
  for(let i=1;i<10;i++){
   await page.getByLabel('Type the word').fill('wrong');
   await page.getByRole('button',{name:'Check answer'}).click();
   await page.getByText('Not quite.',{exact:false}).waitFor();
   await page.getByRole('button',{name:'Continue'}).click();
  }
  await page.getByRole('heading',{name:'Review complete'}).waitFor();
  assert.match(await page.getByRole('status').textContent(),/1 \/ 10/);
  assert.ok(await page.getByText('commute, efficient',{exact:false}).isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'test-results/daily-review/summary-'+viewport.width+'.png'});
  await page.getByRole('button',{name:'Return to Sandbox'}).click();
  await page.getByRole('button',{name:'Daily Review'}).click();
  await page.getByRole('button',{name:'Start Daily Review'}).click();
  assert.match(await page.locator('.sandbox-review-progress').textContent(),/Question 1 of 10/);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await page.close();
 }
 console.log('Daily Review isolated browser journey: desktop and mobile passed');
}finally{await browser.close();}
