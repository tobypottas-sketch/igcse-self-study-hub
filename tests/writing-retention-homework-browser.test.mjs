import test from 'node:test';import assert from 'node:assert/strict';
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
 case 'homework_mastered_students':return {data:[]};
 case 'homework_publish_writing':assignment={id,module:'writing',title:p.p_title,instructions:p.p_instructions,writing_app:p.p_app,writing_task:p.p_task,writing_task_id:p.p_task_id,writing_task_version:p.p_task_version,class_id:'c1',class_name:cls.name,due_at:p.p_due,students:[{student_id:'s1',display_name:learner.name,current_eligible:true,active:true,mission_count:0,status:'not_started'}],summary:{assigned:1,not_started:1}};return {data:id};
 case 'writing_submit_version':if(p.p_assignment!==id||p.p_task!==assignment.writing_task||p.p_task_id!==assignment.writing_task_id||p.p_task_version!==1||p.p_app!==assignment.writing_app)throw Error('mismatched assignment');assignment.students[0]={...assignment.students[0],status:'completed',completed_at:new Date().toISOString(),mission_count:1};assignment.summary={assigned:1,completed:1};return {data:'version1'};
 default:throw Error('Unexpected RPC '+name);
}}};
window.openStudent=async()=>{staff=false;await open();};window.openTeacher=async()=>{staff=true;await open();};
const mount=document.querySelector('#app');const open=()=>openHomework({mount,client,staff,onBack:()=>{},writingPolicy:{enabled:!location.search.includes('disabled')}});
await open();
</script>`;
for(const app of ['email_writing','review_writing','essay_writing'])test('homework composer and exact submission '+app,{skip:!pw||!executablePath},async()=>{
 const {server,origin}=await serve(root),browser=await pw.chromium.launch({executablePath});
 try{const page=await browser.newPage({viewport:{width:app==='essay_writing'?390:1280,height:900}});await page.route('**/writing-homework-fixture*',r=>r.fulfill({contentType:'text/html',body:fixture()}));
 await page.goto(origin+'/writing-homework-fixture');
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
 const call=await page.evaluate(()=>calls.find(c=>c.name==='writing_submit_version').p);
 assert.equal(call.p_assignment,'22222222-2222-4222-8222-222222222222');assert.equal(call.p_app,app);assert.equal(call.p_task,'Write about the fictional museum visit.');assert.equal(call.p_receipt,null);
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
