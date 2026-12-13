import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync} from 'node:fs';
import {join, resolve, extname, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {chromium, webkit} from 'playwright';
import {buildRelease} from '../scripts/build-immutable-release.mjs';

const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const awareness = readFileSync(new URL('../scripts/release-awareness.js',import.meta.url),'utf8');
const prefix = '/igcse-self-study-hub/';
for (const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]) {
 test(name+' five release transitions, stale entry repair, active work and offline safety',async t=>{
  const temp=mkdtempSync(join(tmpdir(),'hub-recovery-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const root=join(temp,'source');mkdirSync(join(root,'src'),{recursive:true});
  // Real watchdog, monitor and immutable builder with a synthetic work/session fixture.
  writeFileSync(join(root,'index.html'),html);
  mkdirSync(join(root,'scripts'));
  writeFileSync(join(root,'scripts/release-awareness.js'),awareness);
  const builds=[];
  for(let n=0;n<6;n++){
   writeFileSync(join(root,'src/app.js'),`document.querySelector('#app').innerHTML='<input id="answer"><span id="ready">${n}</span>'; window.dispatchEvent(new Event('hub:startup-complete'));`);
   const dir=join(temp,'release'+n);
   const result=buildRelease({root,output:dir,retain:n?[builds[n-1].dir]:[]});
   builds.push({...result,dir});
  }
  let current=0,stale=false,manifestFails=false,documents=0,manifestRequests=0;
  const server=createServer((req,res)=>{
   const url=new URL(req.url,'http://localhost');res.setHeader('Cache-Control','no-store');
   if(!url.pathname.startsWith(prefix)){res.statusCode=404;return res.end();}
   const path=url.pathname.slice(prefix.length)||'index.html';
   if(path==='index.html')documents++;
   if(path==='release.json'){manifestRequests++;if(manifestFails){res.statusCode=503;return res.end();}}
   const dir=path==='index.html'&&stale&&!url.searchParams.has('hub_retry')?builds[0].dir:builds[current].dir;
   const file=resolve(dir,path);
   if(!file.startsWith(dir+sep)||!existsSync(file)||!statSync(file).isFile()){
    if(path.startsWith('releases/')){res.statusCode=404;return res.end();}
    res.setHeader('Content-Type',path.endsWith('.css')?'text/css':'text/javascript');return res.end('');
   }
   res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.json':'application/json'})[extname(file)]||'text/plain');res.end(readFileSync(file));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  t.after(async()=>{await browser?.close();await new Promise(r=>server.close(r));});
  browser=await engine.launch();
  const origin='http://127.0.0.1:'+server.address().port+prefix;
  const context=await browser.newContext();
  const active=await context.newPage();await active.goto(origin);
  await active.locator('#answer').fill('unsaved answer');
  await active.evaluate(()=>{sessionStorage.setItem('mission','active');localStorage.setItem('xp','100');localStorage.setItem('homework','pending');localStorage.setItem('sso','session');});
  for(let n=1;n<=5;n++){
   current=n;
   await active.evaluate(async()=>{await window.HubReleaseAwareness.check(true);window.dispatchEvent(new Event('pageshow'));});
   await active.locator('#hub-release-notice').waitFor();
   assert.equal(await active.locator('#answer').inputValue(),'unsaved answer');
   assert.equal(await active.locator('#ready').textContent(),'0');
   assert.equal(documents,1);
  }
  assert.match(await active.locator('#hub-release-notice').textContent(),/older release/);
  assert.deepEqual(await active.evaluate(()=>[sessionStorage.getItem('mission'),localStorage.getItem('xp'),localStorage.getItem('homework'),localStorage.getItem('sso')]),['active','100','pending','session']);
  stale=true;manifestFails=true;
  const recovered=await context.newPage();
  await recovered.goto(origin+'?keep=1').catch(()=>{});
  await recovered.locator('#ready').waitFor();
  assert.equal(await recovered.locator('#ready').textContent(),'5');
  assert.equal(new URL(recovered.url()).searchParams.get('keep'),'1');
  assert.equal(new URL(recovered.url()).searchParams.has('hub_retry'),false);
  manifestFails=false;
  const latest=await context.newPage();
  await latest.goto(origin+'?keep=2').catch(()=>{});
  await latest.locator('#ready').waitFor();
  assert.equal(await latest.locator('#ready').textContent(),'5');
  assert.equal(new URL(latest.url()).searchParams.has('hub_release'),false);
  assert.ok(manifestRequests>=5);
  const callback=await context.newPage();
  await callback.goto(origin+'?code=synthetic#type=recovery').catch(()=>{});
  await callback.locator('#hub-startup-error').waitFor({state:'visible'});
  assert.equal(new URL(callback.url()).searchParams.get('code'),'synthetic');
  const before=documents;
  await context.setOffline(true);
  await active.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal(await active.locator('#answer').inputValue(),'unsaved answer');
  await context.setOffline(false);
  assert.equal(documents,before);
 });
}
