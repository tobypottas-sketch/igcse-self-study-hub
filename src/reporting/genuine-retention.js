import {renderRetentionIntelligence} from './retention-intelligence.js';
import {renderRetentionIntervals} from './vocabulary-retention-report.js';
const DAY=86400, bands=[DAY,3*DAY,7*DAY,14*DAY,28*DAY,56*DAY,Infinity];
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const day=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x)/86400000:NaN;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Separate wire contract. Never reinterpret administrator fixtures as genuine.
// Numeric indices are ephemeral render keys only; authoritative source IDs
// and versioned target identity are preserved in the isolated payload.
export function adaptGenuineRetention(raw,classId,authorisedIds=[]){
 const cohort=classId==='cohort';
 const scopeOk=cohort?raw?.scope==='genuine-cohort'&&Array.isArray(raw.classIds)&&authorisedIds.length>=2&&new Set(authorisedIds).size===authorisedIds.length&&authorisedIds.every(uuid)&&raw.classIds.length===authorisedIds.length&&new Set(raw.classIds).size===raw.classIds.length&&raw.classIds.every(id=>authorisedIds.includes(id)):raw?.scope==='genuine-class'&&uuid(classId)&&raw.classId===classId;
 if(raw?.schema!=='retention-genuine-v1'||!scopeOk||typeof raw.className!=='string'||!Number.isFinite(day(raw.asOfDay))||!Array.isArray(raw.learners)||!Array.isArray(raw.records))throw Error('Invalid genuine report');
 const students=[],targets=[],rows=[],learnerIds=new Map(),targetIds=new Map(),recordIds=new Set();
 for(const l of raw.learners){
  if(!uuid(l.id)||learnerIds.has(l.id)||typeof l.name!=='string'||typeof l.eligible!=='boolean')throw Error('Invalid learner');
  const id=students.length+1;learnerIds.set(l.id,id);students.push({learner:id,name:l.name,eligible:l.eligible,sourceId:l.id});
 }
 for(const r of raw.records){
  const offsetDay=day(r.schoolDay)-day(raw.asOfDay);
  if(!uuid(r.id)||recordIds.has(r.id)||!learnerIds.has(r.learner)||!Number.isInteger(offsetDay)||offsetDay< -89||offsetDay>0||typeof r.occurrence!=='string'||typeof r.sense!=='string'||!Number.isInteger(r.version)||r.version<1||typeof r.content!=='string'||!/^[0-9a-f]{64}$/.test(r.content)||typeof r.term!=='string'||!r.term.trim()||!Number.isInteger(r.unit)||!['completed','open','missed','invalidated'].includes(r.state))throw Error('Invalid recall record');
  const completed=r.state==='completed';
  if(completed?(typeof r.correct!=='boolean'||!Number.isFinite(Date.parse(r.reviewedAt))||!(r.gapSeconds===null||Number.isInteger(r.gapSeconds)&&r.gapSeconds>=0)):(r.correct!==null||r.reviewedAt!==null||r.gapSeconds!==null))throw Error('Invalid recall outcome');
  if(!Number.isFinite(Date.parse(r.issuedAt)))throw Error('Invalid issue timestamp');
  recordIds.add(r.id);const key=JSON.stringify([r.occurrence,r.sense,r.content,r.version]);
  if(!targetIds.has(key)){const id=targets.length+1;targetIds.set(key,id);targets.push({target:id,term:r.term,unit:r.unit,occurrence:r.occurrence,sense:r.sense,content:r.content,version:r.version});}
  rows.push({learner:learnerIds.get(r.learner),target:targetIds.get(key),day:offsetDay,offset:Date.parse(completed?r.reviewedAt:r.issuedAt)/1000,correct:r.correct,gap:r.gapSeconds,bucket:r.gapSeconds===null?null:bands.findIndex(b=>r.gapSeconds<b),state:r.state});
 }
 return {d:{genuine:true,scope:raw.scope,className:raw.className,endDay:raw.asOfDay,students,targets},rows};
}
export function mountGenuineRetention(root,{client,classes,isCurrent=()=>true,onBack}){
 let generation=0;
 const selections=[...classes,...(classes.length>1?[{id:'cohort',name:'All authorised pilot classes ('+classes.length+')'}]:[])];
 const selected=classes[0]?.id;
 function drawShell(classId,message){
  root.innerHTML='<section class="sandbox-hub retention-report ri-simplified"><header class="retention-header"><div><button type="button" class="ri-back" data-back>← Back to Hub</button><h1>Vocabulary retention</h1></div></header><label class="ri-control">Class <select aria-label="Class" data-class>'+selections.map(c=>'<option value="'+esc(c.id)+'" '+(c.id===classId?'selected':'')+'>'+esc(c.name)+'</option>').join('')+'</select></label><div data-report aria-live="polite">'+message+'</div></section>';
  root.querySelector('[data-back]').onclick=onBack;
  root.querySelector('[data-class]').onchange=e=>void load(e.target.value);
 }
 async function load(classId){
  const version=++generation;
  if(!selections.some(c=>c.id===classId))return;
  drawShell(classId,'<p>Loading retention evidence…</p>');
  const mount=root.querySelector('[data-report]');
  try{
   const {data,error}=await (classId==='cohort'?client.rpc('retention_genuine_cohort_report'):client.rpc('retention_genuine_class_report',{p_class:classId}));
   if(error)throw Error('Unavailable');
   const {d,rows}=adaptGenuineRetention(data,classId,classes.map(c=>c.id));
   if(!isCurrent()||version!==generation||!mount.isConnected)return;
   renderRetentionIntelligence(mount,d,rows,{onBack,renderIntervals:renderRetentionIntervals,embedded:true});
  }catch{
   if(isCurrent()&&version===generation&&mount.isConnected)mount.innerHTML='<p role="alert">Retention evidence is unavailable. No attainment has been inferred.</p><button type="button" class="button" data-retry>Try again</button>';
   mount.querySelector('[data-retry]')?.addEventListener('click',()=>void load(classId));
  }
 }
 if(selected)void load(selected);
 else drawShell(null,'<p>No authorised pilot class.</p>');
 return ()=>{generation++;};
}
