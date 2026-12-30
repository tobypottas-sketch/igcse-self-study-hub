import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {chromium,webkit} from 'playwright';
const dir=resolve(process.env.HUB_RELEASE_TEST_DIR??'');
const manifest=JSON.parse(readFileSync(resolve(dir,'release.json'),'utf8'));
const prefix='/igcse-self-study-hub/';
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]])test(name+' staged immutable login loads only one release module graph',async t=>{
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml'};
 const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');if(!url.pathname.startsWith(prefix)){res.statusCode=404;return res.end();}
  const file=resolve(dir,url.pathname.slice(prefix.length)||'index.html');
  if(!file.startsWith(dir+sep)||!existsSync(file)||!statSync(file).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',mime[extname(file)]??'application/octet-stream');res.end(readFileSync(file));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const browser=await engine.launch();t.after(()=>browser.close());
 const page=await browser.newPage();
 const origin='http://127.0.0.1:'+server.address().port;
 const scripts=[],failures=[],errors=[];
 await page.route(url=>url.origin!==origin,route=>route.abort());
 page.on('request',r=>{if(r.resourceType()==='script')scripts.push(new URL(r.url()).pathname);});
 page.on('response',r=>{if(r.status()>=400&&new URL(r.url()).origin===origin)failures.push(r.url());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+prefix);
 await page.getByRole('link',{name:'Sign in with Microsoft'}).waitFor({state:'visible',timeout:30000});
 assert.ok(scripts.length>0);assert.ok(scripts.every(path=>path.startsWith(prefix+'releases/'+manifest.version+'/')),JSON.stringify(scripts));
 assert.deepEqual(failures,[]);assert.deepEqual(errors,[]);
});
