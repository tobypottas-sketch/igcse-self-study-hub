import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { chromium } from 'playwright';

const [before, after, evidence = 'teacher-notifications-evidence'] = process.argv.slice(2);
assert.ok(before && after);
await mkdir(evidence, { recursive: true });
const row = (i, draft=false) => ({
  submission_id: 'synthetic-writing-'+i,
  display_name: 'Synthetic Learner '+i,
  class_name: 'Sandbox ESL '+(i%2+1),
  app_key: ['email_writing','review_writing','essay_writing'][(i-1)%3],
  submitted_at: '2026-12-30T06:25:00Z',
  word_count: 150+i*7,
  draft_saved: draft
});
const rows = Array.from({length:7}, (_,i)=>row(i+1,i===1));
const profile = {id:'synthetic-teacher', display_name:'Synthetic Teacher', role:'teacher', active:true};
const apps = [
  ['vocabulary','Vocabulary Builder'],['email_writing','Informal Email'],
  ['review_writing','Review Writing'],['essay_writing','Essay Writing'],
  ['reading','Reading'],['listening','Listening']
].map(([app_key,display_name])=>({app_key,display_name,launch_url:'https://example.invalid/'+app_key,enabled:true}));
const dashboard = merits => ({assignedClassCount:2, pendingMerits:merits?2:0,students:merits?[{
  studentId:'synthetic-merit-1',displayName:'Synthetic Learner 3',className:'Sandbox ESL 1',
  pendingMerits:2,pendingMeritNumbers:[2,4],
  pendingMeritEarnings:[{number:2,earnedAt:'2026-12-30T06:25:00Z',source:'earned'},{number:4,earnedAt:'2026-12-30T07:25:00Z',source:'earned'}]
}]:[]});
const mime={'.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.json':'application/json'};
const browser=await chromium.launch({headless:true});
let baselineHeader;
try {
 for(const [version,source] of [['before',before],['after',after]]){
  const root=resolve(source);
  const server=createServer(async(req,res)=>{
   try {
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/fixture'){
     const index=await readFile(join(root,'index.html'),'utf8');
     const styles=index.match(/<link rel="stylesheet"[^>]+>/g).join('\n');
     res.setHeader('Content-Type','text/html; charset=utf-8');
     res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+styles+'</head><body><main id="app"></main><script type="module">import {renderHome,updateHomeMerits} from "/src/views/home.js";import {setPendingWriting} from "/src/views/pending-writing.js?v=adaptive-v3-2c-v1";window.fixture={renderHome,updateHomeMerits,setPendingWriting};'+(version==='after'?'Object.assign(window.fixture,await import("/src/views/teacher-notifications.js"));':'')+'</script></body></html>');
     return;
    }
    const file=resolve(root,'.'+decodeURIComponent(path));
    if(!file.startsWith(root+'/'))throw new Error('invalid path');
    res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');
    res.end(await readFile(file));
   }catch{res.statusCode=404;res.end('Not found');}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let requests=0;page.on('request',()=>requests++);
  try{
    await page.goto('http://127.0.0.1:'+server.address().port+'/fixture');
    await page.waitForFunction(after=>window.fixture&&(!after||window.fixture.setHomeworkUpdates),version==='after');
    const render=async (writing,homework,merits)=>{
      return page.evaluate(async ({profile,apps,writing,homework,merits})=>{
        const start=performance.now(),root=document.querySelector('#app');
        root.querySelector('[data-merit-dialog]')?.close();
        fixture.renderHome(root,profile,apps,merits,{autoOpenMerits:false});
        fixture.setPendingWriting(root,{rows:writing,status:'ready'});
        if(fixture.setHomeworkUpdates)fixture.setHomeworkUpdates(root,profile.id,{status:'ready',rows:homework,count:homework.length});
        await document.fonts.ready;
        return performance.now()-start;
      },{profile,apps,writing,homework,merits});
    };
    const hw=(count)=>Array.from({length:count},(_,i)=>({assignment_id:'synthetic-assignment-'+Math.floor(i/5),student_id:'synthetic-student-'+i,title:['Unit 4 Vocabulary Revision','Unit 6 Learning Skills','Unit 11 Paraphrasing'][Math.floor(i/5)%3],class_name:'Sandbox ESL '+(Math.floor(i/5)%4+1),display_name:'Synthetic Learner '+(i+1),completed_at:new Date(Date.UTC(2027,0,2,6,43)-i*60000).toISOString()}));
    const merits=dashboard(true),homework=hw(10);
    const startRequests=requests;
    const cold=await render(rows.slice(0,3),homework,merits);
    const dialog=page.locator('[data-merit-dialog]'),bell=page.locator('[data-merit-bell]'),queue=page.locator('[data-pending-writing]');
    const geom=await page.locator('.home-hero').evaluate(el=>({height:el.getBoundingClientRect().height,font:getComputedStyle(el.querySelector('h1')).fontSize,queue:document.querySelector('[data-pending-writing]').getBoundingClientRect().height}));
    if(version==='before')baselineHeader=geom;else{assert.deepEqual(geom,baselineHeader,'PR 998 homepage geometry unchanged');}
    const start=performance.now();await bell.click();await dialog.waitFor();const warm=performance.now()-start;
    const shot=async name=>{await page.screenshot({path:join(evidence,version+'-'+name+'.png'),animations:'disabled'});if(version==='after'){const jpeg=(await page.screenshot({type:'jpeg',quality:50})).toString('base64');for(let i=0;i<jpeg.length;i+=8000)console.log('CENTRE_VISUAL '+name+' '+i+' '+jpeg.slice(i,i+8000));}};
    await shot('01-all');
    console.log('CENTRE_METRICS '+JSON.stringify({version,coldRenderMs:cold,warmOpenMs:warm,requests:requests-startRequests,fixturePayloadBytes:Buffer.byteLength(JSON.stringify({writing:rows.slice(0,3),homework:version==='after'?homework:[],merits}))}));
    if(version==='after'){
      const category=key=>dialog.locator('[data-tn-category="'+key+'"]').click();
      const badge=bell.locator('.home-merit-bell__count');
      assert.equal(await badge.innerText(),'15');
      assert.equal(await dialog.locator('[data-tn-count="all"]').innerText(),'15');
      const bounds=await dialog.boundingBox();assert.ok(bounds.width>=900&&bounds.width<=1000&&bounds.height<=700);
      await category('writing');assert.equal(await dialog.locator('[data-pending-writing-notifications] .hw-pending-row').count(),3);
      assert.equal(await dialog.locator('[data-tn-homework]').isVisible(),false);await shot('02-writing');
      await category('homework');assert.equal(await dialog.locator('.tn-homework-row').count(),2);await shot('03-homework');
      await dialog.locator('details[data-tn-group] summary').first().click();await shot('04-expanded-homework');
      assert.equal(await dialog.locator('details[open] li').count(),5);
      await category('merits');assert.equal(await dialog.locator('[data-tn-merit-number]').count(),2);
      await dialog.locator('[data-tn-merit-number]').first().uncheck();await shot('05-merits-selection');
      assert.match(await dialog.locator('[data-action="merit-popup-clear"]').innerText(),/Mark awarded/);
      assert.match(await dialog.locator('[data-action="merit-popup-clear-all"]').innerText(),/Mark all awarded/);
      await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false);
      await render([],[],dashboard(false));await bell.click();await shot('06-empty');assert.equal(await dialog.locator('[data-tn-empty]').isVisible(),true);
      const heavyWriting=Array.from({length:100},(_,i)=>row(i+1,i%7===0));
      const heavyHomework=hw(500),heavyMerits={assignedClassCount:4,pendingMerits:100,students:Array.from({length:50},(_,i)=>({studentId:'synthetic-merit-'+i,displayName:'Synthetic Learner '+i,className:'Sandbox ESL '+(i%4+1),pendingMerits:2,pendingMeritNumbers:[1,2],pendingMeritEarnings:[]}))};
      const coldHeavy=await render(heavyWriting,heavyHomework,heavyMerits);const beforeOpen=performance.now();await bell.click();await dialog.waitFor();const warmHeavy=performance.now()-beforeOpen;
      assert.equal(await badge.innerText(),'700');assert.equal(await queue.locator('.hw-pending-row').count(),3);
      assert.equal(await dialog.locator('[data-pending-writing-notifications] .hw-pending-row').count(),100);
      assert.equal(await dialog.locator('.tn-homework-row').count(),100);
      assert.equal(await dialog.locator('[data-tn-merit-number]').count(),100);
      const feed=dialog.locator('[data-tn-feed]'),nav=dialog.locator('.tn-nav');const navBefore=await nav.boundingBox();await feed.evaluate(el=>el.scrollTop=el.scrollHeight);assert.deepEqual(await nav.boundingBox(),navBefore);
      await category('homework');await shot('07-high-volume');
      console.log('CENTRE_HIGH_VOLUME '+JSON.stringify({coldRenderMs:coldHeavy,warmOpenMs:warmHeavy,payloadBytes:Buffer.byteLength(JSON.stringify({heavyWriting,heavyHomework,heavyMerits})),writing:100,homework:500,merits:100}));
      assert.ok(warmHeavy<500);
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(errors,[]);
  }finally{await page.close();await new Promise(r=>server.close(r));}
 }
}finally{await browser.close();}
