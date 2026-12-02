import {getSupabaseClient} from '../supabase.js';
import {getCurrentProfile} from '../auth.js';
import {renderSandboxShop} from '../vocabulary/rewards-sandbox-view.js?v=compact-categories-v1';
const root=document.getElementById('vocabularyApp');
let client,shop,category='themes',ownership='all',busy=false;
function draw(message=''){
  renderSandboxShop(root,shop,{category,ownership,busy,message,studentName:'TEST STUDENT'});
  root.querySelector('[data-action="back-sandbox-home"]')?.remove();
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
    if(profile.role!=='admin'||profile.must_change_password!==false)throw Error('Access denied');
    shop=await invoke('status');draw();
  }catch{root.textContent='Administrator sandbox unavailable. Return to the Hub or contact the administrator.';}
}
root.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');
  if(!button||!shop||busy)return;
  const {action,rewardId}=button.dataset;
  if(action==='sandbox-filter'){category=button.dataset.category??button.dataset.shopCategory;ownership=button.dataset.ownership??'all';draw();return;}
  if(action==='sandbox-preview-effect'){
    const stage=button.closest('article')?.querySelector('.vocab-effect-demo-stage');
    if(stage){stage.hidden=!stage.hidden;button.setAttribute('aria-pressed',String(!stage.hidden));}
    return;
  }
  const op={'sandbox-buy':'buy','sandbox-equip':'equip','sandbox-unequip':'unequip'}[action];
  if(!op)return;
  busy=true;draw();
  let message='';
  try{shop=await invoke(op,op==='unequip'?{category:button.dataset.category}:{rewardId});message='Sandbox collection updated.';}
  catch{message='Unable to update sandbox collection. Please retry.';}
  finally{busy=false;draw(message);}
});
start();
