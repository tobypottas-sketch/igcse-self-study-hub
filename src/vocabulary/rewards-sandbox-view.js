// Functional Rewards Shop for server-enabled sandbox accounts only.
// The layout follows the approved mockup; all XP, ownership and equipment
// values come from authenticated data, never from illustrative screenshots.
import { rewardIllustration, rewardArtworkPath } from './rewards-art.js?v=player-avatars-v1';
// Shop cards, next-unlock and equipped collection must present the same
// transparent ornament as the student's actual avatar. Keep original reward
// IDs/prices/equip semantics; only the image source changes.
const TRANSPARENT_SHOP_FRAMES=Object.freeze({
  'gold-frame':'gold-frame-overlay',
  'scholar-frame':'scholar-frame-overlay',
  'aurora-frame':'aurora-frame-overlay'
});
const shopRewardIllustration=(rewardId,category)=>
  rewardIllustration(category==='frames'
    ? (TRANSPARENT_SHOP_FRAMES[rewardId]??rewardId)
    : rewardId);

import {leaderboardModal,installLeaderboardModal} from './rewards-leaderboard-modal.js';
import {hasBadgeCatalog,visibleEquipmentCategories} from './rewards-premium-registry.js?v=player-avatars-v1';
import {AVATAR_COLLECTIONS,renderLeaderboardAvatar} from './rewards-avatars.js';
import {applyRewardTheme,studentIdentityView,renderIdentityAvatar} from './rewards-equipped-home.js?v=player-avatars-v1-portrait-effects-v1';
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[c]);
const categories=[['themes','Themes'],['frames','Frames'],['badges','Badges'],['titles','Titles'],['effects','Effects'],['avatars','Avatars']];
const popular=['midnight','forest','gold-frame','pixel-badge','word-wizard','aurora-frame'];
const categoryLabel={themes:'Theme',frames:'Frame',badges:'Badge',titles:'Title',effects:'Effect',avatars:'Avatar'};
// Only render a live demo for effects with shipped, user-visible CSS motion.
// Other rewards remain static: no misleading preview button.
const LIVE_EFFECT_IDS=new Set([
  'forest-fireflies','ocean-bubbles','sakura-petals','midnight-starlight',
  'rainbow-aura','sparkle','stardust-trail','electric-pulse','golden-sunrays','pixel-burst'
]);

