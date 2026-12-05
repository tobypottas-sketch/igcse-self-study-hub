import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {loadPlaywright,serve} from './helpers/pathway-geometry-harness.mjs';
import {SUPPORTED_THEME_IDS} from '../src/vocabulary/rewards-premium-registry.js';

const playwright=loadPlaywright();
const effects=['forest-fireflies','golden-sunrays','pixel-burst','ocean-bubbles','sakura-petals',
  'midnight-starlight','rainbow-aura','sparkle','stardust-trail','electric-pulse'];
const rewards=[...effects.map((id,index)=>({
  reward_id:id,category:'effects',name:id.replace(/-/g,' ').replace(/\b\w/g,c=>c.toUpperCase()),
  description:'An animated effect for your avatar. Equip it to show it on your student profile.',
  xp_price:1000+index*50
})),{reward_id:'afterlight',category:'themes',name:'Afterlight',xp_price:1000,description:'A premium theme.'}];
const widths=[1440,1280,1024,768,390];
const modes=['production','student-sandbox','admin-sandbox'];

async function openShop(browser,origin,width,mode,theme='afterlight'){
  const page=await browser.newPage({viewport:{width,height:900}});
  page.setDefaultTimeout(8000);
  const errors=[];
  const loaded=new Set();
  page.on('response',response=>{
    if(response.ok()&&response.url().startsWith(origin+'/'))loaded.add(response.url().slice(origin.length+1));
  });
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  const profile={id:'preview-test',role:mode==='admin-sandbox'?'admin':'student',
    active:true,display_name:'Preview Test',must_change_password:false};
  await page.route('**/src/supabase.js',route=>route.fulfill({contentType:'text/javascript',body:`
    const profile=${JSON.stringify(profile)};
    const client={
      auth:{getUser:async()=>({data:{user:profile}})},
      from(name){
        const rows=name==='vocabulary_unit_occurrences'?[{
          occurrence_id:'o1',vocabulary_id:'v1',unit_number:1,unit_title:'Sports and Free Time',position_in_unit:1
        }]:[];
        const query=new Proxy({}, {get(_,key){
          if(key==='then')return resolve=>resolve({data:rows,count:0});
          if(key==='single'||key==='maybeSingle')return async()=>({data:name==='profiles'?profile:null});
          return ()=>query;
        }});
        return query;
      },
      rpc:async()=>({data:[]}),
      functions:{async invoke(name,{body}){
        const response=await fetch('/mock/'+name,{method:'POST',body:JSON.stringify(body)});
        return response.json();
      }}
    };
    export const getSupabaseClient=async()=>client;
  `}));
  await page.route('**/mock/**',async route=>{
    const name=new URL(route.request().url()).pathname.split('/').at(-1);
    const {action}=route.request().postDataJSON();
    let data={ok:false};
    if(name==='vocabulary-diagnostic')data={completed:true};
    if(name==='vocabulary-practice-leaderboard')data={ok:true,rows:[]};
    if(name==='vocabulary-reward-wallet-sync')data={ok:true,synchronised:true};
    const production=name==='vocabulary-reward-production';
    const sandbox=name==='vocabulary-reward-sandbox'&&mode!=='production';
    if((production||sandbox)&&action==='status'){
      data={ok:true,shopMode:production?'production':'sandbox',sandboxEnabled:sandbox,
        purchasesEnabled:true,walletStatus:'ready',wallet:{available:50000},rewards,
        owned:[...(theme?[{reward_id:theme,category:'themes',equipped:true}]:[]),
          ...rewards.filter(item=>effects.indexOf(item.reward_id)%2===0&&item.category==='effects')]};
    }
    await route.fulfill({json:{data,error:null}});
  });
  await page.goto(origin+(mode==='admin-sandbox'?'/admin-sandbox.html':'/vocabulary.html'));
  if(mode==='admin-sandbox'){
    // The new workspace intentionally opens before the shop. Exercise that real navigation.
    // Verify every dashboard control is actionable; notifications open on request.
    const popup=page.locator('dialog.sn-dialog[open]');
    await page.locator('[data-student-notifications] [data-sn-count]:not([hidden])').waitFor();
    assert.equal(await popup.count(),0,'sandbox must not block dashboard automatically');
    await page.waitForFunction(()=>[...document.querySelectorAll('.sandbox-hero-art,.sandbox-tile-art')].length===6&&[...document.querySelectorAll('.sandbox-hero-art,.sandbox-tile-art')].every(i=>i.complete&&i.naturalWidth>0));
    for(const selector of ['.sandbox-tile','.sandbox-tool','.sandbox-topbar a']){
      for(const control of await page.locator(selector).all())await control.click({trial:true});
    }
    await page.locator('[data-action="sandbox-complete"]').click();
    await page.getByText('Sample mission advanced.',{exact:false}).waitFor();
    await page.locator('[data-action="sandbox-merit"]').click();
    await popup.getByText('Sample school merit — not awarded').waitFor();
    await popup.getByRole('button',{name:'Remind me later',exact:true}).click();
    await page.locator('[data-action="sandbox-reset"]').click();
    await page.getByText('Sample homework and notifications reset.').waitFor();
    await page.locator('[data-student-notifications]').click();
    await popup.waitFor({state:'visible'});
    await popup.getByRole('button',{name:'Remind me later',exact:true}).click();
    await popup.waitFor({state:'hidden'});
    await page.locator('[data-action="sandbox-homework"]').click();
    await page.getByText('Unit 4 — Transport practice',{exact:true}).waitFor();
    await page.goto(origin+'/admin-sandbox.html');
    await page.locator('[data-student-notifications] [data-sn-count]:not([hidden])').waitFor();
    await page.locator('[data-action="sandbox-shop"]').click();
  }else{
    await page.locator(mode==='production'?'[data-action="open-real-shop"]':'[data-action="open-sandbox-shop"]').click();
    await page.locator('.vocab-shop-leaderboard__list').waitFor({state:'attached'});
  }
  const shell=page.locator('.vocab-shop-redesign');
  await shell.evaluate(el=>{window.__shopHero=el.querySelector('.vocab-shop-hero');window.__shopEquipment=el.querySelector('.vocab-shop-equipped');window.__shopThemeCard=el.querySelector('.vocab-shop-card');});
  await page.locator('.vocab-reward-tab[data-category="effects"]').click();
  await page.locator('.vocab-reward-tab[data-category="effects"][aria-pressed="true"]').waitFor();
  assert.equal(await shell.evaluate(el=>window.__shopHero===el.querySelector('.vocab-shop-hero')&&window.__shopEquipment===el.querySelector('.vocab-shop-equipped')),true,'local filter preserves hero and equipment DOM');
  await page.locator('.vocab-reward-tab[data-category="themes"]').click();
  await page.locator('.vocab-reward-tab[data-category="themes"][aria-pressed="true"]').waitFor();
  assert.equal(await shell.evaluate(el=>window.__shopThemeCard===el.querySelector('.vocab-shop-card')),true,'revisited category preserves artwork nodes');
  await page.locator('.vocab-reward-tab[data-category="effects"]').click();
  await page.locator('.vocab-shop-card[data-reward-id="pixel-burst"]').waitFor();
  for(const asset of ['vocabulary-shop-card-polish-v2.css','vocabulary-effect-shop-previews.css',
    'src/vocabulary/rewards-sandbox-view.js',
    ...(mode==='admin-sandbox'?['src/admin/sandbox-shop.js']:[])]){
    const revision=asset==='vocabulary-shop-card-polish-v2.css'?'v3-toolbar-gallery-v1-click-v1':asset==='vocabulary-effect-shop-previews.css'?'v2':'v2-toolbar-gallery-v1-click-v1';
    const adminIdentityRevision=mode==='admin-sandbox'&&asset.startsWith('src/')?'-sandbox-identity-v1':'';
    const url=asset==='src/admin/sandbox-shop.js'?asset+'?v=student-workspace-v8':asset+'?v=effect-preview-layout-'+revision+adminIdentityRevision+(asset==='src/vocabulary/rewards-sandbox-view.js'?'-portrait-effects-v1':'');
    assert.ok(loaded.has(url),asset);
  }
  assert.equal(await page.locator('[data-sandbox-identity]').count(),mode==='admin-sandbox'?1:0);
  if(mode==='admin-sandbox')assert.ok(await page.locator('[data-sandbox-identity] .vocab-student-identity__avatar').isVisible());
  return {page,errors};
}

