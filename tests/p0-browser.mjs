import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';

import {resolve,extname} from 'node:path';
const dir=resolve(process.cwd());
const server=createServer(async(req,res)=>{try{const path=resolve(dir,'.'+new URL(req.url,'http://localhost').pathname);if(!path.startsWith(dir+'/'))throw Error('path');const data=await readFile(path);res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'})[extname(path)]??'application/octet-stream');res.end(data);}catch{res.statusCode=404;res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;let browser;
try{
 browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});page.setDefaultTimeout(5000);
 page.on('pageerror',e=>console.error('pageerror:',e.message));
 const shot=async name=>{
   await page.screenshot({path:'writing-preview-p0-'+name+'.png'});
   // Synthetic browser evidence only; JPEG preview allows inspection even when ZIP transfer is unavailable.
   const preview=(await page.screenshot({type:'jpeg',quality:55})).toString('base64');
   for(let i=0;i<preview.length;i+=8000)console.log('P0_VISUAL '+name+' '+i+' '+preview.slice(i,i+8000));
 };
 await page.goto(base+'/tests/fixtures/writing-p0-preview.html?mode=before');
 await page.locator('[data-w-class]').selectOption('synthetic-class-2');await page.locator('[data-w-app]').selectOption('email_writing');
 await page.locator('[data-w-from]').fill(await page.evaluate(()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()-7*86400000))));await page.getByText('Refresh',{exact:false}).click();await page.getByText('View writing 1',{exact:true}).click();await shot('before-list');await page.getByText('View writing 1',{exact:true}).evaluate(el=>el.scrollIntoView({block:'start'}));await shot('before-inline');
 await page.goto(base+'/tests/fixtures/writing-p0-preview.html');await page.getByText('Teacher writing review').click();await page.locator('[data-submission-id]').first().waitFor();
 assert.equal(await page.locator('[data-w-class]').inputValue(),'synthetic-class-2');assert.equal(await page.locator('[data-w-app]').inputValue(),'email_writing');await shot('after-submissions');
 assert.equal(await page.locator('[data-submission-id]').count(),2);
 await page.getByRole('button',{name:'Review Writing',exact:true}).click();await page.locator('[data-submission-id]').first().waitFor();assert.equal(await page.locator('[data-submission-id]').count(),1);await shot('after-review-category');
 await page.getByRole('button',{name:'Essay Writing',exact:true}).click();await page.locator('[data-submission-id]').first().waitFor();assert.equal(await page.locator('[data-submission-id]').count(),1);
 await page.locator('[data-w-class]').selectOption('synthetic-class-1');await page.getByText('No recorded submissions for this selection.').waitFor();
 await page.locator('[data-w-class]').selectOption('synthetic-class-2');await page.getByRole('button',{name:'Informal Email',exact:true}).click();await page.locator('[data-submission-id]').first().waitFor();await page.locator('[data-submission-id]').first().click();
 assert.match(await page.locator('.wa-original-response').innerText(),/Hi Jamie,\n\nHow are you/);await shot('after-workspace');
 await page.getByRole('button',{name:'Save draft'}).click();assert.match(await page.locator('[data-save-status]').innerText(),/Select both marks/);
 await page.locator('input[name=content][value="5"]').check();await page.locator('input[name=language][value="7"]').check();assert.equal(await page.locator('[data-total]').innerText(),'12 / 15');
 await page.locator('textarea[name=strengths]').fill('Friendly tone and clear invitation.');await page.locator('textarea[name=priorities]').fill('Develop the explanation of why the club matters.');await page.locator('textarea[name=nextSteps]').fill('Add one more specific example.');await page.getByRole('button',{name:'Save draft'}).click();await page.getByText('Draft saved. Not yet visible to the student.').waitFor();await page.getByRole('button',{name:'Return marked work'}).click();await page.getByText('Marked work returned successfully.').waitFor();await shot('after-assessment');
 await page.getByRole('button',{name:'Submissions'}).click();await page.locator('[data-writing-back]').click();await page.getByRole('button',{name:'Student feedback'}).click();await page.getByText('Content 5/6 · Language 7/9 · Total 12/15').waitFor();await shot('synthetic-student-feedback');
 await page.getByRole('button',{name:'AI cooldown'}).click();await page.locator('.sf-consent input').check();await page.getByRole('button',{name:'Get My Feedback'}).click();await page.getByText(/Try again in \d+s/).waitFor();await shot('after-ai-cooldown');
 await page.getByRole('button',{name:'AI unavailable'}).click();await page.locator('.sf-consent input').check();await page.getByRole('button',{name:'Get My Feedback'}).click();await page.locator('.sf-progress').getByText('AI service unavailable. Your writing is still here.',{exact:true}).waitFor();await shot('after-ai-unavailable');
 await page.goto(base+'/tests/fixtures/writing-p0-preview.html?mode=ai-test');await page.locator('.sf-consent input').check();await page.getByRole('button',{name:'Get My Feedback'}).click();assert.equal(await page.locator('.sf-button').isDisabled(),true);await page.evaluate(()=>{document.querySelector('.sf-button').dispatchEvent(new Event('click'));window.clearFeedback();});assert.equal(await page.locator('body').getAttribute('data-calls'),'1');await page.waitForFunction(()=>!document.querySelector('.sf-button').disabled);await page.getByRole('button',{name:'Get My Feedback'}).click();await page.waitForFunction(()=>document.body.dataset.calls==='2');
 await page.goto(base+'/tests/fixtures/writing-p0-preview.html?mode=formative');
 await page.getByRole('button',{name:'Reset synthetic feedback'}).click();
 await page.getByRole('button',{name:'Teacher',exact:true}).click();
 await page.locator('[data-submission-id]').first().click();
 await page.locator('input[name=content][value="5"]').check();await page.locator('input[name=language][value="7"]').check();
 await page.locator('textarea[name=strengths]').fill('Clear purpose.');await page.locator('textarea[name=priorities]').fill('Add detail.');await page.locator('textarea[name=nextSteps]').fill('Give an example.');
 await page.getByRole('button',{name:'Save draft'}).click();await page.getByText('Draft saved. Not yet visible to the student.').waitFor();
 await page.getByRole('button',{name:'Submissions'}).click();await page.locator('[data-writing-back]').click();
 await page.getByRole('button',{name:'Student',exact:true}).click();await page.getByRole('button',{name:'My teacher feedback'}).click();await page.getByText('No returned teacher feedback for this writing category.').waitFor();
 await page.getByRole('button',{name:'Teacher',exact:true}).click();await page.locator('[data-submission-id]').first().click();
 await page.getByText('Draft',{exact:true}).waitFor();assert.equal(await page.locator('[data-total]').innerText(),'12 / 15');
 assert.equal(await page.locator('textarea[name=strengths]').inputValue(),'Clear purpose.');
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Return marked work'}).click();await page.getByText('Marked work returned successfully.').waitFor();await shot('formative-released');
 assert.equal(await page.getByRole('button',{name:'Save draft'}).isDisabled(),true);
 await page.getByRole('button',{name:'Submissions'}).click();await page.locator('[data-writing-back]').click();
 await page.getByRole('button',{name:'Student',exact:true}).click();await page.getByRole('button',{name:'My teacher feedback'}).click();await page.getByText('Content 5/6 · Language 7/9 · Total 12/15').waitFor();await shot('formative-student');
 await page.getByRole('button',{name:'Other student'}).click();await page.getByRole('button',{name:'My teacher feedback'}).click();await page.getByText('No returned teacher feedback for this writing category.').waitFor();
 console.log('PASS: actual formative persistence adapter in Chrome with synthetic transport, draft reload, release, immutability, learner feedback and isolation.');
 console.log('PASS: Chrome synthetic actual-module navigation, category/class switching, zero data, multiple submissions, preserved paragraphs, mark validation, draft/release, student feedback, cooldown clear/click/expiry/retry, AI unavailable.');
}finally{await browser?.close();server.close();}
