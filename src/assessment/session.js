// Browser-side assessment state. The server owns identity, timing and marks.
// Journal stores only the current student's unsent responses and request receipt.
export function createAssessmentJournal(storage,actorId,sessionId){
 if(!actorId||!sessionId)throw Error('Account and session required');
 const key='supervised-assessment-v1:'+actorId+':'+sessionId;
 return {read:()=>JSON.parse(storage.getItem(key)??'null'),write:v=>storage.setItem(key,JSON.stringify(v)),clear:()=>storage.removeItem(key)};
}
export function createAssessmentSession({sessionId,invoke,journal,makeId=()=>crypto.randomUUID(),clock=()=>Date.now()}){
 let status=null,pending={},requestId=null,offset=0,err=null,queue=Promise.resolve();
 try{const j=journal?.read();if(j?.sessionId===sessionId){
  pending=Object.fromEntries(Object.entries(j.pending??{}).filter(([id,r])=>typeof id==='string'&&Number.isSafeInteger(r?.revision)&&r.revision>0&&typeof r.answer==='string'&&r.answer.length<=500));
  requestId=typeof j.requestId==='string'?j.requestId:null;
 }}catch{}
 const persist=()=>{try{journal?.write({sessionId,pending,requestId});}catch{}};
 const serial=fn=>{const next=queue.then(fn,fn);queue=next.catch(()=>{});return next;};
 function accept(snapshot){
  if(snapshot?.id!==sessionId||!['ready','live','closed','released'].includes(snapshot.state)||!Number.isFinite(Date.parse(snapshot.serverTime)))throw Error('Invalid snapshot');
  status=snapshot;offset=Date.parse(snapshot.serverTime)-clock();
  if(snapshot.submitted||['closed','released'].includes(snapshot.state)){pending={};requestId=null;try{journal?.clear();}catch{}}
  else if(Array.isArray(snapshot.questions)){
   const allowed=new Set(snapshot.questions.map(q=>q.id));
   for(const id of Object.keys(pending))if(!allowed.has(id))delete pending[id];
   for(const saved of snapshot.answers??[])if(pending[saved.id]?.revision<=saved.revision)delete pending[saved.id];
   persist();
  }
 }
 async function refresh(start=false){return serial(async()=>{
  try{accept(await invoke({action:start?'start':'status',sessionId}));err=null;return true;}
  catch{err='Connection unavailable. Your saved responses remain protected.';return false;}
 });}
 function view(){
  const server=Object.fromEntries((status?.answers??[]).map(a=>[a.id,a]));
  const answers=Object.fromEntries(Object.entries({...server,...pending}).map(([id,a])=>[id,a.answer]));
  return {status,answers,unsynced:Object.keys(pending).length,error:err,remaining:status?.deadlineAt?Math.max(0,Math.ceil((Date.parse(status.deadlineAt)-clock()-offset)/1000)):null};
 }
 function edit(id,answer){
  if(status?.state!=='live'||status?.submitted||view().remaining<=0||requestId||!status.questions?.some(q=>q.id===id)||typeof answer!=='string'||answer.length>500)return false;
  const current=pending[id]??status.answers?.find(a=>a.id===id);
  pending[id]={answer,revision:(current?.revision??0)+1};persist();return true;
 }
 async function flushInternal(){
  if(status?.state!=='live'||status?.submitted)return false;
  for(const [id,snapshot] of Object.entries(pending)){
   const receipt=await invoke({action:'save',sessionId,itemId:id,...snapshot});
   if(receipt?.saved!==true||receipt.revision!==snapshot.revision)throw Error('Unconfirmed response');
   const answers=(status.answers??[]).filter(a=>a.id!==id);answers.push({id,...snapshot});status={...status,answers};
   if(pending[id]?.revision===snapshot.revision)delete pending[id];persist();
  }
  return Object.keys(pending).length===0;
 }
 function flush(){return serial(async()=>{try{const ok=await flushInternal();err=null;return ok;}catch{err='Some answers are not yet confirmed. Reconnect and retry.';return false;}});}
 function submit(){return serial(async()=>{
  try{
   if(status?.submitted)return true;
   if(status?.state!=='live')return false;
   if(!requestId){requestId=makeId();persist();}
   if(!await flushInternal())return false;
   const receipt=await invoke({action:'submit',sessionId,requestId});
   if(receipt?.submitted!==true)throw Error('No receipt');
   status={...status,submitted:true,questions:null,answers:null};pending={};requestId=null;try{journal?.clear();}catch{}
   err=null;return true;
  }catch{err='Submission not confirmed. Retry the same submission when connected.';return false;}
 });}
 // Advisory events are best-effort, never queued ahead of saved responses.
 async function advisory(kind){
  if(status?.state!=='live'||!status.started||status.submitted||!['hidden','blur','paste','heartbeat'].includes(kind))return false;
  try{return await invoke({action:'event',sessionId,kind,requestId:makeId()})===true;}catch{return false;}
 }
 return {view,refresh,edit,flush,submit,advisory};
}