function geometry(card){
  const rect=element=>{
    const {left,right,top,bottom,width,height}=element.getBoundingClientRect();
    return {left:left+scrollX,right:right+scrollX,top:top+scrollY,bottom:bottom+scrollY,width,height};
  };
  const selectors={category:'.vocab-reward-category',media:'.vocab-reward-picture',
    title:'h3',description:'p',footer:'.vocab-effect-card-actions',
    price:'.vocab-shop-price',purchase:'.vocab-reward-card__bottom button',
    toggle:'.vocab-effect-demo-toggle',stage:'.vocab-effect-demo-stage'};
  const elements=Object.fromEntries(Object.entries(selectors).map(([key,selector])=>[key,card.querySelector(selector)]));
  const luminance=color=>{
    const values=color.match(/[\d.]+/g).slice(0,3).map(Number).map(value=>value/255)
      .map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4);
    return values[0]*.2126+values[1]*.7152+values[2]*.0722;
  };
  const contrast=element=>{
    const color=luminance(getComputedStyle(element).color);
    const background=luminance(getComputedStyle(element===elements.toggle?element:card).backgroundColor);
    return (Math.max(color,background)+.05)/(Math.min(color,background)+.05);
  };
  return {
    card:rect(card),...Object.fromEntries(Object.entries(elements).map(([key,element])=>[key,rect(element)])),
    overflow:card.scrollWidth>card.clientWidth||card.scrollHeight>card.clientHeight,
    pageOverflow:document.documentElement.scrollWidth>innerWidth,
    stageBackground:getComputedStyle(elements.stage).backgroundColor,
    stageBackgroundImage:getComputedStyle(elements.stage).backgroundImage,
    clips:getComputedStyle(elements.media).overflow==='hidden',
    pointerEvents:getComputedStyle(elements.stage).pointerEvents,
    contrast:[elements.title,elements.description,elements.toggle].map(contrast)
  };
}

