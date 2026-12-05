import {getSupabaseClient} from '../supabase.js';
import {getCurrentProfile} from '../auth.js';
import {renderSandboxShop,toggleShopEffectPreview} from '../vocabulary/rewards-sandbox-view.js?v=effect-preview-layout-v2-toolbar-gallery-v1-click-v1-sandbox-identity-v1';
const root=document.getElementById('vocabularyApp');
import {openHomework} from '../homework/centre.js?v=homework-student-polish-v1-experience-v2';
import {startStudentNotifications} from '../homework/student-notifications.js?v=student-polish-v1-experience-v2';
import {createSandboxStudentData} from './sandbox-student-data.js?v=student-workspace-v1';
let authorised=false,stopNotifications=()=>{},generation=0;
const fixture=createSandboxStudentData();
function clearView(){generation++;stopNotifications();stopNotifications=()=>{};}
function home(auto=false){
 clearView();root.innerHTML='<section class="hw-centre sandbox-hub"><header class="hw-hero"><div><p>ADMIN TEST ENVIRONMENT</p><h1>Student Sandbox</h1><p>Explore student features without recording real learning data.</p></div></header><div class="sandbox-grid"><a class="sandbox-tile" href="vocabulary.html?preview=1&amp;sandbox=1"><strong>Vocabulary Builder</strong><span>Units 1–10 · real practice preview</span></a><button class="sandbox-tile" data-action="sandbox-homework"><strong>My Homework</strong><span>Upcoming, overdue and completed assignments</span></button><button class="sandbox-tile" data-student-notifications><strong>Notifications <span data-sn-count hidden></span></strong><span>Sample student inbox</span></button><button class="sandbox-tile" data-action="sandbox-shop"><strong>Rewards Shop</strong><span>Test purchases and equipped identity</span></button><a class="sandbox-tile" href="vocabulary-battles.html"><strong>Live Battles</strong><span>Live environment — not simulated</span></a><button class="sandbox-tile" data-action="sandbox-reset"><strong>Reset sample data</strong><span>Reset homework and notification fixtures only</span></button><button class="sandbox-tile" data-action="sandbox-complete"><strong>Simulate mission completion</strong><span>Advance sample homework progress</span></button><button class="sandbox-tile" data-action="sandbox-merit"><strong>Simulate merit notification</strong><span>Preview a sample award message</span></button></div><button hidden data-action="homework-centre"></button><p class="sandbox-note">Sample homework and notification data is local to this session. Vocabulary preview does not save progress. Shop test inventory is separate; Live Battles is a live link.</p></section>';
 const g=generation;stopNotifications=startStudentNotifications({root,client:fixture.client,isCurrent:()=>g===generation});
}
async function homework(){clearView();const mount=document.createElement('div');root.replaceChildren(mount);await openHomework({mount,client:fixture.client,staff:false,onBack:home});for(const a of mount.querySelectorAll('a[href^="./vocabulary.html?"]')){const url=new URL(a.href);url.searchParams.set('preview','1');url.searchParams.set('sandbox','1');a.href=url.href;}}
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
    authorised=true;home();
  }catch{root.textContent='Administrator sandbox unavailable. Return to the Hub or contact the administrator.';}
}
root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');
  if(!button||!authorised||busy)return;
  const {action,rewardId}=button.dataset;
  if(action==='sandbox-homework'||action==='homework-centre'){void homework();return;}
  if(action==='back-sandbox-home'){home();return;}
  if(action==='sandbox-reset'){fixture.reset();home();return;}
  if(action==='sandbox-complete'){fixture.complete();home();return;}
  if(action==='sandbox-merit'){fixture.merit();home();return;}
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
