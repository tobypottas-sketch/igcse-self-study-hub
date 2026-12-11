import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {chromium,webkit} from 'playwright';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]){
 test(name+' startup recovery: dependency failure, bounded retry, callback preservation',async t=>{
  let mode='once', requests=0, documents=0;
  const server=createServer((req,res)=>{
   const url=new URL(req.url,'http://localhost');
   res.setHeader('Cache-Control','no-store');
   if(url.pathname==='/'||url.pathname==='/index.html'){
    documents++;res.setHeader('Content-Type','text/html');return res.end(html);
   }
   if(url.pathname==='/src/app.js'){
    res.setHeader('Content-Type','text/javascript');
    return res.end("import './startup-fixture-dependency.js'; document.querySelector('#app').textContent='Ready'; window.dispatchEvent(new Event('hub:startup-complete'));");
   }
   if(url.pathname==='/src/startup-fixture-dependency.js'){
    requests++;
    if(mode==='always'||(mode==='once'&&requests===1)){res.statusCode=503;return res.end('Unavailable');}
    res.setHeader('Content-Type','text/javascript');return res.end('export const ready=true;');
   }
   res.setHeader('Content-Type',url.pathname.endsWith('.css')?'text/css':'text/javascript');res.end('');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await engine.launch();
  t.after(async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));});
  const origin='http://127.0.0.1:'+server.address().port;
  const page=await browser.newPage();
  await page.goto(origin+'/?keep=1').catch(()=>{});
  await page.waitForFunction(()=>document.querySelector('#app')?.textContent==='Ready'&&!document.querySelector('#app').hidden);
  assert.equal(documents,2);
  assert.equal(new URL(page.url()).searchParams.get('keep'),'1');
  assert.equal(new URL(page.url()).searchParams.has('hub_retry'),false);
  await page.close();
  mode='always';documents=0;requests=0;
  const failed=await browser.newPage();
  await failed.goto(origin+'/').catch(()=>{});
  await failed.locator('#hub-startup-error').waitFor({state:'visible'});
  assert.equal(documents,2);
  assert.equal(await failed.locator('#hub-startup-code').textContent(),'HUB-START-02');
  assert.match(await failed.locator('#hub-startup-details').textContent(),/Release: 2026\.12\.11-r1/);
  const previous=failed.url();
  mode='success';
  await failed.waitForTimeout(10);
  await failed.locator('#hub-startup-retry').click();
  await failed.waitForFunction(()=>document.querySelector('#app')?.textContent==='Ready'&&!document.querySelector('#app').hidden);
  assert.equal(documents,3);
  assert.notEqual(failed.url(),previous);
  await failed.close();
  mode='always';documents=0;requests=0;
  const callback=await browser.newPage();
  await callback.goto(origin+'/?code=synthetic-test#type=recovery').catch(()=>{});
  await callback.locator('#hub-startup-error').waitFor({state:'visible'});
  assert.equal(documents,1);
  assert.equal(new URL(callback.url()).searchParams.get('code'),'synthetic-test');
  assert.equal(new URL(callback.url()).hash,'#type=recovery');
  assert.doesNotMatch(await callback.locator('#hub-startup-details').textContent(),/synthetic-test/);
 });
}
