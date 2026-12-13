import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
let pw;try{pw=require('playwright')}catch{}
const root=path.resolve(import.meta.dirname,'..');
const links=[...fs.readFileSync(path.join(root,'vocabulary.html'),'utf8').matchAll(/<link rel="stylesheet"[^>]+>/g)].map(m=>m[0]).join('');

for(const width of [1280,820,390])test('compact identity: actual artwork, names and equipment at '+width,{skip:!pw},async t=>{
 const missing=[];
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  if(p==='/favicon.ico'){res.writeHead(204);return res.end();}
  if(p==='/fixture'){
   res.setHeader('Content-Type','text/html');
   return res.end('<!doctype html><html><head>'+links+'</head><body><main id="vocabularyApp"><section class="vocab-shell vocab-shell--home"><div class="vocab-unit-grid"></div></section></main></body></html>');
  }
  try{
   const file=path.resolve(root,'.'+decodeURI(p));
   if(!file.startsWith(root+path.sep))throw Error('outside fixture');
   const body=fs.readFileSync(file);
   res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':'image/svg+xml');res.end(body);
  }catch{missing.push(p);res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await pw.chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
 t.after(async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));});
 const page=await browser.newPage({viewport:{width,height:850},reducedMotion:'reduce'});
 await page.goto('http://127.0.0.1:'+server.address().port+'/fixture');
 const cdp=await page.context().newCDPSession(page);
 const cases=[
  {name:'TEST STUDENT',mode:'sandbox',count:4},
  {name:'Alexandra Montgomery-Synthetic',mode:'production',count:4},
  {name:'Li',mode:'production',count:0},
  {name:'A'.repeat(65),mode:'sandbox',count:4},
  {name:'Synthetic Student',mode:'production',count:1}
 ];
 for(const [index,scenario] of cases.entries()){
  await page.evaluate(async({name,mode,count})=>{
   const {renderEquippedCosmetics}=await import('/src/vocabulary/rewards-equipped-home.js');
   const rewards=[['forest','themes'],['gold-frame','frames'],['word-explorer','titles'],['sparkle','effects']].map(([reward_id,category])=>({reward_id,category,name:reward_id==='word-explorer'?'Word Explorer':reward_id}));
   const owned=(count===1?rewards.filter(x=>x.category==='titles'):rewards.slice(0,count)).map(x=>({...x,equipped:true}));
   const state={shopMode:mode,sandboxEnabled:mode==='sandbox',rewards,owned};
   window.__identityInput=JSON.stringify(state);
   renderEquippedCosmetics(document.querySelector('#vocabularyApp'),state,name);
   if(JSON.stringify(state)!==window.__identityInput)throw Error('Rendering mutated inventory');
   const card=sandbox=>`<section class="vocab-rewards-preview-entry vocab-rewards-home-card vocab-rewards-home-card--${sandbox?'sandbox':'real'}"><img class="vocab-rewards-home-card__art" src="assets/vocabulary/rewards/${sandbox?'pixel-badge':'word-explorer'}.png" alt=""><div class="vocab-rewards-home-card__body"><span class="vocab-rewards-home-card__eyebrow">${sandbox?'TEST ACCOUNT ONLY':'YOUR REWARDS'}</span><strong>${sandbox?'Sandbox shop':'XP Rewards Shop'}</strong><small>${sandbox?'92,150 test XP':'320 XP ready to spend · Learning XP stays yours'}</small>${sandbox?'<span class="vocab-rewards-home-card__test-note">No real XP spent</span>':''}</div><button>${sandbox?'Open test shop':'Explore shop'}</button></section>`;
   document.querySelector('.vocab-rewards-home-card--real')?.remove();
   document.querySelector('[data-rewards-dashboard-main]').insertAdjacentHTML('beforeend',card(false));
   document.querySelector('[data-rewards-dashboard-side]').innerHTML=mode==='sandbox'?card(true):'';
  },scenario);
  await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(img=>img.decode()));});
  const m=await page.evaluate(()=>{
   const box=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}};
   const profile=document.querySelector('.vocab-student-identity'),name=profile.querySelector('h2');
   return{profile:box(profile),name:box(name),line:parseFloat(getComputedStyle(name).lineHeight),nameOverflow:name.scrollWidth>name.clientWidth+1,
    pageOverflow:document.documentElement.scrollWidth>innerWidth,
    art:[...profile.querySelectorAll('img')].map(x=>({...box(x),loaded:x.naturalWidth>0})),
    title:profile.querySelector('.vocab-student-identity__title-art img')?.getBoundingClientRect().width,
    real:box(document.querySelector('.vocab-rewards-home-card--real')),
    sandbox:document.querySelector('.vocab-rewards-home-card--sandbox')?box(document.querySelector('.vocab-rewards-home-card--sandbox')):null};
  });
  if(index===0){
   await page.screenshot({path:'/tmp/identity-'+(process.env.REWARDS_BEFORE?'before':'after')+'-'+width+'.png',fullPage:true});
   console.log(JSON.stringify({width,profileHeight:m.profile.h,titleWidth:m.title,phase:process.env.REWARDS_BEFORE?'before':'after'}));
  }
  assert.ok(!m.pageOverflow&&!m.nameOverflow,'names must remain visible without horizontal scrolling');
  assert.equal(await page.locator('.vocab-student-identity__stamp > [aria-hidden="true"]').innerText(),scenario.count+' / 4 equipped');
  assert.equal(await page.locator('.vocab-student-identity__slot').count(),0,'one concise count replaces four category pills');
  assert.ok(await page.locator('.vocab-student-identity__stamp .vocab-sr-only').evaluate(x=>x.getBoundingClientRect().width<=1),'screen-reader details stay visually hidden');
  const ax=await cdp.send('Accessibility.getFullAXTree');
  const summaryPrefix=scenario.count+' / 4 '+(scenario.mode==='sandbox'?'test equipped':'equipped')+':';
  assert.ok(ax.nodes.some(n=>n.role?.value==='StaticText'&&n.name?.value.startsWith(summaryPrefix)),'equipment details must be readable text in the accessibility tree');
  // The approved 190px title replaces the original 136px asset at a 1.82 aspect
  // ratio. It stacks on mobile, adding up to 30px to the old height budget.
  const titleHeightAllowance = m.title ? 65 : 0;
  const maxHeight = width === 390 ? (index === 3 ? 280 : 220) + titleHeightAllowance : 205;
  assert.ok(m.profile.h <= maxHeight, 'compact natural-height profile');
  assert.ok(m.real.y>=m.profile.y+m.profile.h,'real shop stays below profile');
  if(m.sandbox){
   if(width>760){assert.ok(m.real.x+m.real.w<=m.sandbox.x);assert.ok(Math.abs(m.real.y-m.sandbox.y)<2);}
   else assert.ok(m.sandbox.y>=m.real.y+m.real.h);
  }
  if(width===1280&&index<2)assert.ok(m.name.h<m.line*1.5,'ordinary desktop names use one line');
  if(m.title)assert.ok(m.title<=250,'title illustration stays within the enlarged banner width');
  for(const a of m.art){assert.ok(a.loaded);assert.ok(a.x>=m.profile.x&&a.x+a.w<=m.profile.x+m.profile.w&&a.y>=m.profile.y&&a.y+a.h<=m.profile.y+m.profile.h,'all artwork layers fit inside card');}
  if(index===0)assert.equal(await page.locator('.vocab-student-identity__avatar').evaluate(x=>getComputedStyle(x).animationName),'none');
  if(scenario.mode==='sandbox')assert.equal(await page.locator('.vocab-student-identity__eyebrow').innerText(),'Preview');
 }
 assert.deepEqual(missing,[],'all real styles and artwork must load locally');

});

