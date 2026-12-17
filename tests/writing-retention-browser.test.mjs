import test from 'node:test';import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {findChromium,loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),pw=loadPlaywright(),executablePath=await findChromium(),evidence=process.env.WRITING_EVIDENCE_DIR;
if(evidence)await mkdir(evidence,{recursive:true});
const data={submission_id:'v1',student_id:'s1',display_name:'Synthetic learner',class_id:'c1',class_name:'Synthetic class',app_key:'review_writing',task_id:'task1',task_version:1,submitted_at:'2026-12-16T03:00:00Z',assessment_status:'assessed',ai_content:4,ai_language:7,ai_total:11,review_status:'unreviewed',has_returned_feedback:true};
const detail={submission:{id:'v1',app_key:'review_writing',task:'Write a review of a library.',response:'The library was quiet.\n\nI would recommend it.',submitted_at:data.submitted_at},assessment:{status:'assessed',content:4,language:7,total:11,condition:'assisted',feedback:{strengths:[{quote:'quiet',advice:'Specific description.'}],improvements:[],nextStep:'Give a reason.'}},reviews:[]};
const fixture=width=>`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/admin.css"><link rel="stylesheet" href="/student-feedback.css"><link rel="stylesheet" href="/writing-activity.css"><div id="app"></div><script type="module">
import {openRetainedWriting} from '/src/writing/retained-review.js';
import {mountWritingHistory} from '/src/writing/student-history.js';
const version=${JSON.stringify(data)}, detail=${JSON.stringify(detail)};window.calls=[];
const client={rpc:async(name,p)=>{calls.push({name,p});if(name==='writing_staff_versions'||name==='writing_student_versions')return {data:[version]};if(name==='writing_version_detail')return {data:detail};if(name==='writing_staff_criterion_history'){if(window.delayHistory)await new Promise(r=>window.releaseHistory=r);return {data:{truncated:false,rows:[{app_key:'review_writing',submitted_at:'2026-12-16T03:00:00Z',condition:'pre_feedback_capture',content:0,language:4},{app_key:'essay_writing',submitted_at:'2026-12-16T04:00:00Z',condition:'revision',content:null,language:null}]}};}if(name==='writing_save_review'){detail.reviews.unshift({id:'r',content:p.p_content,language:p.p_language,total:p.p_content+p.p_language,feedback:p.p_feedback,returned:p.p_return,createdAt:'2026-12-16T04:00:00Z'});return {data:'r'};}throw Error('Unexpected RPC '+name);}};
const root=document.getElementById('app');
if(location.search.includes('student')){detail.reviews=[{returned:true,feedback:'Returned feedback only',content:4,language:7}];mountWritingHistory(root,{client,appKey:'review_writing',onSelectRevision:v=>{window.linked=v.id;return true;}});}else await openRetainedWriting(root,client,{classes:[{id:'c1',class_name:'Synthetic class'}],roster:[{studentId:'s1',classId:'c1',displayName:'Synthetic learner'}],criterionHistoryEnabled:location.search.includes('criterion')});
</script>`;
for(const width of [390,768,1440])test('retained writing teacher and student at '+width,{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage({viewport:{width,height:900}});await page.route('**/retained-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture(width)}));
 const shot=async name=>{if(evidence)await page.screenshot({path:path.join(evidence,width+'-'+name+'.png'),fullPage:true});};
 await page.goto(origin+'/retained-fixture');await page.getByText('Synthetic learner',{exact:true}).last().waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);await shot('queue');
 assert.equal(await page.getByText('The library was quiet.').count(),0);
 await page.getByRole('button',{name:'View',exact:true}).click();await page.getByText('Original task').waitFor();await shot('detail');
 await page.getByLabel('Content /6').fill('5');await page.getByLabel('Language /9').fill('7');await page.getByLabel('Feedback',{exact:true}).fill('Develop the recommendation.');
 await page.getByRole('button',{name:'Save review'}).click();await page.getByText('Review saved privately.').waitFor();
 await page.getByRole('button',{name:'Return feedback'}).click();await page.getByText('Feedback returned.').waitFor();await page.getByText('Review history (2)').waitFor();await shot('returned');
 const saves=await page.evaluate(()=>calls.filter(c=>c.name==='writing_save_review'));assert.equal(saves.length,2);assert.equal(saves[0].p.p_return,false);assert.equal(saves[1].p.p_return,true);
 await page.goto(origin+'/retained-fixture?student');await page.getByRole('button',{name:'My submitted writing'}).click();await page.getByRole('button',{name:'View this version'}).click();await page.getByText(/Returned feedback only/).waitFor();await page.getByRole('button',{name:'Link next draft as revision'}).click();assert.equal(await page.evaluate(()=>window.linked),'v1');await shot('student-history');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
 assert.deepEqual(await page.evaluate(()=>[...new Set(calls.map(c=>c.name))]),['writing_student_versions','writing_version_detail']);
 }finally{await browser.close();server.close();}
});

test('criterion history is disabled by default and preserves zero, missing and practice conditions when explicitly synthetic-enabled',{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage({viewport:{width:390,height:900}});await page.route('**/retained-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture(390)}));
  await page.goto(origin+'/retained-fixture');await page.getByRole('heading',{name:'Writing Activity'}).waitFor();assert.equal(await page.getByRole('button',{name:'Criterion history'}).count(),0);
  assert.equal(await page.evaluate(()=>calls.some(x=>x.name==='writing_staff_criterion_history')),false);
  await page.goto(origin+'/retained-fixture?criterion');const button=page.getByRole('button',{name:'Criterion history'});await button.waitFor();assert.equal(await button.isDisabled(),true);
  await page.locator('[data-class]').selectOption('c1');await page.locator('[data-student]').selectOption('s1');assert.equal(await button.isEnabled(),true);
  await button.click();await page.getByRole('heading',{name:'Teacher-confirmed criterion history'}).waitFor();
  assert.equal(await page.getByText('0/6',{exact:true}).count(),1);assert.equal(await page.getByText('4/9',{exact:true}).count(),1);assert.equal(await page.getByText('Not assessed',{exact:true}).count(),3);
  assert.equal(await page.getByText(/not verified independent attainment or growth/).count(),1);assert.equal(await page.getByText('Captured before Hub feedback',{exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.name==='writing_staff_criterion_history')[0].p.p_student),'s1');
  await page.evaluate(()=>window.delayHistory=true);await button.click();await page.waitForFunction(()=>typeof window.releaseHistory==='function');
  await page.locator('[data-class]').selectOption('');await page.evaluate(()=>window.releaseHistory());await page.waitForTimeout(100);assert.equal(await page.getByRole('heading',{name:'Teacher-confirmed criterion history'}).count(),0);assert.equal(await button.isDisabled(),true);
 }finally{await browser.close();server.close();}
});
