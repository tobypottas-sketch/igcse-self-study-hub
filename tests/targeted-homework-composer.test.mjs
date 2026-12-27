import test from 'node:test';
import {mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {findChromium,loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
const executablePath=await findChromium(), playwright=loadPlaywright();
const browserTest=executablePath&&playwright?test:test.skip;
browserTest('targeted composer: recipient chips, evidence, responsive layout and publication gate',async()=>{
 const {server,origin}=await serve(process.cwd());
 const out=process.env.ADMIN_EVIDENCE_DIR??process.cwd();await mkdir(out,{recursive:true});
 let browser;
 try{
 browser=await playwright.chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.route(origin+'/targeted-composer-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/homework.css"><div id="mount"></div></html>'}));
 await page.goto(origin+'/targeted-composer-test');
 const start=Date.now();
 const openFixture=large=>page.evaluate(async(large)=>{
 const {openHomework}=await import('/src/homework/centre.js');
 const students=Array.from({length:12},(_,i)=>({id:'s'+i,name:large?'Synthetic Alexandra-Charlotte Learner '+(i+1):'Synthetic Learner '+(i+1)}));
 const terms=['combine','applicant','candidate','voluntary','demonstrate','overview','qualifications','summary','interviewer','frequent'];
 if(large)terms.push(...Array.from({length:24},(_,i)=>'extended vocabulary '+(i+1)));
 const targets=terms.map((term,i)=>({term,occurrenceId:'o'+i,vocabularyId:'v'+i}));
 const interventionDraft={classId:'c1',studentIds:students.map(x=>x.id),unitNumber:7,pathwayId:'paraphrasing',source:'class',scope:'mine',recommendationGroup:'foundation',evidence:{start:'2026-11-26T00:00:00Z',end:'2026-12-26T00:00:00Z',asOf:'2026-12-26T00:00:00Z'},targets,targetEvidence:Object.fromEntries(targets.map((t,i)=>[t.occurrenceId,i===0?['s0']:students.map(x=>x.id)])),title:'Unit 7 · Paraphrasing follow-up',instructions:'Practise teacher-selected vocabulary.',missionTarget:3};
 window.calls=[];
 await openHomework({mount:document.querySelector('#mount'),staff:true,onBack:()=>{},interventionDraft,client:{async rpc(name,args){window.calls.push({name,args});switch(name){
 case 'homework_catalogue':return {data:[{unit_number:7,title:'Interviews',pathways:['paraphrasing']}]};
 case 'homework_classes':return {data:args.p_class?[{students}]:[{id:'c1',name:'Synthetic Class'}]};
 case 'homework_mastered_students':return {data:[{student_id:'s0',mastered_at:'2026-12-01T00:00:00Z'},{student_id:'s1',mastered_at:'2026-12-02T00:00:00Z'}]};
 case 'homework_read':return {data:[]};
 default:throw Error('Unexpected RPC '+name);
 }}}});
 },large);
 if(process.env.TARGETED_BASELINE_CSS){
   const baseline=await readFile(process.env.TARGETED_BASELINE_CSS,'utf8');
   const cssUrl=origin+'/homework.css';
   await page.route(cssUrl,r=>r.fulfill({contentType:'text/css',body:baseline}));
   await page.reload();await openFixture(false);
   await page.waitForFunction(()=>document.querySelectorAll('[data-hw-remove-recipient]').length===12&&document.querySelector('.hw-tmetric-green strong')?.textContent==='2');
   await page.screenshot({path:path.join(out,'targeted-composer-before-desktop.png')});
   await page.setViewportSize({width:390,height:844});
   await page.screenshot({path:path.join(out,'targeted-composer-before-mobile.png')});
   await page.unroute(cssUrl);await page.setViewportSize({width:1440,height:900});await page.reload();
 }
 await openFixture(false);
 const chips=page.locator('[data-hw-remove-recipient]'), preview=page.getByRole('button',{name:'Preview',exact:true});
 await page.waitForFunction(()=>document.querySelectorAll('[data-hw-remove-recipient]').length===12&&document.querySelector('.hw-tmetric-green strong')?.textContent==='2');
 assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),10);
 assert.equal(await page.locator('.hw-chip-mastered').count(),2);
 const desktop=await preview.boundingBox();assert.ok(desktop&&desktop.y+desktop.height<=900,'desktop Preview visible');
 await page.screenshot({path:path.join(out,'targeted-composer-desktop.png')});
 await page.locator('[name=vocabularyTarget]').first().focus();
 await page.keyboard.press('Space');
 assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),9);
 await page.keyboard.press('Space');
 assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),10);
 await chips.first().click();assert.equal(await chips.count(),11);assert.equal(await page.locator('[name=vocabularyTarget][value=o0]').isDisabled(),true);assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),9);
 await page.getByRole('button',{name:'Clear selection',exact:true}).last().click();assert.equal(await preview.isDisabled(),true);
 await page.getByRole('button',{name:'Select all',exact:true}).last().click();assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),9);
 await page.getByRole('button',{name:'Edit selection'}).click();await page.getByText('Synthetic Learner 1',{exact:true}).last().click();await page.getByRole('button',{name:'Done'}).click();assert.equal(await chips.count(),12);
 await page.getByRole('button',{name:'Select all',exact:true}).last().click();
 assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),10);
 await page.locator('[name=title]').fill('Synthetic revision follow-up');
 await page.getByText('Instructions (optional)',{exact:true}).click();
 await page.locator('[name=instructions]').fill('Review selected words.');
 await page.getByText('Instructions (optional)',{exact:true}).click();
 await page.locator('[name=target]').fill('4');
 await page.locator('[name=due]').fill('2099-12-30T12:00');await preview.click();await page.getByRole('region',{name:'Homework preview'}).waitFor();
 assert.equal(await page.getByRole('heading',{name:'Synthetic revision follow-up'}).count(),1);
 assert.equal(await page.getByText('Review selected words.',{exact:true}).count(),1);
 assert.equal(await page.getByRole('button',{name:'Publish targeted homework'}).count(),1);
 console.log('Synthetic prepare and preview elapsed ms:',Date.now()-start);
 assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.name==='homework_publish_intervention').length),0);
 await page.getByRole('button',{name:'Edit',exact:true}).click();
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const mobile=await preview.boundingBox();assert.ok(mobile&&mobile.y+mobile.height<=844,'mobile Preview visible');
 await page.screenshot({path:path.join(out,'targeted-composer-mobile.png')});
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('button',{name:'Discard homework'}).click();
 assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.name==='homework_publish_intervention').length),0);
 await page.setViewportSize({width:1440,height:900});
 await openFixture(true);
 await page.waitForFunction(()=>document.querySelectorAll('[data-hw-remove-recipient]').length===12&&document.querySelector('.hw-tmetric-green strong')?.textContent==='2');
 assert.equal(await page.locator('[name=vocabularyTarget]:checked').count(),34);
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
   await page.setViewportSize(viewport);await page.evaluate(()=>window.scrollTo(0,0));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.equal(await page.locator('.hw-target-grid').evaluate(el=>el.scrollHeight>el.clientHeight),true);
   const box=await preview.boundingBox();assert.ok(box&&box.y+box.height<=viewport.height);
   await page.screenshot({path:path.join(out,'targeted-composer-large-'+viewport.width+'.png')});
 }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
