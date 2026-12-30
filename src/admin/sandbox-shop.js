import {getSupabaseClient} from '../supabase.js';
import {getCurrentProfile} from '../auth.js';
import {renderSandboxShop,toggleShopEffectPreview} from '../vocabulary/rewards-sandbox-view.js?v=effect-preview-layout-v2-toolbar-gallery-v1-click-v1-sandbox-identity-v1-portrait-effects-v1';
const root=document.getElementById('vocabularyApp');
if(window.parent!==window&&new URLSearchParams(location.search).get('embedded')==='1')document.body.classList.add('sandbox-embedded');
import {openHomework} from '../homework/centre.js?v=homework-student-polish-v1-experience-v2-artwork-v2-finish-v1';
import {startStudentNotifications} from '../homework/student-notifications.js?v=student-polish-v1-experience-v2-artwork-v2-finish-v1';
import {createSandboxStudentData} from './sandbox-student-data.js?v=student-workspace-v1';
import {createDailyReviewSession,createDailyReviewTransport,createDailyReviewJournal} from '../vocabulary/daily-review-session.js';
import {mountDailyReview} from '../vocabulary/daily-review-view.js';
let administratorId=null,authorised=false,stopNotifications=()=>{},generation=0;
const fixture=createSandboxStudentData();
function clearView(){generation++;stopNotifications();stopNotifications=()=>{};}
const glyphs={review:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>',book:'<path d="M3 5h7l2 2 2-2h7v14h-7l-2 2-2-2H3zM12 7v14"/>',homework:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M8 9h8M8 13h8M8 17h5"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4"/>',shop:'<path d="M4 8h16l1 13H3zM8 8V6a4 4 0 0 1 8 0v2"/>',battle:'<path d="m3 3 7 2 11 11-5 5L5 10zM21 3l-7 2-3 3M3 21l6-6"/>',check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',star:'<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',reset:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>',shield:'<path d="m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6"/>',arrow:'<path d="m9 6 6 6-6 6"/>',external:'<path d="M13 3h8v8M21 3l-10 10M10 3H3v18h18v-7"/>'};const svg=name=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+glyphs[name]+'</svg>';
const tileArt={review:'vocabulary',book:'vocabulary',homework:'assigned',bell:'notifications',shop:'shop',battle:'battle'};
const tileCta={review:'Start review',book:'Start practice',homework:'View homework',bell:'Open notifications',shop:'Visit shop',battle:'Open live battles'};
const tile=(tag,attrs,kind,tone,title,desc,live=false)=>'<'+tag+' class="sandbox-tile'+(live?' sandbox-live':'')+'" data-tone="'+tone+'" data-feature="'+kind+'" '+attrs+'><span class="sandbox-tile-heading"><span class="sandbox-icon">'+svg(kind)+'</span><span><strong>'+title+'</strong><small>'+desc+'</small></span></span><span class="sandbox-tile-cta">'+tileCta[kind]+svg(live?'external':'arrow')+'</span><img class="sandbox-tile-art" src="'+(kind==='bell'?'assets/homework/artwork-v3/notifications.svg':'assets/homework/artwork-v2/'+tileArt[kind]+'.png')+'" alt="" decoding="async"></'+tag+'>';
const tool=(action,kind,label)=>'<button type="button" class="sandbox-tool" data-action="'+action+'">'+svg(kind)+label+'</button>';
function home(message=''){
 clearView();root.innerHTML='<section class="sandbox-hub"><header class="sandbox-hero"><div><h1>Cambridge IGCSE ESL 0511</h1><p class="sandbox-experience-label">Student experience</p><p>Explore the Hub without recording real learning data.</p></div><img class="sandbox-hero-art" src="assets/homework/artwork-v2/sandbox-hero.png" alt="" decoding="async"><span class="sandbox-mode">'+svg('shield')+' Test mode</span></header><h2 class="sandbox-section-title">Student features</h2><div class="sandbox-grid">'+tile('a','href="vocabulary.html?preview=1&amp;sandbox=1"','book','green','Vocabulary Builder','Build, review and master key vocabulary.')+tile('button','type="button" data-action="sandbox-review"','review','green','Daily Review','Recall previously studied vocabulary.')+tile('button','type="button" data-action="sandbox-homework"','homework','blue','My Homework','View tasks, due dates and progress.')+tile('button','type="button" data-student-notifications','bell','amber','Notifications <span data-sn-count hidden></span>','Homework, learning updates and more.')+tile('button','type="button" data-action="sandbox-shop"','shop','purple','Rewards Shop','Test XP purchases and equipped identity.')+tile('a','href="vocabulary-battles.html" target="_blank" rel="noopener"','battle','blue','Class Battles','Live class challenges · opens separately.',true)+'</div><h2 class="sandbox-section-title">Admin test controls</h2><div class="sandbox-tools">'+tool('sandbox-retention-report','review','Vocabulary retention report')+tool('sandbox-assessment','check','Preview student assessments')+tool('sandbox-writing-workflow','check','Writing workflow sandbox')+tool('sandbox-complete','check','Simulate completion')+tool('sandbox-merit','star','Simulate merit')+tool('sandbox-reset','reset','Reset sample data')+'</div><button hidden data-action="homework-centre"></button><p class="sandbox-note" role="status">'+svg('shield')+'<span>Homework and notification data is session-only. Vocabulary preview does not save progress. Shop test inventory is separate.</span></p></section>';
 const g=generation;stopNotifications=startStudentNotifications({root,client:fixture.client,isCurrent:()=>g===generation,autoOpen:false});
 if(typeof message==='string'&&message)root.querySelector('.sandbox-note span').textContent=message;
}
async function homework(){clearView();const mount=document.createElement('div');root.replaceChildren(mount);mount.textContent='Loading homework…';await openHomework({mount,client:fixture.client,staff:false,onBack:home});for(const a of mount.querySelectorAll('a[href^="./vocabulary.html?"]')){const url=new URL(a.href);url.searchParams.set('preview','1');url.searchParams.set('sandbox','1');a.href=url.href;}}
let client,shop,category='themes',ownership='all',busy=false;
function draw(message='',galleryOnly=false){
  renderSandboxShop(root,shop,{category,ownership,busy,message,galleryOnly,studentName:'TEST STUDENT',showEquippedIdentity:true});
  const back=root.querySelector('[data-action="back-sandbox-home"]');if(back)back.textContent='Back to Student Sandbox';
  root.querySelector('.vocab-shop-leaderboard-slot')?.remove();
}
async function invoke(action,extra={}){
  const {data,error}=await client.functions.invoke('vocabulary-reward-sandbox',{body:{action,...extra}});
  if(error||!data?.ok||!data.sandboxEnabled||data.shopMode!=='sandbox')throw Error('Sandbox operation unavailable.');
  return data;
}
async function start(){
  try{
    client=await getSupabaseClient();
    const profile=await getCurrentProfile(client);
    if(profile.role!=='admin'||profile.active!==true||profile.must_change_password!==false)throw Error('Access denied');
    administratorId=profile.id;authorised=true;home();
  }catch{root.textContent='Administrator sandbox unavailable. Return to the Hub or contact the administrator.';}
}
root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');
  if(!button||!authorised||busy)return;
  const {action,rewardId}=button.dataset;
  if(action==='sandbox-writing-workflow'){
    clearView();try{const {mountWritingWorkflowSandbox}=await import('./writing-workflow-sandbox.js');mountWritingWorkflowSandbox(root,{onBack:home});}catch{home('Writing workflow sandbox unavailable.');}return;
  }
  if(action==='sandbox-assessment'){
    clearView();
    let cleanup;
    try{const {mountAssessmentSandbox}=await import('../assessment/sandbox.js?v=teacher-hub-v1');
     cleanup=await mountAssessmentSandbox(root,{client,actorId:administratorId,initialRole:'student',onBack:()=>{cleanup?.();home();}});
    }catch{home('Assessment Centre sandbox unavailable.');}
    return;
  }
  if(action==='sandbox-retention-report'){
    clearView();busy=true;root.textContent='Loading synthetic retention report…';
    try{
      const {loadSandboxRetentionReport,renderSandboxRetentionReport}=await import('../reporting/vocabulary-retention-report.js');
      let data=null;try{data=await loadSandboxRetentionReport(client);}catch{/* fail closed */}
      renderSandboxRetentionReport(root,data,{onBack:home});
    }catch{home('Sandbox retention report unavailable.');}finally{busy=false;}
    return;
  }
  if(action==='sandbox-review'){
    clearView();
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    let journal=null;
    try{journal=createDailyReviewJournal(sessionStorage,'sandbox:'+administratorId+':'+day);}catch{/* unavailable storage */}
    const session=createDailyReviewSession({invoke:createDailyReviewTransport(client,{sandbox:true}),journal});
    mountDailyReview(root,{session,sandbox:true,onBack:()=>{if(['complete','empty'].includes(session.view().phase))try{journal?.clear();}catch{}home();}});
    return;
  }
  if(action==='sandbox-homework'||action==='homework-centre'){void homework().catch(()=>home('Homework preview unavailable. Try again.'));return;}
  if(action==='back-sandbox-home'){home();return;}
  if(action==='sandbox-reset'){fixture.reset();home('Sample homework and notifications reset.');return;}
  if(action==='sandbox-complete'){fixture.complete();home('Sample mission advanced. Open My Homework to check progress.');return;}
  if(action==='sandbox-merit'){fixture.merit();home('Sample merit notification created.');root.querySelector('[data-student-notifications]')?.click();return;}
  if(action==='sandbox-shop'){clearView();busy=true;try{shop=await invoke('status');busy=false;draw();}catch{home();root.querySelector('.sandbox-note').textContent='Test shop unavailable. Try again.';}finally{busy=false;}return;}
  if(!shop)return;
  if(action==='sandbox-filter'){category=button.dataset.category??button.dataset.shopCategory;ownership=button.dataset.ownership??'all';draw('',true);return;}
  if(action==='sandbox-preview-effect'){
    toggleShopEffectPreview(button);
    return;
  }
  const op={'sandbox-buy':'buy','sandbox-equip':'equip','sandbox-unequip':'unequip'}[action];
  if(!op)return;
  busy=true;button.disabled=true;button.textContent='Saving…';button.setAttribute('aria-busy','true');
  let message='';
  try{shop=await invoke(op,op==='unequip'?{category:button.dataset.category}:{rewardId});message='Sandbox collection updated.';}
  catch{message='Unable to update sandbox collection. Please retry.';}
  finally{busy=false;draw(message);}
});
start();

