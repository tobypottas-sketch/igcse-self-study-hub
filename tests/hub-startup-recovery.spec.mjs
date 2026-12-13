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
    if(mode==='always'||(mode==='once'&&requests<=2)){res.statusCode=503;return res.end('Unavailable');}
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
  assert.equal(documents,3);
  assert.equal(new URL(page.url()).searchParams.get('keep'),'1');
  assert.equal(new URL(page.url()).searchParams.has('hub_retry'),false);
  assert.equal(new URL(page.url()).searchParams.has('hub_retry_count'),false);
  await page.close();
  mode='always';documents=0;requests=0;
  const failed=await browser.newPage();
  await failed.goto(origin+'/').catch(()=>{});
  await failed.locator('#hub-startup-error').waitFor({state:'visible'});
  assert.equal(documents,4);
  assert.equal(await failed.locator('#hub-startup-code').textContent(),'HUB-START-02');
  assert.match(await failed.locator('#hub-startup-details').textContent(),/Release: 2026\.12\.11-r1/);
  const previous=failed.url();
  mode='success';
  await failed.waitForTimeout(10);
  await failed.locator('#hub-startup-retry').click();
  await failed.waitForFunction(()=>document.querySelector('#app')?.textContent==='Ready'&&!document.querySelector('#app').hidden);
  assert.equal(documents,5);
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

// A delayed application graph must not be classified as missing at the old 20-second boundary.
test('slow startup watchdog keeps the shell visible then recovers', async () => {
 const vm = await import('node:vm');
 const elements = new Map();
 const handlers = new Map();
 const timers = new Map();
 let id=0;
 const element = key => { if(!elements.has(key)) elements.set(key,{hidden:true,style:{},addEventListener(){},getAttribute(){return 'test';},focus(){}}); return elements.get(key); };
 const window={location:{href:'https://example.test/'},history:{replaceState(){}},setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(key){timers.delete(key);},addEventListener(name,fn){handlers.set(name,fn);},removeEventListener(name){handlers.delete(name);}};
 const document={getElementById:element};
 element('app').hidden=false;
 const script=html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
 vm.runInNewContext(script,{window,document,navigator:{userAgent:'test',onLine:true},URL,URLSearchParams,Date});
 [...timers.values()].find(x=>x.ms===20000).fn();
 assert.equal(element('hub-startup-slow').hidden,false);
 assert.equal(element('hub-startup-error').hidden,true);
 assert.equal(element('app').hidden,false);
 [...timers.values()].find(x=>x.ms===90000).fn();
 assert.equal(element('hub-startup-error').hidden,false);
 assert.equal(element('hub-startup-code').textContent,'HUB-START-03');
 handlers.get('hub:startup-complete')();
 assert.equal(element('app').hidden,false);
 assert.equal(element('hub-startup-slow').hidden,true);
 assert.equal(element('hub-startup-error').hidden,true);
});

for (const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]) {
 test(name+' connection library retries a failed import without page reload',async t=>{
  let vendorRequests=0,documents=0;
  const source=readFileSync(new URL('../src/supabase.js',import.meta.url),'utf8');
  const server=createServer((req,res)=>{
   const url=new URL(req.url,'http://localhost');
   if(url.pathname==='/'){documents++;res.setHeader('Content-Type','text/html');return res.end('<main id="status"></main><script type="module">import {getSupabaseClient} from "/src/supabase.js"; const client=await getSupabaseClient(); document.querySelector("#status").textContent=client.ready?"Ready":"Failed";</script>');}
   res.setHeader('Content-Type','text/javascript');
   if(url.pathname==='/src/supabase.js')return res.end(source);
   if(url.pathname==='/src/config.js')return res.end('export function getSupabaseConfig(){return {url:"https://example.invalid",publishableKey:"test"};}');
   if(url.pathname==='/src/vendor/supabase-2.117.3.js'){vendorRequests++;if(vendorRequests===1){res.statusCode=503;return res.end('Unavailable');}return res.end('export function createClient(){return {ready:true};}');}
   res.statusCode=404;res.end('Not found');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await engine.launch();t.after(async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));});
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Ready');
  assert.equal(vendorRequests,2);assert.equal(documents,1);
 });
}
