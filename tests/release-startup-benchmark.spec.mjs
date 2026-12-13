import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {chromium,webkit} from 'playwright';
import {mockVocabularyStudent} from './fixtures-vocabulary-student.mjs';
const baseline=resolve(process.env.HUB_RELEASE_BASELINE),candidate=resolve(process.env.HUB_RELEASE_TEST_DIR);
const manifest=JSON.parse(readFileSync(resolve(candidate,'release.json'),'utf8'));
const prefix='/igcse-self-study-hub/';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.jpg':'image/jpeg'};
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test(name+' before/after student startup and legacy transition',async t=>{
 let root=baseline,oldHtml=false,bytes=0,requests=0;
 const missing=[];let requestedPaths=[];
 const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');if(!url.pathname.startsWith(prefix)){res.statusCode=404;return res.end();}
  const path=url.pathname.slice(prefix.length)||'index.html';
  let file=resolve(oldHtml&&path==='index.html'?baseline:root,path);
  // Only test fixture validation imports are supplied from the candidate source checkout. No production request is made.
  if(path==='supabase/functions/vocabulary-attempt-action/validation.js')file=resolve('/work',path);
  if(!existsSync(file)||!statSync(file).isFile()){missing.push(path);res.statusCode=404;return res.end();}
  const data=readFileSync(file);bytes+=data.length;requests++;requestedPaths.push(path.replace(/^releases\/[a-f0-9]{24}\//,''));res.setHeader('Content-Type',mime[extname(file)]??'application/octet-stream');res.setHeader('Content-Length',data.length);res.end(data);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const browser=await engine.launch();t.after(()=>browser.close());
 const origin='http://127.0.0.1:'+server.address().port,baseUrl=origin+prefix;
 const samples={};
 for(const [label,dir] of [['before',baseline],['after',candidate]]){
  root=dir;const values=[];
  for(let i=0;i<3;i++){
   const page=await browser.newPage();await page.route(url=>url.origin!==origin,route=>route.abort());
   bytes=0;requests=0;missing.length=0;requestedPaths=[];
   const start=performance.now();await mockVocabularyStudent(page,'success',{baseUrl,startActivity:false});
   await page.locator('[data-action="open-unit"][data-unit="1"]').waitFor({state:'visible',timeout:30000});
   const elapsedMs=Math.round(performance.now()-start);
   // Measure the complete startup network load, not an arbitrary snapshot while cover images are still streaming.
   await page.waitForLoadState('networkidle',{timeout:15000});
   const transfer=await page.evaluate(()=>{const all=performance.getEntriesByType('resource');return {resourceCount:all.length,transferBytes:all.reduce((sum,r)=>sum+(r.transferSize||0),0)};});
   values.push({elapsedMs,bodyBytes:bytes,requests,...transfer,paths:[...new Set(requestedPaths)].sort()});assert.deepEqual(missing,[]);await page.close();
  }
  samples[label]=values;
 }
 const median=(rows,key)=>rows.map(x=>x[key]).sort((a,b)=>a-b)[1];
 const beforePaths=new Set(samples.before.flatMap(x=>x.paths)),afterPaths=new Set(samples.after.flatMap(x=>x.paths));
 console.log(JSON.stringify({engine:name,additionalPaths:[...afterPaths].filter(path=>!beforePaths.has(path)),removedPaths:[...beforePaths].filter(path=>!afterPaths.has(path))}));
 console.log(JSON.stringify({engine:name,scenario:'synthetic authenticated student unit-list startup; uncompressed local HTTP; external requests blocked',samples:Object.fromEntries(Object.entries(samples).map(([label,rows])=>[label,rows.map(({paths,...metrics})=>metrics)])),median:Object.fromEntries(['before','after'].map(label=>[label,Object.fromEntries(['elapsedMs','bodyBytes','requests','resourceCount','transferBytes'].map(key=>[key,median(samples[label],key)]))]))}));
 assert.ok(median(samples.after,'bodyBytes')<=median(samples.before,'bodyBytes')*1.10+10000,'startup body bytes regression');
 assert.ok(median(samples.after,'requests')<=median(samples.before,'requests')+5,'startup request regression');
 assert.ok(median(samples.after,'elapsedMs')<=median(samples.before,'elapsedMs')*2+500,'startup elapsed-time regression');
 // Cached pre-release HTML must still find the matching legacy files after the candidate replaces the server.
 root=candidate;oldHtml=true;const page=await browser.newPage();await page.route(url=>url.origin!==origin,route=>route.abort());missing.length=0;
 await page.goto(baseUrl);await page.getByRole('link',{name:'Sign in with Microsoft'}).waitFor({state:'visible'});
 oldHtml=false;await page.reload();await page.getByRole('link',{name:'Sign in with Microsoft'}).waitFor({state:'visible'});
 const moduleURL=baseUrl+'releases/'+manifest.version+'/src/vocabulary/attempt-persistence.js';
 const id='release-transition-synthetic';
 await page.evaluate(async({moduleURL,id})=>{const {createAttemptJournal}=await import(moduleURL);createAttemptJournal('synthetic-transition',()=>localStorage).write({attemptId:id,payload:{rawAnswer:'launch',attemptId:id},createdAt:Date.now()});},{moduleURL,id});
 await page.reload();await page.getByRole('link',{name:'Sign in with Microsoft'}).waitFor({state:'visible'});
 const restored=await page.evaluate(async moduleURL=>{const {createAttemptJournal}=await import(moduleURL);return createAttemptJournal('synthetic-transition',()=>localStorage).read().map(x=>x.attemptId);},moduleURL);
 assert.deepEqual(restored,[id]);assert.deepEqual(missing,[]);await page.close();
});
