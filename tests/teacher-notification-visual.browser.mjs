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
     res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+styles+'</head><body><main id="app"></main><script type="module">import {renderHome,updateHomeMerits} from "/src/views/home.js";import {setPendingWriting} from "/src/views/pending-writing.js?v=adaptive-v3-2c-v1";window.fixture={renderHome,updateHomeMerits,setPendingWriting};</script></body></html>');
     return;
    }
    const file=resolve(root,'.'+decodeURIComponent(path));
    if(!file.startsWith(root+'/'))throw new Error('invalid path');
    const data=await readFile(file);
    const type=mime[extname(file)]||'application/octet-stream';
    res.setHeader('Content-Type',type.startsWith('text/')?type+'; charset=utf-8':type);
    res.end(data);
   } catch {res.statusCode=404;res.end('Not found');}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const baseURL='http://127.0.0.1:'+server.address().port;
  try {
   await page.goto(baseURL+'/fixture');
   await page.waitForFunction(()=>window.fixture);
   const render=async (merits,selected,status='ready',expanded=false,loaded=true)=>{
    await page.evaluate(({profile,apps,dashboard,selected,status,expanded,loaded})=>{
      document.querySelector('[data-merit-dialog]')?.close();
      const root=document.querySelector('#app');
      window.fixture.renderHome(root,profile,apps,loaded?dashboard:null,{autoOpenMerits:false});
      window.fixture.setPendingWriting(root,{rows:selected,status,expanded});
    },{profile,apps,dashboard:dashboard(merits),selected,status,expanded,loaded});
    await page.evaluate(()=>document.fonts.ready);
   };
   const bell=page.locator('[data-merit-bell]'),dialog=page.locator('[data-merit-dialog]'),queue=page.locator('[data-pending-writing]');
   const screenshot=async name=>{
    await page.screenshot({path:join(evidence,version+'-'+name+'.png'),animations:'disabled'});
    // Review thumbnails are the same real 1440 × 900 browser capture; PNGs remain in the artifact.
    if(name==='04-home-multiple'||name==='00-home-merits'){
      const jpeg=(await page.screenshot({type:'jpeg',quality:65,animations:'disabled'})).toString('base64');
      for(let i=0;i<jpeg.length;i+=8000)console.log('WELCOME_VISUAL '+version+'-'+name+' '+i+' '+jpeg.slice(i,i+8000));
    }
   };
   const visible=async locator=>assert.equal(await locator.isVisible(),true);
   const noOverflow=async locator=>assert.equal(await locator.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
   await render(false,rows.slice(0,1));
   await visible(queue);
   assert.equal(await queue.locator('[data-action="mark-writing"]').getAttribute('data-submission-id'),'synthetic-writing-1');
   await noOverflow(queue);
   if(version==='after')assert.match(await queue.textContent(),/1 writing submission requires your attention/);
   await screenshot('01-home-single');
   await bell.click();await visible(dialog);await noOverflow(dialog);
   if(version==='after'){
    assert.equal(await dialog.locator('h2').innerText(),'Notifications');
    assert.match(await dialog.locator('[data-pending-writing-notifications]').innerText(),/Writing awaiting marking/);
    assert.match(await dialog.locator('[data-merit-notification-section]').innerText(),/No outstanding merits/);
    assert.ok(await dialog.locator('[data-pending-writing-notifications]').evaluate(el=>el.nextElementSibling.matches('[data-merit-notification-section]')));
   }
   await screenshot('02-popup-writing-only');
   await page.keyboard.press('Escape');assert.equal(await dialog.isVisible(),false);
   await bell.click();await dialog.locator('[data-merit-dismiss]').click();assert.equal(await dialog.isVisible(),false);
   await render(true,rows.slice(0,1));
   await screenshot('00-home-merits');
   if(version==='after'){
    const metric=page.locator('[data-merit-state="pending"]');
    assert.equal(await metric.locator('strong').innerText(),'2');
    assert.equal(await page.locator('.home-classroom-summary__action').getAttribute('data-review-mode'),'merits');
   }
   await bell.click();await visible(dialog);await noOverflow(dialog);
   assert.equal(await bell.locator('.home-merit-bell__count').innerText(),'3');
   const clear=dialog.locator('[data-action="merit-popup-clear"]');
   assert.equal(await clear.getAttribute('data-student-id'),'synthetic-merit-1');
   assert.equal(await clear.getAttribute('data-merit-numbers'),'[2,4]');
   assert.equal(await dialog.locator('[data-action="merit-popup-clear-all"]').innerText(),'Clear all (2)');
   if(version==='after')assert.ok(await dialog.locator('[data-pending-writing-notifications]').evaluate(el=>el.nextElementSibling.matches('[data-merit-notification-section]')));
   await screenshot('03-popup-writing-and-merits');
   await page.keyboard.press('Tab');
   assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
   await page.keyboard.press('Escape');
   await render(false,rows.slice(0,3));
   assert.equal(await queue.locator('.hw-pending-row').count(),3);
   assert.match(await queue.innerText(),/Draft saved/);
   if(version==='after'){
    assert.match(await queue.innerText(),/3 writing submissions require your attention/);
    for(const selector of ['.hw-pending-meta','.hw-mark-action']){
      const xs=await queue.locator(selector).evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().x));
      assert.ok(Math.max(...xs)-Math.min(...xs)<1,selector+' columns must align');
    }
   }
   await noOverflow(queue);await screenshot('04-home-multiple');
   const header=await page.locator('.home-hero').evaluate(el=>({
    height:el.getBoundingClientRect().height,
    font:parseFloat(getComputedStyle(el.querySelector('h1')).fontSize),
    cardWidth:el.querySelector('.home-classroom-summary').getBoundingClientRect().width,
    cardHeight:el.querySelector('.home-classroom-summary').getBoundingClientRect().height,
    queueHeight:document.querySelector('[data-pending-writing]').getBoundingClientRect().height,
    queueMarkup:document.querySelector('[data-pending-writing]').innerHTML
   }));
   if(version==='before')baselineHeader=header;
   else {
    const heightReduction=1-header.height/baselineHeader.height, fontReduction=1-header.font/baselineHeader.font;
    console.log('WELCOME_METRICS '+JSON.stringify({before:baselineHeader.height,after:header.height,heightReduction,fontBefore:baselineHeader.font,fontAfter:header.font,fontReduction,cardBefore:baselineHeader.cardHeight,cardAfter:header.cardHeight,cardWidthBefore:baselineHeader.cardWidth,cardWidthAfter:header.cardWidth,queueBefore:baselineHeader.queueHeight,queueAfter:header.queueHeight}));
    // The compact banner is already live: its geometry must remain unchanged by the marking preview.
    for(const key of ['height','font','cardHeight','cardWidth'])assert.equal(header[key],baselineHeader[key],'Approved banner '+key+' unchanged');
    assert.ok(header.queueHeight<=baselineHeader.queueHeight,'Compact marking preview must not grow');
    assert.equal(await queue.locator('.hw-mark-status').count(),0,'No repeated status badges');
    assert.equal(await page.locator('[data-merit-state="clear"] strong').innerText(),'0');
    assert.equal(await page.locator('.home-classroom-summary__action').getAttribute('data-review-mode'),'classes');
    assert.match(await page.locator('.home-classroom-summary__action').innerText(),/View my classes/);
    const action=page.locator('.home-classroom-summary__action');
    await action.focus();assert.equal(await action.evaluate(e=>document.activeElement===e),true);
    await page.locator('.home-account-menu summary').click();assert.ok(await page.locator('.home-account-menu [data-action="logout"]').isVisible());
    await page.locator('.home-account-menu summary').click();
    // Long names and real credential labels must wrap, never be cut off, at intermediate and narrow widths.
    for(const width of [1024,820,390,320]){
      await page.setViewportSize({width,height:900});
      await render(false,rows.slice(0,3));
      const title=page.locator('.home-hero h1');
      await title.evaluate(el=>el.textContent='Welcome, Professor Alexandra Montgomery-Wellington');
      const result=await page.locator('.home-hero').evaluate(el=>{
        const r=el.getBoundingClientRect();
        return [...el.querySelectorAll('h1,.course-identity,.course-identity > *, .home-classroom-summary,.home-classroom-summary__metric,.home-classroom-summary__action,.home-brand__logo,.home-merit-bell,.home-account-menu summary')].map(n=>{
          const b=n.getBoundingClientRect();return {name:n.className||n.tagName,ok:b.left>=r.left-1&&b.right<=r.right+1&&b.bottom<=r.bottom+1&&n.scrollWidth<=n.clientWidth+1};
        });
      });
      assert.deepEqual(result.filter(x=>!x.ok),[], 'Header clipping at '+width+'px');
      assert.equal(await page.locator('.course-identity').innerText().then(t=>t.includes('0511')),true);
      await screenshot('responsive-'+width);
    }
    await page.setViewportSize({width:1440,height:900});
   }
   await render(false,rows);
   if(version==='after'){
    assert.equal(await queue.locator('.hw-pending-row').count(),3);
    assert.equal(await queue.locator('[data-writing-filter="awaiting-marking"]').innerText(),'View all 7 submissions →');
    assert.match(await queue.innerText(),/Showing 3 of 7 submissions/);
    await render(false,rows,'ready',true);
    assert.equal(await queue.locator('.hw-pending-row').count(),3);
   }else{
    assert.ok(await queue.locator('.hw-pending-row').count()>=3);
   }
   if(version==='after'){
    // A large writing queue is a preview, not an expanded marking dashboard.
    const large=Array.from({length:30},(_,i)=>row(i+1,i===1));
    await render(true,large,'ready',true);
    await bell.click();
    const writing=dialog.locator('[data-pending-writing-notifications]');
    const all=writing.locator('[data-pending-writing-view-all]');
    assert.equal(await writing.locator('.hw-pending-row').count(),3);
    assert.equal(await writing.locator('.hw-mark-status').count(),0);
    assert.match(await writing.innerText(),/Draft saved/);
    assert.equal(await all.innerText(),'View all 30 submissions →');
    assert.equal(await bell.locator('.home-merit-bell__count').innerText(),'32');
    assert.equal(await writing.locator('[data-action="mark-writing"]').first().getAttribute('data-submission-id'),'synthetic-writing-1');
    assert.ok(await dialog.evaluate(el=>el.getBoundingClientRect().height<=innerHeight*.65+1));
    assert.ok(await dialog.evaluate(el=>el.scrollTop<=1));
    assert.ok(await dialog.locator('[data-merit-notification-section] h3').evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('dialog').getBoundingClientRect().bottom));
    await noOverflow(dialog);
    await screenshot('05-popup-large-queue-with-merits');
    assert.equal(await all.getAttribute('data-action'),'writing-activity');
    assert.equal(await all.getAttribute('data-writing-filter'),'awaiting-marking');
    assert.equal(await queue.locator('.hw-pending-row').count(),3);
    assert.equal(await queue.locator('.hw-marking-count').innerText(),'30');
    await page.keyboard.press('Escape');
    await render(false,rows.slice(0,3));
    await bell.click();
    assert.equal(await dialog.locator('[data-pending-writing-view-all]').count(),0);
    assert.equal(await dialog.locator('[data-pending-writing-notifications] .hw-pending-row').count(),3);
   }
   await render(true,[]);
   assert.equal(await queue.isVisible(),false);
   await bell.click();assert.equal(await dialog.locator('[data-pending-writing-notifications]').count(),0);await visible(dialog.locator('[data-action="merit-popup-clear"]'));
   await render(false,[]);
   assert.equal(await queue.isVisible(),false);
   assert.equal(await bell.locator('.home-merit-bell__count').count(),0);
   await bell.click();assert.equal(await dialog.locator('[data-pending-writing-notifications]').count(),0);
   assert.equal(await dialog.locator('[data-action="merit-popup-clear"]').count(),0);
   await render(true,[],'loading');
   assert.match(await queue.innerText(),/Checking pending writing/);
   await bell.click();
   if(version==='after')assert.ok(await dialog.locator('[data-pending-writing-notifications]').evaluate(el=>el.previousElementSibling.matches('[data-merit-notification-section]')));
   await render(false,[],'error',false,false);
   assert.match(await queue.innerText(),/could not be loaded/);
   await visible(queue.locator('[data-action="pending-writing-retry"]'));
   await bell.click();assert.match(await dialog.innerText(),/Writing status unavailable/);
   assert.match(await dialog.innerText(),/Merit information is unavailable/);
   assert.deepEqual(errors,[]);
   console.log(version+': 1440×900 screenshots, queue states, counts, ordering, action identity, keyboard and overflow passed');
  } finally {await page.close();await new Promise(r=>server.close(r));}
 }
} finally {await browser.close();}
