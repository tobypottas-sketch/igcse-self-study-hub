import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const base='http://127.0.0.1:4173/igcse-self-study-hub/';
const out='homework-marks-evidence';await mkdir(out,{recursive:true});
try{
 await page.route(base+'marks-test',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="theme.css"><link rel="stylesheet" href="styles.css"><link rel="stylesheet" href="homework.css"><body><div id="mount"></div></body></html>'}));
 await page.goto(base+'marks-test');
 await page.evaluate(async()=>{
  const {openHomework}=await import(new URL('src/homework/centre.js',location.href).href);
  const row=(id,name,missions,earned,status,evidence_status)=>({student_id:id,student_number:'S'+id,display_name:name,mission_count:missions,selected_count:missions,verified_count:evidence_status==='insufficient'?0:missions,earned,status,evidence_status,active:true,current_eligible:true,completed_at:status==='completed_late'?'2026-12-30T12:00:00Z':status==='completed'?'2026-12-30T08:00:00Z':null,evidence_ids:Array.from({length:missions},(_,i)=>'a:'+id+':'+i)});
  const people=[
   row('1','Synthetic Learner A',3,26,'completed','final'),
   row('2','Synthetic Learner B',3,18,'completed_late','final'),
   row('3','Synthetic Learner C',2,15,'in_progress','provisional'),
   row('4','Synthetic Learner D',3,null,'completed','insufficient'),
   row('5','Synthetic Learner E',3,0,'completed','final'),
   row('6','Synthetic Learner F',0,null,'not_started','not_started'),
  ];
  const A={id:'assignment-a',class_id:'class-1',class_name:'Synthetic ESL Class',module:'vocabulary',title:'Weekend revision — Transport Meaning',unit_number:4,pathway_id:'meaning',mission_target:3,assigned_at:'2026-12-28T00:00:00Z',due_at:'2026-12-30T10:00:00Z',summary:{assigned:6,completed:3,completed_late:1,in_progress:1,not_started:1,overdue:0},students:people};
  const B={...A,id:'assignment-b',title:'Weekend revision — Holidays Context',unit_number:5,pathway_id:'context',mission_target:1,summary:{assigned:6,completed:5,not_started:1},students:people.map((p,i)=>({...p,mission_count:i===5?0:1,selected_count:i===5?0:1,verified_count:i===5?0:1,earned:i===5?null:8,status:i===5?'not_started':'completed',evidence_status:i===5?'not_started':'final',evidence_ids:i===5?[]:['b:'+p.student_id+':0']}))};
  window.calls=[];
  await openHomework({mount:document.querySelector('#mount'),staff:true,focusAssignmentId:A.id,onBack(){},client:{async rpc(name,args={}){
    window.calls.push({name,args});
    if(name==='homework_catalogue')return {data:[{unit_number:4,title:'Transport',pathways:['meaning']},{unit_number:5,title:'Holidays',pathways:['context']}]};
    if(name==='homework_classes')return {data:[{id:A.class_id,name:A.class_name}]};
    if(name==='homework_read')return {data:args.p_assignment?[A,B].filter(a=>a.id===args.p_assignment):[A,B]};
    if(name==='homework_practice_marks')return {data:[A,B].filter(a=>args.p_assignments.includes(a.id))};
    if(name==='homework_intervention_read')return {data:null};
    return {data:false};
  }}});
 });
 await page.locator('[data-hw-export-marks]').waitFor();
 const screenshot=async name=>{await page.screenshot({path:out+'/'+name+'.png',animations:'disabled'});};
 await page.evaluate(()=>document.fonts.ready);
 await screenshot('01-assignment-overview');
 const table=page.locator('.hw-detail-table');
 assert.match(await table.innerText(),/26\/30/);assert.match(await table.innerText(),/87%/);assert.match(await table.innerText(),/0\/30/);
 assert.match(await table.innerText(),/Provisional/);assert.match(await table.innerText(),/75%/);assert.match(await table.innerText(),/Insufficient evidence/);
 await page.locator('[data-hw-mark-sort]').selectOption('mark-desc');
 assert.match(await table.locator('tbody tr').first().innerText(),/Synthetic Learner A/);
 await table.scrollIntoViewIfNeeded();
 await screenshot('02-assignment-student-marks');
 const d1=page.waitForEvent('download');await page.locator('[data-hw-export-marks]').click();const download=await d1;const csv=await readFile(await download.path(),'utf8');
 assert.match(csv,/"3","3","26","30","87"/);assert.match(csv,/"3","3","0","30","0"/);assert.match(csv,/"3","2",,"30","75"/);
 await page.locator('[data-hw-combine-open]').click();
 await page.locator('[data-hw-second]').selectOption('assignment-b');
 await page.locator('[data-hw-combine-run]').click();
 await page.locator('[data-hw-combined-export]').waitFor();
 const combined=page.locator('[data-hw-combined]');
 assert.match(await combined.innerText(),/Combined formative practice marks \/40/);
 assert.match(await combined.innerText(),/34\/40/);
 await combined.scrollIntoViewIfNeeded();
 await screenshot('03-combined-weekend-marks');
 const d2=page.waitForEvent('download');await page.locator('[data-hw-combined-export]').click();const csv2=await readFile(await (await d2).path(),'utf8');assert.match(csv2,/"4","4","34","40","85"/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);
 // Exercise the actual teacher detail + download against the SQL output derived from actual student matching checks.
 const matching=JSON.parse(await readFile(out+'/matching-sql-results.json','utf8'));
 await page.reload();
 await page.evaluate(async A=>{
   const {openHomework}=await import(new URL('src/homework/centre.js',location.href).href);
   await openHomework({mount:document.querySelector('#mount'),staff:true,focusAssignmentId:A.id,onBack(){},client:{async rpc(name,args={}){
     if(name==='homework_catalogue')return {data:[{unit_number:A.unit_number,title:'Synthetic matching',pathways:['meaning']}]};
     if(name==='homework_classes')return {data:[{id:A.class_id,name:'Synthetic Class'}]};
     if(name==='homework_read'||name==='homework_practice_marks')return {data:[A]};
     if(name==='homework_intervention_read')return {data:null};
     return {data:false};
   }}});
 },matching);
 await page.locator('[data-hw-export-marks]').waitFor();
 const matchingTable=page.locator('.hw-detail-table');
 for(const [name,mark] of [['Synthetic Learner 1','10/10'],['Synthetic Learner 2','9/10'],['Synthetic Learner 3','9/10'],['Synthetic Learner 4','9/10'],['Synthetic Learner 5','Insufficient evidence']]){
   assert.match(await matchingTable.locator('tbody tr').filter({hasText:name}).innerText(),new RegExp(mark));
 }
 await matchingTable.scrollIntoViewIfNeeded();await screenshot('04-matching-first-check-marks');
 const d3=page.waitForEvent('download');await page.locator('[data-hw-export-marks]').click();const matchingCSV=await readFile(await (await d3).path(),'utf8');
 for(const [name,mark] of [['Synthetic Learner 1','10'],['Synthetic Learner 2','9'],['Synthetic Learner 3','9'],['Synthetic Learner 4','9'],['Synthetic Learner 5','']]){
   const line=matchingCSV.split('\r\n').find(l=>l.includes(name));assert.ok(line);assert.match(line,new RegExp(',"1","1",'+(mark?'"'+mark+'"':'')+',"10",'));
 }
 console.log('PASS matching browser first-check evidence → PostgreSQL → teacher table and CSV');
 console.log('PASS 1440×900 teacher detail, sort, individual CSV, explicit pair /40, combined CSV, no overflow');
}finally{await browser.close();}
