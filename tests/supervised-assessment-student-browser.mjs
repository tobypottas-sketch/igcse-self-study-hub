import {chromium,webkit} from 'playwright';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const engine=process.env.BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch({headless:true,...(engine===chromium?{executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']}:{} )});
await mkdir('test-results/assessment',{recursive:true});
try{
 for(const width of [1280,390]){
  const page=await browser.newPage({viewport:{width,height:800}});
  await page.goto('http://127.0.0.1:4173/tests/fixtures/supervised-assessment-student.html');
  await page.getByRole('button',{name:'Start assessment'}).click();
  const field=page.getByLabel('Word 1');
  await field.fill('sample');
  await page.screenshot({path:'test-results/assessment/'+engine.name()+'-'+width+'.png',fullPage:true});
  assert.equal(await field.getAttribute('spellcheck'),'false');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'Submit assessment'}).click();
  await page.getByRole('button',{name:'Confirm submission'}).click();
  await page.getByRole('heading',{name:'Responses received'}).waitFor();
  await page.close();
 }
}finally{await browser.close();}
