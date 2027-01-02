import {chromium} from 'playwright';import assert from 'node:assert/strict';import {mkdir} from 'node:fs/promises';
const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});await mkdir('pending-writing-evidence',{recursive:true});
const url='http://127.0.0.1:8765/tests/fixtures/pending-writing-home.html?mode=';
const shot=async name=>{await page.screenshot({path:'pending-writing-evidence/'+name+'.png'});const b=(await page.screenshot({type:'jpeg',quality:50})).toString('base64');for(let i=0;i<b.length;i+=8000)console.log('PENDING_VISUAL '+name+' '+i+' '+b.slice(i,i+8000));};
const load=async mode=>{await page.goto(url+mode);await page.waitForFunction(()=>window.fixture);await page.getByRole('heading',{name:'Welcome, Ms Taylor'}).waitFor();if(mode!=='before')await page.waitForFunction(()=>!document.querySelector('[data-pending-writing]').textContent.includes('Checking'));};
const panel=page.locator('[data-pending-writing]');
try{
 await load('before');const base=await page.evaluate(()=>window.renderMs);await shot('01-before');
 await load('one');await panel.getByRole('button',{name:'Mark writing'}).waitFor();assert.equal(await panel.locator('.hw-pending-row').count(),1);await shot('02-one');
 await load('multiple');assert.equal(await panel.locator('.hw-pending-row').count(),5);assert.equal(await page.locator('[data-pending-writing-tile]').innerText(),'6 awaiting marking');await shot('03-multiple');
 await panel.getByRole('button',{name:'View all pending writing'}).click();assert.equal(await panel.locator('.hw-pending-row').count(),6);await panel.getByRole('button',{name:'Show fewer'}).click();
 await load('mixed');assert.ok(await panel.getByText('Draft saved').count()>0);await shot('04-mixed');const after=await page.evaluate(()=>window.renderMs);
 await page.locator('[data-merit-bell]').click();await page.locator('[data-pending-writing-notifications]').waitFor();await shot('06-notification');assert.equal(await page.evaluate(()=>fixture.requests),1);await page.locator('[data-merit-dialog]').getByRole('button',{name:'Close',exact:true}).click();
 await page.evaluate(()=>fixture.rerenderMerits());assert.equal(await page.locator('[data-merit-bell] .home-merit-bell__count').innerText(),'6');
 await panel.locator('[data-submission-id="sample-1"]').click();await page.getByRole('heading',{name:'Bea Park'}).waitFor();await page.waitForFunction(()=>document.querySelector('[data-total]')?.textContent==='12 / 15');await shot('07-direct');
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Return marked work'}).click();await page.getByRole('button',{name:'Submissions'}).click();await panel.locator('.hw-marking-count').waitFor();assert.equal(await panel.locator('.hw-marking-count').innerText(),'5');assert.equal(await panel.locator('[data-submission-id="sample-1"]').count(),0);
 await load('zero');assert.equal(await panel.isVisible(),false);await shot('05-zero');await page.evaluate(()=>{fixture.newSubmission();return fixture.refresh();});assert.equal(await panel.locator('.hw-marking-count').innerText(),'6');
 await load('error');await panel.getByRole('button',{name:'Try again'}).click();await panel.locator('.hw-marking-count').waitFor();assert.equal(await panel.locator('.hw-marking-count').innerText(),'6');
 console.log('Synthetic synchronous homepage render baseline='+base.toFixed(2)+'ms after='+after.toFixed(2)+'ms. PASS pending writing queue, direct workspace, draft/release/return, same source bell, error recovery.');
}finally{await browser.close();}