function within(inner,outer){
  return inner.left>=outer.left-.5&&inner.right<=outer.right+.5&&
    inner.top>=outer.top-.5&&inner.bottom<=outer.bottom+.5;
}

async function measureCard(page,card){
  await page.mouse.move(1,1);
  await card.evaluate(async el=>{
    // Measure the resting boxes, independent of shared button hover/press transitions.
    await Promise.allSettled(el.getAnimations({subtree:true})
      .filter(animation=>animation instanceof CSSTransition).map(animation=>animation.finished));
  });
  return card.evaluate(geometry);
}

async function verifyEffect(page,id,screenshotDir){
  const card=page.locator(`.vocab-shop-card[data-reward-id="${id}"]`);
  const art=card.locator('.vocab-reward-picture > img');
  const stage=card.locator('.vocab-effect-demo-stage');
  const toggle=card.locator('.vocab-effect-demo-toggle');
  assert.ok(await art.isVisible(),id);
  assert.ok(await stage.isHidden(),id);
  for(let cycle=0;cycle<2;cycle++){
    await toggle.scrollIntoViewIfNeeded();
    const before=await measureCard(page,card);
    await toggle.click();
    await stage.waitFor();
    assert.ok(await art.isHidden(),id);
    assert.equal(await toggle.innerText(),'Stop');
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    const active=await measureCard(page,card);
    for(const key of ['card','category','media','title','description','footer','purchase','price','toggle']){
      for(const dimension of ['left','right','top','bottom']){
        assert.ok(Math.abs(active[key][dimension]-before[key][dimension])<.5,`${id}: ${key} moved`);
      }
    }
    for(const key of ['category','media','title','description','footer','toggle']){
      assert.ok(within(active[key],active.card),`${id}: ${key} outside card`);
    }
    assert.ok(within(active.stage,active.media),`${id}: stage outside media`);
    assert.ok(active.clips&&active.pointerEvents==='none');
    assert.ok(active.stage.bottom<=active.title.top&&active.stage.bottom<=active.description.top);
    assert.equal(active.stageBackground,'rgba(0, 0, 0, 0)',id);
    assert.equal(active.stageBackgroundImage,'none',id);
    assert.ok(active.toggle.height>=44&&within(active.toggle,active.footer),id);
    for(const [left,right] of [[active.price,active.purchase],[active.purchase,active.toggle]]){
      assert.ok(left.right<=right.left&&left.bottom>right.top&&right.bottom>left.top,
        `${id}: price, purchase and preview must share a row without overlap`);
    }
    assert.ok(!active.overflow&&!active.pageOverflow,`${id}: overflow`);
    assert.ok(active.contrast.every(value=>value>=4.5),`${id}: contrast ${active.contrast}`);
    await card.locator('.vocab-reward-card__bottom button').click({trial:true});
    if(cycle===0){
      assert.ok(await stage.evaluate(el=>el.getAnimations({subtree:true}).length>0),`${id}: animation inactive`);
      await page.emulateMedia({reducedMotion:'reduce'});
      assert.equal(await stage.evaluate(el=>el.getAnimations({subtree:true}).length),0,id);
      await page.emulateMedia({reducedMotion:'no-preference'});
      if(screenshotDir&&effects.slice(0,4).includes(id)){
        await mkdir(screenshotDir,{recursive:true});
        await card.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
        await card.screenshot({path:join(screenshotDir,`${page.viewportSize().width}-${id}.png`)});
      }
    }
    await toggle.click();
    await stage.waitFor({state:'hidden'});
    assert.ok(await art.isVisible(),id);
    assert.equal(await toggle.innerText(),'Preview');
    assert.equal(await stage.evaluate(el=>el.getAnimations({subtree:true}).length),0,id);
  }
}