for(const width of [1440,820,390])test('equipped premium titles remain uncropped at '+width,{skip:!pw},async t=>{
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(p==='/fixture'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width">'+links+'<main id="vocabularyApp"><aside class="vocab-shop-sidebar" style="width:min(100%,300px);box-sizing:border-box"><div class="vocab-sandbox-identity-preview" style="display:grid;justify-items:center"></div></aside></main>');}try{const f=path.resolve(root,'.'+p);if(!f.startsWith(root+path.sep))throw Error();res.setHeader('Content-Type',p.endsWith('.css')?'text/css':p.endsWith('.js')?'text/javascript':p.endsWith('.png')?'image/png':'image/svg+xml');res.end(fs.readFileSync(f));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await pw.chromium.launch({executablePath:process.env.CHROMIUM_PATH});t.after(async()=>{await browser.close();await new Promise(r=>server.close(r))});const page=await browser.newPage({viewport:{width,height:850}});await page.goto('http://127.0.0.1:'+server.address().port+'/fixture');
 for(const title of ['the-pathfinder','master-builder','cyber-legend','word-explorer']){
 const metrics=await page.evaluate(async title=>{const {studentIdentityView}=await import('/src/vocabulary/rewards-equipped-home.js');const reward={reward_id:title,category:'titles',name:title};const id=studentIdentityView({shopMode:'sandbox',sandboxEnabled:true,rewards:[reward],owned:[{...reward,equipped:true}]},'Test Student');const p=document.querySelector('.vocab-sandbox-identity-preview');p.innerHTML='<span class="vocab-student-identity__title-art"><img alt="" src="'+id.titleArt+'"></span>';const im=p.querySelector('img');await im.decode();const b=im.getBoundingClientRect(),c=p.getBoundingClientRect(),s=getComputedStyle(im);return{w:b.width,h:b.height,ratio:im.naturalWidth/im.naturalHeight,fit:s.objectFit,radius:s.borderRadius,shadow:s.boxShadow,inside:b.left>=c.left-.5&&b.right<=c.right+.5};},title);
 assert.equal(metrics.fit,'contain',title);assert.equal(metrics.radius,'0px',title);assert.equal(metrics.shadow,'none',title);assert.ok(metrics.inside,title);assert.ok(metrics.w>0&&metrics.w<=250.5,title);assert.ok(Math.abs(metrics.w/metrics.h-metrics.ratio)<.03,title+' natural ratio');
 }
});
