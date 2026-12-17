// One existing assignment contract, three studio entry routes. No practice, feedback,
// autosave or tracking is initialised on an assigned first-response route.
import {WRITING_RETENTION_UI_ENABLED} from '../writing/retention.js';
import {getSupabaseClient} from '../supabase.js';
import {getCurrentProfile} from '../auth.js';
import {mountAssignedWriting,writingStudioHref} from './writing.js';
export const hasStudioHomework=(search=globalThis.location.search)=>new URLSearchParams(search).has('homework');
export async function openStudioHomework(host, appKey, {search=globalThis.location.search,enabled=WRITING_RETENTION_UI_ENABLED,clientFactory=getSupabaseClient,profileLoader=getCurrentProfile,onBack=()=>globalThis.location.replace('./?view=homework')}={}){
 const doc=host.ownerDocument;
 for(const file of ['theme.css','styles.css','homework.css'])if(!Array.from(doc.querySelectorAll('link[rel=stylesheet]')).some(el=>el.getAttribute('href')===file)){const link=doc.createElement('link');link.rel='stylesheet';link.href=file;doc.head.append(link);}
 const page=doc.createElement('main');page.className='hw-centre hw-centre--learner';host.replaceChildren(page);
 let revoked=false;
 function unavailable(){if(revoked)return;page.replaceChildren();const heading=doc.createElement('h1');heading.textContent='Writing homework unavailable';const p=doc.createElement('p');p.setAttribute('role','alert');p.textContent='This assignment is unavailable. Return to My Homework or contact your teacher.';const back=doc.createElement('button');back.type='button';back.className='button button--primary';back.textContent='My Homework';back.onclick=onBack;page.append(heading,p,back);}
 const params=new URLSearchParams(search),id=params.get('homework');
 try{
  if(!enabled||params.getAll('homework').length!==1)throw Error('Disabled or invalid assignment');
  writingStudioHref(appKey,id);
  const client=await clientFactory(),profile=await profileLoader(client);
  if(profile.role!=='student'||profile.active!==true||profile.must_change_password!==false)throw Error('Not authorised');
  client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'||event==='USER_DELETED'){revoked=true;page.replaceChildren();globalThis.location.replace('./');}});
  if(revoked)return;
  await mountAssignedWriting(page,{client,id,onBack,enabled,expectedApp:appKey});
  if(revoked)page.replaceChildren();
 }catch{unavailable();}
}