for(const mode of modes) for(const width of widths){
  test(`Effect preview geometry in ${mode} at ${width}px`,{skip:!playwright},async t=>{
    const {server,origin}=await serve(new URL('..',import.meta.url).pathname);
    t.after(()=>server.close());
    const browser=await playwright.chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    t.after(()=>browser.close());
    const {page,errors}=await openShop(browser,origin,width,mode);
    const screenshotDir=mode==='admin-sandbox'&&[1440,390].includes(width)?process.env.EFFECT_SCREENSHOTS_DIR:null;
    for(const id of effects)await verifyEffect(page,id,screenshotDir);
    const toggle=page.locator('.vocab-shop-card .vocab-effect-demo-toggle').first();
    await page.locator(".vocab-shop-card .vocab-reward-card__bottom button").first().focus();
    await page.keyboard.press("Tab");
    assert.ok(await toggle.evaluate(el=>el===document.activeElement));
    assert.notEqual(await toggle.evaluate(el=>getComputedStyle(el).outlineStyle),'none');
    await page.keyboard.press('Enter');
    await page.locator('.vocab-effect-demo-stage:not([hidden])').waitFor();
    await page.getByRole('button',{name:'Owned',exact:true}).click();
    await page.locator('.vocab-shop-ownership-tab[data-ownership="owned"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('.vocab-shop-card').count(),5);
    assert.equal(await page.locator('.vocab-effect-demo-stage:not([hidden])').count(),0);
    await toggle.click();
    await page.getByRole('button',{name:'Not owned',exact:true}).click();
    await page.locator('.vocab-shop-ownership-tab[data-ownership="available"][aria-pressed="true"]').waitFor();
    assert.equal(await page.locator('.vocab-shop-card').count(),5);
    assert.equal(await page.locator('.vocab-effect-demo-stage:not([hidden])').count(),0);
    await toggle.click();
    await page.locator('.vocab-reward-tab[data-category="themes"]').click();
    await page.locator('.vocab-shop-card--themes').waitFor();
    assert.equal(await page.locator('.vocab-effect-demo-stage').count(),0);
    await page.locator('.vocab-reward-tab[data-category="effects"]').click();
    await page.locator('.vocab-shop-card[data-reward-id="pixel-burst"]').waitFor();
    assert.equal(await page.locator('.vocab-effect-demo-stage:not([hidden])').count(),0);
    assert.deepEqual(errors,[]);
  });
}

test('Every equipped theme keeps the effect media contained',{skip:!playwright},async t=>{
  const {server,origin}=await serve(new URL('..',import.meta.url).pathname);
  t.after(()=>server.close());
  const browser=await playwright.chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(()=>browser.close());
  for(const theme of ['',...SUPPORTED_THEME_IDS]){
    const {page,errors}=await openShop(browser,origin,390,'admin-sandbox',theme);
    try{
      assert.equal(await page.locator('.vocab-shop-redesign').getAttribute('data-equipped-theme'),theme);
      await t.test(theme||'default',()=>verifyEffect(page,'forest-fireflies'));
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  }
});

test('equipped rainbow and sparkle preserve the actual avatar and separate badge',{skip:!playwright},async t=>{
 const {server,origin}=await serve(new URL('..',import.meta.url).pathname);t.after(()=>server.close());
 const browser=await playwright.chromium.launch({executablePath:process.env.CHROMIUM_PATH});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1000,height:800}});
 await page.route(origin+'/portrait-test',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/vocabulary-reward-identity.css"><link rel="stylesheet" href="/vocabulary-effects-animated.css"><link rel="stylesheet" href="/vocabulary-effect-shop-previews.css"><main id="vocabularyApp"></main>'}));
 await page.goto(origin+'/portrait-test');
 for(const effect of ['rainbow-aura','sparkle']){
  for(const shopMode of ['production','sandbox']){
   await page.evaluate(async({effect,shopMode})=>{
    const m=await import('/src/vocabulary/rewards-equipped-home.js');
    const rewards=[{reward_id:effect,category:'effects',name:effect},{reward_id:'avatar-classic-explorer',category:'avatars',name:'Explorer'},{reward_id:'gold-frame',category:'frames',name:'Gold'},{reward_id:'pixel-badge',category:'badges',name:'Badge'}];
    const shop={shopMode,sandboxEnabled:true,rewards,owned:rewards.map(r=>({...r,equipped:true}))};
    const root=document.querySelector('#vocabularyApp');m.applyRewardTheme(root,shop);root.innerHTML=m.renderIdentityShowcase(shop,'Test Student');
   },{effect,shopMode});
   const portrait=page.locator('.vocab-student-identity__avatar');
   assert.equal(await portrait.getAttribute('data-cosmetic-effect'),effect);
   assert.equal(await portrait.locator('.vocab-cosmetic-particle').count(),6);
   await page.waitForFunction(()=>{const i=document.querySelector('.vocab-avatar-character');return i?.complete&&i.naturalWidth>0});
   const layers=await portrait.evaluate(el=>{const css=s=>getComputedStyle(el.querySelector(s));return {character:Number(css('.vocab-avatar-character').zIndex),frame:Number(css('.vocab-student-identity__frame').zIndex),badge:Number(css('.vocab-student-identity__badge').zIndex),effect:Number(css('.vocab-student-identity__effect').zIndex),mask:css('.vocab-student-identity__effect').maskImage,ring:getComputedStyle(el,'::after').maskImage,particle:css('.vocab-cosmetic-particle').animationName,visible:css('.vocab-avatar-character').visibility}});
   assert.equal(layers.visible,'visible');assert.ok(layers.character>layers.effect&&layers.frame>layers.character&&layers.badge>layers.frame);
   assert.match(layers.mask,/radial-gradient/);assert.notEqual(layers.particle,'none');
   if(effect==='rainbow-aura')assert.match(layers.ring,/radial-gradient/);
   await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await portrait.locator('.vocab-cosmetic-particle').first().evaluate(el=>getComputedStyle(el).animationName),'none');await page.emulateMedia({reducedMotion:'no-preference'});
  }
 }
});
