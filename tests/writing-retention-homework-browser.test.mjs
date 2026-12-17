import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';import {findChromium,loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),pw=loadPlaywright(),executablePath=await findChromium();
const fixture=()=>`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/homework.css"><div id="app"></div><script type="module">
import {openHomework} from '/src/homework/centre.js';
const id='22222222-2222-4222-8222-222222222222', cls={id:'c1',name:'G9 Synthetic'}, learner={id:'s1',name:'Synthetic learner'};
const vocab={id:'vocab1',module:'vocabulary',title:'Vocabulary homework',class_id:'c1',class_name:cls.name,unit_number:1,pathway_id:'meaning',mission_target:3,due_at:'2099-01-01T00:00:00Z',students:[{student_id:'s1',display_name:learner.name,current_eligible:true,mission_count:0,status:'not_started'}],summary:{assigned:1,not_started:1}};
let assignment=null,staff=true;window.calls=[];
const client={rpc:async(name,p)=>{calls.push({name,p});switch(name){
 case 'homework_catalogue':return {data:[{unit_number:1,title:'Synthetic vocabulary',pathways:['meaning']}]};
 case 'homework_classes':return {data:p?.p_class?[{...cls,students:[learner]}]:[cls]};
 case 'homework_read':return {data:p?.p_assignment?(assignment&&p.p_assignment===id?[assignment]:[]):[vocab,...(assignment?[assignment]:[])]};
 case 'homework_writing_status':return {data:true};
 case 'writing_retention_status':return {data:true};
 case 'writing_first_draft_status':return {data:true};
 case 'writing_first_draft_begin':if(p.p_assignment!==id)throw Error('invalid assignment');return {data:'33333333-3333-4333-8333-333333333333'};
 case 'writing_first_draft_capture':if(p.p_session!=='33333333-3333-4333-8333-333333333333'||p.p_sections!==null||p.p_response!=='An independently written fictional response.')throw Error('invalid capture');assignment.students[0]={...assignment.students[0],status:'completed',completed_at:new Date().toISOString(),mission_count:1};assignment.summary={assigned:1,completed:1};return {data:{submissionId:'44444444-4444-4444-8444-444444444444',captureId:'55555555-5555-4555-8555-555555555555',requestId:p.p_request,sessionId:p.p_session,assignmentId:id,capturedAt:new Date().toISOString(),condition:'pre_feedback_capture'}};
 case 'homework_mastered_students':return {data:[]};
 case 'homework_publish_writing':assignment={id,module:'writing',title:p.p_title,instructions:p.p_instructions,writing_app:p.p_app,writing_task:p.p_task,writing_task_id:p.p_task_id,writing_task_version:p.p_task_version,class_id:'c1',class_name:cls.name,due_at:p.p_due,students:[{student_id:'s1',display_name:learner.name,current_eligible:true,active:true,mission_count:0,status:'not_started'}],summary:{assigned:1,not_started:1}};return {data:id};
 case 'writing_submit_version':if(p.p_assignment!==id||p.p_task!==assignment.writing_task||p.p_task_id!==assignment.writing_task_id||p.p_task_version!==1||p.p_app!==assignment.writing_app)throw Error('mismatched assignment');assignment.students[0]={...assignment.students[0],status:'completed',completed_at:new Date().toISOString(),mission_count:1};assignment.summary={assigned:1,completed:1};return {data:'version1'};
 default:throw Error('Unexpected RPC '+name);
}}};
window.openStudent=async()=>{staff=false;await open();};window.openTeacher=async()=>{staff=true;await open();};
const mount=document.querySelector('#app');const open=()=>openHomework({mount,client,staff,onBack:()=>{},writingPolicy:{inline:true,enabled:!location.search.includes('disabled'),firstDraftEnabled:location.search.includes('capture')}});
await open();
</script>`;
for(const capture of [false,true])for(const app of ['email_writing','review_writing','essay_writing'])test('homework composer and exact submission '+app+(capture?' first draft':''),{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage({viewport:{width:app==='essay_writing'?390:1280,height:900}});await page.route('**/writing-homework-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture()}));
 await page.goto(origin+'/writing-homework-fixture'+(capture?'?capture':''));
 await page.getByRole('button',{name:'Create homework'}).click();
 await page.locator('[name=title]').fill('Synthetic writing assignment');
 await page.locator('[name=module]').selectOption(app);
 await page.locator('[name=writingTask]').fill('Write about the fictional museum visit.');
 await page.locator('[name=due]').fill('2099-01-01T12:00');
 await page.locator('[name=class]').check();
 await page.waitForFunction(()=>calls.some(c=>c.name==='homework_classes'&&c.p?.p_class));
 await page.locator('[data-hw-student-dialog] [name=student]').waitFor({state:'attached'});
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 await page.getByText('Write about the fictional museum visit.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Publish homework'}).click();
 await page.getByRole('heading',{name:'Synthetic writing assignment'}).waitFor();
 await page.evaluate(()=>openStudent());
 assert.equal(await page.locator('a[href*="vocabulary.html"]').count(),1);
 await page.getByRole('button',{name:'Start writing'}).click();
 await page.getByLabel('Your response').fill('An independently written fictional response.');
 assert.equal(await page.getByRole('button',{name:'Submit writing'}).count(),1);
 await page.locator('[name=consent]').check();
 await page.getByRole('button',{name:'Submit writing'}).click();
 await page.getByText('Writing submitted. Your homework is complete.').waitFor();
 if(capture){const calls=await page.evaluate(()=>window.calls);assert.equal(calls.filter(c=>c.name==='writing_first_draft_capture').length,1);assert.equal(calls.some(c=>c.name==='writing_submit_version'),false);assert.equal(calls.find(c=>c.name==='writing_first_draft_begin').p.p_assignment,'22222222-2222-4222-8222-222222222222');assert.equal(calls.some(c=>c.name.includes('feedback')),false);}
 else {const call=await page.evaluate(()=>calls.find(c=>c.name==='writing_submit_version').p);assert.equal(call.p_assignment,'22222222-2222-4222-8222-222222222222');assert.equal(call.p_app,app);assert.equal(call.p_task,'Write about the fictional museum visit.');assert.equal(call.p_receipt,null);}
 await page.getByRole('button',{name:'My Homework'}).click();
 await page.getByText('Writing submitted',{exact:true}).waitFor({state:'attached'});
 await page.evaluate(()=>openTeacher());
 await page.getByRole('button',{name:'View details for Synthetic writing assignment'}).click();
 await page.getByText('Submitted',{exact:true}).waitFor();
 }finally{await browser.close();server.close();}
});
test('disabled frontend retains vocabulary-only composer and makes no writing calls',{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage();await page.route('**/writing-homework-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture()}));await page.goto(origin+'/writing-homework-fixture?disabled');await page.getByRole('button',{name:'Create homework'}).click();assert.equal(await page.locator('[name=module]').count(),0);assert.equal(await page.locator('[name=unit]').count(),1);assert.equal(await page.evaluate(()=>calls.some(c=>c.name.includes('writing'))),false);}finally{await browser.close();server.close();}
});

const studioRoutes={email_writing:'email-writing.html',review_writing:'review-writing.html',essay_writing:'essay-writing.html'};
const studioId='22222222-2222-4222-8222-222222222222';
async function studioFixture(page,origin,app,{enabled=true,returnedApp=app,role='student',firstDraft=true}={}){
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 if(enabled){
  for(const [file,flag] of [['retention.js','WRITING_RETENTION_UI_ENABLED'],['first-draft-evidence.js','WRITING_FIRST_DRAFT_UI_ENABLED']]){
   if(file==='first-draft-evidence.js'&&!firstDraft)continue;
   const body=(await readFile(new URL('../src/writing/'+file,import.meta.url),'utf8')).replace(flag+'=false',flag+'=true');
   await page.route('**/src/writing/'+file,r=>r.fulfill({contentType:'text/javascript',body}));
  }
 }
 const mock=`window.studioCalls=[];let complete=false;const id=${JSON.stringify(studioId)},app=${JSON.stringify(returnedApp)};
 export async function getSupabaseClient(){studioCalls.push({name:'auth'});return {auth:{onAuthStateChange:()=>{},getUser:async()=>({data:{user:{id:'student'}}})},rpc:async(name,p)=>{studioCalls.push({name,p});switch(name){
 case 'homework_writing_status':case 'writing_first_draft_status':case 'writing_retention_status':return {data:true};
 case 'homework_read':return {data:[{id,module:'writing',title:'Synthetic studio assignment',writing_app:app,writing_task:'Write about the fictional museum visit.',writing_task_id:'hw_22222222-2222-4222-8222-222222222222',writing_task_version:1,students:[{current_eligible:true,active:true,completed_at:complete?'2026-12-17':null}]}]};
 case 'writing_first_draft_begin':return {data:'33333333-3333-4333-8333-333333333333'};
 case 'writing_first_draft_capture':complete=true;return {data:{submissionId:'44444444-4444-4444-8444-444444444444',captureId:'55555555-5555-4555-8555-555555555555',requestId:p.p_request,sessionId:p.p_session,assignmentId:id,capturedAt:new Date().toISOString(),condition:'pre_feedback_capture'}};
 case 'writing_submit_version':complete=true;return {data:'version'};
 default:throw Error('Unexpected RPC '+name);
 }}};}`;
 await page.route('**/src/supabase.js',r=>r.fulfill({contentType:'text/javascript',body:mock}));
 await page.route('**/src/auth.js',r=>r.fulfill({contentType:'text/javascript',body:'export async function getCurrentProfile(){return '+JSON.stringify({id:'synthetic-browser-profile',role,active:true,must_change_password:false})+'}'}));
 await page.route(origin+'/?view=homework',r=>r.fulfill({contentType:'text/html',body:'<h1>My Homework return</h1>'}));
}
for(const app of Object.keys(studioRoutes))test('actual studio assignment route '+app,{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{
  const page=await browser.newPage({viewport:{width:app==='essay_writing'?390:1100,height:900}});await studioFixture(page,origin,app);
  await page.goto(origin+'/'+studioRoutes[app]+'?homework='+studioId);
  await page.getByRole('heading',{name:'Synthetic studio assignment'}).waitFor();
  assert.equal(await page.locator('iframe,#studentFeedbackHost').count(),0);
  await page.getByLabel('Your response').fill('A fictional first response.');
  await page.locator('[name=consent]').check();
  await page.getByRole('button',{name:'Submit writing'}).click();
  await page.getByText('Writing submitted. Your homework is complete.').waitFor();
  const calls=await page.evaluate(()=>window.studioCalls);
  assert.equal(calls.filter(c=>c.name==='writing_first_draft_capture').length,1);
  assert.equal(calls.find(c=>c.name==='writing_first_draft_capture').p.p_response,'A fictional first response.');
  assert.equal(calls.find(c=>c.name==='writing_first_draft_begin').p.p_assignment,studioId);
  assert.equal(calls.some(c=>c.name==='writing_submit_version'||c.name.includes('feedback')),false);
  await page.getByRole('button',{name:'My Homework'}).click();
  await page.getByRole('heading',{name:'My Homework return'}).waitFor();
  const disabled=await browser.newPage();await studioFixture(disabled,origin,app,{enabled:false});await disabled.goto(origin+'/'+studioRoutes[app]+'?homework='+studioId);
  await disabled.getByRole('heading',{name:'Writing homework unavailable'}).waitFor();
  assert.equal(await disabled.evaluate(()=>window.studioCalls.length),0);
  const wrong=await browser.newPage();await studioFixture(wrong,origin,app,{returnedApp:Object.keys(studioRoutes).find(a=>a!==app)});await wrong.goto(origin+'/'+studioRoutes[app]+'?homework='+studioId);
  await wrong.getByRole('heading',{name:'Writing homework unavailable'}).waitFor();
  assert.equal(await wrong.evaluate(()=>window.studioCalls.some(c=>c.name==='writing_first_draft_begin')),false);
 }finally{await browser.close();server.close();}
});

test('Informal Email task picker has tactile feedback and reduced-motion protection',{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{
  const page=await browser.newPage({viewport:{width:1100,height:900}});
  await studioFixture(page,origin,'email_writing',{enabled:false});
  await page.goto(origin+'/email-writing-app.html');
  await page.locator('html.email-auth-ready').waitFor({state:'attached'});
  await page.evaluate(()=>switchTab('task'));
  const trigger=page.locator('#examTaskCombo');await trigger.waitFor();await trigger.click();
  const option=page.locator('#examTaskList [role=option]').first();await option.waitFor();
  const value=await option.getAttribute('data-value');const bounds=await option.boundingBox();await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);await page.mouse.down();
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#examTaskList [role=option]')).transform!=='none');
  await page.mouse.up();assert.equal(await page.locator('#examTaskSelect').inputValue(),value);
  await page.emulateMedia({reducedMotion:'reduce'});await trigger.click();await option.waitFor();const b=await option.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();
  await page.waitForFunction(()=>{const el=document.querySelector('#examTaskList [role=option]');return el.matches(':active')&&getComputedStyle(el).transform==='none'&&getComputedStyle(el).filter==='brightness(0.9)';});await page.mouse.up();
 }finally{await browser.close();server.close();}
});