function liveEffectDemo(item){
  if(item?.category!=='effects'||!LIVE_EFFECT_IDS.has(item.reward_id))return '';
  const image=rewardArtworkPath(item.reward_id);
  if(!image)return '';
  const id=escapeHtml(item.reward_id);
  const particles=Array.from({length:6},(_,i)=>`<i class="vocab-cosmetic-particle vocab-cosmetic-particle--${i+1}" aria-hidden="true"></i>`).join('');
  return `<div class="vocab-effect-demo-stage" data-preview-effect="${id}" hidden>
    <div class="vocab-effect-preview" data-preview-effect="${id}" data-cosmetic-effect="${id}">
      <div class="vocab-student-identity__avatar has-animated-effect" data-cosmetic-effect="${id}">
        <img class="vocab-student-identity__effect" src="${escapeHtml(image)}" alt="" loading="lazy" decoding="async">
        <span class="vocab-cosmetic-particles" aria-hidden="true">${particles}</span>
      </div>
    </div>
  </div>`;
}
export function toggleShopEffectPreview(button){
  if(!button.isConnected)return;
  const card=button.closest('.vocab-shop-card');
  const stage=card?.querySelector('.vocab-effect-demo-stage');
  const art=card?.querySelector('.vocab-reward-picture > .vocab-shop-illustration');
  if(!stage||!art||card.dataset.rewardId!==button.dataset.rewardId)return;
  const opening=stage.hidden;
  stage.hidden=!opening;
  art.hidden=opening;
  const label=opening?'Stop preview':'Preview animation';
  button.textContent=opening?'Stop':'Preview';
  button.setAttribute('aria-pressed',String(opening));
  button.setAttribute('aria-label',label+' for '+card.querySelector('h3').textContent);
}
const num=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const format=value=>num(value).toLocaleString('en');
function leaderboardPanel(board,view={}){
 const scope=view.scope==='school'?'school':'class',period=view.period==='all'?'all':'weekly',expanded=view.expanded===true;
 const tab=(key,text,value,action)=>`<button type="button" data-action="sandbox-leaderboard" data-${key}="${value}" aria-pressed="${key==='scope'?scope===value:period===value}" class="${(key==='scope'?scope:period)===value?'is-active':''}">${text}</button>`;
 const results=board?.ok&&Array.isArray(board.rows);
 const rows=results?board.rows.slice(0,7).map(row=>`<li class="vocab-shop-leaderboard__row${row.isYou?' is-you':''}${row.rank<=3?' is-podium is-podium--'+row.rank:''}"${row.isYou?' aria-label="Your leaderboard position"':''}>
    <span class="vocab-shop-leaderboard__rank" aria-label="Rank ${escapeHtml(row.rank)}">${row.rank<=3?['🥇','🥈','🥉'][row.rank-1]:escapeHtml(row.rank)}</span>
    <span class="vocab-shop-leaderboard__name">${renderLeaderboardAvatar(row)}${escapeHtml(row.name)}${row.isYou?'<small>Your rank</small>':''}</span>
    <strong class="vocab-shop-leaderboard__xp">${format(row.xp)} <span>XP</span></strong></li>`).join(''):'';
 const shown=results&&board.rows.slice(0,7).some(row=>row.isYou);
 const me=results&&board.me&&!shown?`<div class="vocab-shop-leaderboard__mine"><span>#${num(board.me.rank)} · You</span><strong>${format(board.me.xp)} XP</strong></div>`:'';
 const note=results?(board.empty||(!board.rows.length?'No completed practice missions yet.':'Ranked by verified practice XP, not shop balance.')):'Rankings will appear when class data is available.';
 return `<section class="vocab-shop-leaderboard" aria-label="Practice XP leaderboard">
   <div class="vocab-shop-leaderboard__head"><span aria-hidden="true">🏆</span><div><h2>Class leaderboard</h2><small>${escapeHtml(board?.className||'Your vocabulary practice ranking')}</small></div></div>
   <div class="vocab-shop-leaderboard__tabs" aria-label="Leaderboard group">${tab('scope','My Class','class')}${tab('scope','All Classes','school')}</div>
   <div class="vocab-shop-leaderboard__tabs" aria-label="Leaderboard period">${tab('period','This Week','weekly')}${tab('period','All Time','all')}</div>
   ${results?`<ol class="vocab-shop-leaderboard__list">${rows}</ol>${me}`:'<p class="vocab-shop-leaderboard__loading">Leaderboard unavailable right now.</p>'}
   <p class="vocab-shop-leaderboard__note">${escapeHtml(note)}</p>
   <button type="button" class="vocab-shop-leaderboard__expand" data-action="sandbox-leaderboard-expand" aria-expanded="${expanded}">View full leaderboard</button>
 </section>`;
}
function ownedMap(shop){return new Map((shop.owned??[]).map(item=>[item.reward_id,item]));}
export function renderSandboxShop(root,shop,options={}){return renderSharedShop(root,shop,options,false);}
export function renderProductionShop(root,shop,options={}){
 if(shop?.shopMode!=='production'||!shop?.purchasesEnabled||shop?.walletStatus!=='ready')throw Error('Verified production shop not ready');
 return renderSharedShop(root,shop,options,true);
}
const galleryCache=new WeakMap();
function renderSharedShop(root,shop,{category='themes',ownership='all',busy=false,message='',progress=null,studentName='Student',leaderboard=null,leaderboardView={},galleryOnly=false,showEquippedIdentity=false}={},production=false){
 if(!production&&(!shop?.sandboxEnabled||shop.shopMode!=='sandbox'))throw Error('Sandbox not enabled');
  const owned=ownedMap(shop);
  const active={};
  for(const item of shop.owned??[])if(item.equipped)active[item.category]=item.reward_id;
  const rewards=shop.rewards??[];
  const visibleCategories=categories.filter(([id])=>visibleEquipmentCategories(shop).includes(id));
  const hasAvatars=visibleCategories.some(([id])=>id==='avatars');
  if(!visibleCategories.some(([id])=>id===category)||!rewards.some(item=>item.category===category))category=visibleCategories.find(([id])=>rewards.some(item=>item.category===id))?.[0]??visibleCategories[0]?.[0]??'themes';
  const visible=rewards.filter(item=>item.category===category&&(ownership==='owned'?owned.has(item.reward_id):ownership==='available'?!owned.has(item.reward_id):true));
  const ownershipTabs=[['all','All in category'],['owned','Owned'],['available','Not owned']].map(([id,label])=>`<button type="button" class="vocab-shop-ownership-tab vocab-reward-tab${ownership===id?' is-active':''}" data-action="sandbox-filter" data-ownership="${id}" data-shop-category="${category}" aria-pressed="${ownership===id}">${label}</button>`).join('');
  const tabs=visibleCategories.map(([id,label])=>`<button type="button" data-action="sandbox-filter" data-category="${id}" aria-pressed="${category===id}" class="vocab-reward-tab${category===id?' is-active':''}">${label}${id==='avatars'?' ('+rewards.filter(item=>item.category===id).length+')':''}</button>`).join('');
  const available=num(shop.wallet?.available);
  const level=progress?.level?.level??1;
  const currentXp=num(progress?.level?.xp);
  const nextXp=progress?.level?.next;
  const achievements=num(progress?.achievementsUnlocked);
  const totalAchievements=num(progress?.achievementsTotal);
  const weekly=progress?.weekly??null;
  const levelPercent=Math.min(100,Math.max(0,num(progress?.level?.progressPercent)));
  const nextUnowned=rewards.filter(item=>!owned.has(item.reward_id)).sort((a,b)=>a.xp_price-b.xp_price)[0];
  const upcoming=rewards.filter(item=>!owned.has(item.reward_id)&&item.xp_price>available).sort((a,b)=>a.xp_price-b.xp_price)[0];
  const feature=upcoming??nextUnowned;
  const featureCaption=upcoming?`${format(upcoming.xp_price-available)} XP to go`:nextUnowned?'Ready to unlock':'All rewards collected';
  const nextGoal=feature?`<div class="vocab-shop-next__detail">
    <div class="vocab-shop-next__art">${shopRewardIllustration(feature.reward_id,feature.category)}</div>
    <div class="vocab-shop-next__info">
      <span class="vocab-shop-next__category">${escapeHtml(categoryLabel[feature.category]??'Reward')}</span>
      <strong>${escapeHtml(feature.name)}</strong>
      <p>${escapeHtml(feature.description)}</p>
      ${upcoming
        ?`<span class="vocab-shop-next__status is-locked">${escapeHtml(featureCaption)}</span>`
        :`<button type="button" class="vocab-shop-next__status is-ready" data-action="sandbox-filter" data-category="${escapeHtml(feature.category)}" data-focus-reward="${escapeHtml(feature.reward_id)}">Ready to unlock <span aria-hidden="true">→</span></button>`}
    </div>
  </div>`:
    '<p class="vocab-shop-next__complete">You own every available cosmetic. Amazing collecting!</p>';
  const featuredArt=active.frames??'gold-frame';
  const identity=!production&&showEquippedIdentity?studentIdentityView(shop,studentName):null;
  const selectedTitle=rewards.find(item=>item.reward_id===active.titles)?.name??'Vocabulary Explorer';
  const theme=active.themes??'';
  const renderCard=item=>{
    const purchase=owned.get(item.reward_id),affordable=available>=item.xp_price;
    const action=purchase?(purchase.equipped?'':'sandbox-equip'):'sandbox-buy';
    const label=purchase?(purchase.equipped?'Equipped':'Equip'):item.xp_price===0?'Claim':'Buy';
    const locked=!purchase&&!affordable;
    const remaining=locked?Math.max(0,item.xp_price-available):0;
    const unlockPercent=locked&&item.xp_price>0?Math.min(99,Math.floor(available/item.xp_price*100)):100;
    const tag=AVATAR_COLLECTIONS[item.reward_id]??categoryLabel[item.category]??item.category;
    const demo=liveEffectDemo(item);
    return `<article class="vocab-reward-card vocab-shop-card vocab-shop-card--${escapeHtml(item.category)}" data-reward-id="${escapeHtml(item.reward_id)}">
      <span class="vocab-reward-category">${escapeHtml(tag)}</span>
      <div class="vocab-reward-picture">${shopRewardIllustration(item.reward_id,item.category)}${demo}</div>
      <h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.description)}</p>
      ${demo?'<div class="vocab-effect-card-actions">':''}
      <div class="vocab-reward-card__bottom"><strong class="vocab-shop-price">${item.xp_price===0?'Free':format(item.xp_price)+' XP'}</strong>
      ${locked?`<div class="vocab-shop-unlock" aria-label="${format(remaining)} XP to unlock ${escapeHtml(item.name)}">
        <strong class="vocab-shop-unlock__label">${format(remaining)} XP to unlock</strong>
        <div class="vocab-shop-unlock__track" role="progressbar" aria-label="XP saved towards ${escapeHtml(item.name)}" aria-valuemin="0" aria-valuemax="${item.xp_price}" aria-valuenow="${available}"><span style="width:${unlockPercent}%"></span></div>
      </div>`:`<button type="button" ${action?`data-action="${action}" data-reward-id="${escapeHtml(item.reward_id)}"`:''}
        ${busy||!action?'disabled':''}
        class="${purchase?'is-owned':''}">${escapeHtml(label)}</button>`}</div>
      ${demo?`<button type="button" class="vocab-effect-demo-toggle" data-action="sandbox-preview-effect" data-reward-id="${escapeHtml(item.reward_id)}" aria-pressed="false" aria-label="Preview animation for ${escapeHtml(item.name)}">Preview</button></div>`:''}
    </article>`;
  };
  const shopCards=visible.map(renderCard).join('');
  const existing=galleryOnly?root.querySelector?.('.vocab-shop-redesign'):null;
  const grid=existing?.querySelector('.vocab-shop-main .vocab-rewards-grid');
  const cache=galleryCache.get(root);
  if(grid&&cache?.shop===shop&&cache.shell===existing&&cache.busy===busy){
    // Only the catalogue changes. Preserve hero, leaderboard, equipment, focus,
    // horizontal toolbar scroll and already decoded cards on revisited filters.
    const key=category+'|'+ownership;
    const previous=cache.views.get(cache.key);
    if(previous){
      // Cached cards retain artwork, not active animations. Leaving a filter
      // must stop all previews, including when the user returns to it later.
      if(cache.key!==key)for(const button of grid.querySelectorAll('.vocab-effect-demo-toggle[aria-pressed="true"]'))toggleShopEffectPreview(button);
      previous.nodes=[...grid.childNodes];
    }
    let next=cache.views.get(key);
    if(!next){
      const template=root.ownerDocument.createElement('template');
      template.innerHTML=(shopCards||'<p class="vocab-shop-empty-list">No rewards in this category.</p>').replace(/data-action="sandbox-/g,production?'data-action="real-':'data-action="sandbox-');
      next={nodes:[...template.content.childNodes]};cache.views.set(key,next);
    }
    if(cache.key!==key)grid.replaceChildren(...next.nodes);
    cache.key=key;
    for(const button of existing.querySelectorAll('.vocab-shop-filter-line button')){
      const active=button.dataset.category?button.dataset.category===category:button.dataset.ownership===ownership;
      if(button.dataset.ownership)button.dataset.shopCategory=category;
      button.classList.toggle('is-active',active);button.setAttribute('aria-pressed',String(active));
    }
    return;
  }
  const equipment=visibleCategories.map(([id,label])=>{
    const reward=rewards.find(item=>item.reward_id===active[id]);
    return `<div class="vocab-shop-equipped__item"><small>${escapeHtml(label.slice(0,-1))}</small>
      <div class="vocab-shop-equipped__art">${id==='avatars'?renderIdentityAvatar({initials:studentIdentityView(shop,studentName).initials,active:{avatars:reward?.reward_id}}):reward?shopRewardIllustration(reward.reward_id,reward.category):'<span class="vocab-shop-empty-icon" aria-hidden="true">＋</span>'}</div>
      <strong>${reward?escapeHtml(reward.name):id==='themes'?'Default theme':id==='avatars'?'Choose an avatar':'Not equipped'}</strong>
      <button type="button" data-action="sandbox-filter" data-category="${id}" ${busy?'disabled':''}>${reward?'Change':'Choose'}</button>
      ${reward?`<button type="button" class="vocab-shop-unequip" data-action="sandbox-unequip" data-category="${id}" ${busy?'disabled':''}>${id==='themes'?'Use Default Theme':'Unequip'}</button>`:''}</div>`;
  }).join('');
  let html=`<main class="vocab-shell vocab-shell--rewards vocab-shell--sandbox vocab-shop-redesign" data-equipped-theme="${escapeHtml(theme)}">
    <header class="vocab-topbar"><button type="button" class="vocab-back vocab-back--chip" data-action="back-sandbox-home">← All units</button><span class="vocab-topbar__course">Cambridge IGCSE ESL 0511 · Test shop</span></header>
    <section class="vocab-shop-hero" aria-label="XP Rewards Shop">

      <div class="vocab-shop-hero__intro">
        <h1>XP REWARDS <span>SHOP</span></h1>
        <p class="vocab-shop-hero__tagline">Earn it. Spend it. Make it yours.</p>
        <p class="vocab-shop-hero__categories">Themes <span aria-hidden="true">·</span> Frames <span aria-hidden="true">·</span> Badges <span aria-hidden="true">·</span> Titles <span aria-hidden="true">·</span> Effects${hasAvatars?' <span aria-hidden="true">·</span> Avatars':''}</p>
      </div>
      <div class="vocab-shop-hero__display" aria-label="Cosmetics marketplace scene">
        <div class="vocab-shop-hero__backdrop" aria-hidden="true"></div>
        <div class="vocab-shop-hero__counter" aria-hidden="true"><img src="assets/vocabulary/rewards/shop-stall-scene.png" alt="" decoding="async"></div>
        <div class="vocab-shop-hero__balance" aria-label="Available XP balance"><span aria-hidden="true">⭐</span><strong>${format(available)} XP</strong><small>Sandbox available</small></div>
      </div>
    </section>
    <p class="vocab-shop-test-note" role="note">TEST XP ONLY · Your learning progress is unaffected</p>
    <p class="vocab-sandbox-feedback" role="status" aria-live="polite">${escapeHtml(message)}</p>
    <div class="vocab-shop-content">
      <div class="vocab-shop-rail">
      <aside class="vocab-shop-sidebar" aria-label="Your real learning progress">
        <h2>Your Progress</h2>${identity?`<div class="vocab-sandbox-identity-preview" data-sandbox-identity aria-label="Equipped sandbox cosmetics">${renderIdentityAvatar(identity)}<strong class="vocab-shop-student-name">${escapeHtml(identity.name)}</strong>${identity.titleArt?`<span class="vocab-student-identity__title-art"><img src="${escapeHtml(identity.titleArt)}" alt="${escapeHtml(identity.title)} title" decoding="async"></span>`:identity.title?`<small class="vocab-shop-student-title">${escapeHtml(identity.title)}</small>`:'<small class="vocab-shop-student-title">No title equipped</small>'}<small class="vocab-sandbox-identity-caption">Test cosmetics preview</small></div>`:''}<div class="vocab-shop-level-mark"><span>Lv.</span><strong>${num(level)}</strong></div>
        ${identity?'':`<strong class="vocab-shop-student-name">${escapeHtml(studentName)}</strong><small class="vocab-shop-student-title">${escapeHtml(selectedTitle)}</small>`}
        <p class="vocab-shop-level-copy">${format(currentXp)} XP ${nextXp==null?'· Top level':`/ ${format(nextXp)} XP`}</p>
        <div class="vocab-shop-meter" role="progressbar" aria-label="Progress to next learning level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${levelPercent}"><span style="width:${levelPercent}%"></span></div>
        <div class="vocab-shop-stat"><span aria-hidden="true">🎯</span><div><small>Weekly practice</small><strong>${weekly?escapeHtml(weekly.label):'Keep practising'}</strong></div></div>
        <div class="vocab-shop-stat"><span aria-hidden="true">🏆</span><div><small>Achievements</small><strong>${achievements} / ${totalAchievements}</strong></div></div>
        <div class="vocab-shop-next"><h3><span aria-hidden="true">✦</span> Next unlock</h3>${nextGoal}</div>
      </aside>
      <div class="vocab-shop-leaderboard-slot">${leaderboardPanel(leaderboard,leaderboardView)}</div>
      </div>
      <div class="vocab-shop-right">
      <section class="vocab-shop-main" aria-label="Shop rewards">
        <div class="vocab-shop-filter-line"><nav class="vocab-rewards-filters" aria-label="Filter rewards">${tabs}</nav><nav class="vocab-rewards-filters vocab-shop-ownership-filters" aria-label="Filter ownership">${ownershipTabs}</nav></div>
        <div class="vocab-rewards-grid">${shopCards||'<p class="vocab-shop-empty-list">No rewards in this category.</p>'}</div>
      </section>
      <section class="vocab-shop-equipped" aria-label="Equipped rewards">
        <div class="vocab-shop-equipped__heading"><span class="vocab-shop-equipped__eyebrow">YOUR COLLECTION</span><h2>Equipped now</h2><p>${visibleCategories.length} slots · Your current look</p></div>
        <div class="vocab-shop-equipped__list${hasBadgeCatalog(shop)?' has-badges':''}${hasAvatars?' has-avatars':''}">${equipment}</div>
      </section>
      </div>
    </div>
    ${leaderboardView.expanded===true?leaderboardModal(leaderboard,leaderboardView):''}
  </main>`;
  if(production){
   html=html.replace(/data-action="sandbox-/g,'data-action="real-')
    .replace('data-action="back-sandbox-home"','data-action="back-real-home"')
    .replace('vocab-shell--sandbox','vocab-shell--production')
    .replace(' · Test shop',' · Rewards Shop')
    .replace('Sandbox available','Spendable balance')
    .replace('TEST XP ONLY · Your learning progress is unaffected','REAL XP REWARDS · Purchases do not reduce your earned learning XP');
  }
  root.innerHTML=html;
  const shell=root.querySelector?.('.vocab-shop-redesign');
  const initialGrid=shell?.querySelector('.vocab-shop-main .vocab-rewards-grid');
  if(initialGrid){const key=category+'|'+ownership;galleryCache.set(root,{shop,shell,busy,key,views:new Map([[key,{nodes:[...initialGrid.childNodes]}]])});}
  // Apply the verified equipped theme on every shop render, including sandbox
  // filters and post-purchase rerenders. The hero's data attribute alone does
  // not style the root or page background.
  applyRewardTheme(root,shop);
  if(leaderboardView.expanded===true)installLeaderboardModal(root,leaderboard,leaderboardView);
}
