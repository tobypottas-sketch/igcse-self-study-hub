// Pilot client contract. Never fall back to sample data or local marking.
// Not mounted in production. Server endpoint and grants remain release gates.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function createDailyReviewSession({invoke,newId=()=>crypto.randomUUID(),journal=null}){
 if(typeof invoke!=='function')throw new TypeError('Review transport required');
 let questions=[],index=0,results=[],pending=null,busy=false,phase='idle',error=null;
 const validQuestions=q=>Array.isArray(q)&&q.length<=10&&new Set(q.map(x=>x?.reviewId)).size===q.length&&q.every(x=>uuid(x?.reviewId)&&typeof x.prompt==='string'&&x.prompt.trim()&&x.questionType==='type_word_from_definition'&&Object.keys(x).sort().join(',')==='prompt,questionType,reviewId');
 const validResult=(r,id)=>r?.reviewId===id&&typeof r.correct==='boolean'&&['independent_success','reinforcement','review_failure'].includes(r.outcome)&&(r.outcome==='review_failure')!==r.correct&&typeof r.correctWord==='string'&&!!r.correctWord.trim();
 // Optional, caller-scoped tab journal. It is never trusted for server marking.
 // Persist before sending: a refresh after commit can replay the exact request.
 function persist(){try{journal?.write({questions,index,results,pending,phase});}catch{/* current session still works */}}
 function restore(){
  try{
   const j=journal?.read();
   if(!j||!validQuestions(j.questions)||!Number.isInteger(j.index)||j.index<0||j.index>j.questions.length||!Array.isArray(j.results)||!['question','feedback','complete','empty'].includes(j.phase))return;
   const n=j.index+(j.phase==='feedback'?1:0);
   if(j.results.length!==n||!j.results.every((r,i)=>validResult(r,j.questions[i]?.reviewId)))return;
   if((j.phase==='complete')!==(j.questions.length>0&&j.index===j.questions.length)|| (j.phase==='empty')!==(j.questions.length===0))return;
   if(j.pending&&(j.phase!=='question'||j.pending.action!=='respond'||j.pending.reviewId!==j.questions[j.index]?.reviewId||!uuid(j.pending.attemptId)||typeof j.pending.answer!=='string'||!j.pending.answer.trim()||j.pending.answer.length>500||Object.keys(j.pending).sort().join(',')!=='action,answer,attemptId,reviewId'))return;
   ({questions,index,results,pending,phase}=j);
  }catch{/* unavailable or corrupted journal; server remains authoritative */}
 }
 restore();
 function view(){return {phase,total:questions.length,completed:results.length,correct:results.filter(r=>r.correct).length,
  question:questions[index]?{...questions[index]}:null,feedback:phase==='feedback'?{...results.at(-1)}:null,
  busy,error,canRetry:!!pending,reinforcement:results.filter(r=>!r.correct).map(r=>r.correctWord)};}
 async function load(){
  if(busy||phase!=='idle')return false;
  busy=true;error=null;
  try{
   const data=await invoke({action:'queue'});
   if(!validQuestions(data?.questions))throw Error('Invalid review queue');
   questions=data.questions.map(q=>({...q}));phase=questions.length?'question':'empty';persist();return true;
  }catch{error='Daily Review is unavailable. Please try again.';return false;}
  finally{busy=false;}
 }
 async function send(){
  if(busy||!pending)return false;
  busy=true;error=null;
  try{
   const result=await invoke({...pending});
   if(result?.reviewId!==pending.reviewId||typeof result.correct!=='boolean'||
    !['independent_success','reinforcement','review_failure'].includes(result.outcome)||
    (result.outcome==='review_failure')===result.correct)throw Error('Invalid review receipt');
   if(typeof result.correctWord!=='string'||!result.correctWord.trim())throw Error('Invalid corrective feedback');
   results.push({reviewId:result.reviewId,correct:result.correct,outcome:result.outcome,correctWord:result.correctWord});
   pending=null;phase='feedback';persist();return true;
  }catch{error='Your answer could not be confirmed. Retry the same submission.';return false;}
  finally{busy=false;}
 }
 async function submit(answer){
  if(phase!=='question'||busy||pending||typeof answer!=='string'||!answer.trim()||answer.length>500)return false;
  const attemptId=newId();if(!uuid(attemptId))throw Error('Invalid attempt identifier');
  pending={action:'respond',reviewId:questions[index].reviewId,attemptId,answer};persist();
  return send();
 }
 function next(){
  if(phase!=='feedback'||busy)return false;
  index++;phase=index===questions.length?'complete':'question';persist();return true;
 }
 return {view,load,submit,retry:send,next};
}
export function createDailyReviewTransport(client,{sandbox=false}={}){
 return async body=>{
  const {data,error}=await client.functions.invoke(sandbox?'vocabulary-retention-sandbox':'vocabulary-retention-action',{body});
  if(error||!data||data.error)throw Error('Review unavailable');
  return data;
 };
}


// Account- and mode-scoped, tab-local storage; never use localStorage or a shared
// identifier. Caller must clear on sign-out and after a completed session.
export function createDailyReviewJournal(storage,scope){
 if(typeof scope!=='string'||!scope.trim())throw TypeError('Review journal scope required');
 const key='daily-review-v1:'+scope;
 return {read:()=>JSON.parse(storage.getItem(key)??'null'),write:value=>storage.setItem(key,JSON.stringify(value)),clear:()=>storage.removeItem(key)};
}

// Genuine queue always reconciles against the server; the tab journal retains
// only an unresolved first submission, never an authoritative score or queue.
export function createGenuineDailyReviewSession({invoke,journal,newId=()=>crypto.randomUUID()}){
 let day=null,questions=[],results=[],pending=null,feedback=null,busy=false,phase='idle',error=null,invalidated=0;
 const validReceipt=r=>uuid(r?.reviewId)&&typeof r.correct==='boolean'&&r.outcome===(r.correct?'independent_success':'review_failure')&&typeof r.correctWord==='string'&&!!r.correctWord.trim();
 function clear(){pending=null;try{journal?.clear();}catch{}}
 function save(){try{journal?.write({day,pending});}catch{}}
 function view(){return {phase,total:questions.length+results.length,completed:results.length,correct:results.filter(r=>r.correct).length,question:phase==='feedback'?feedback.question:questions[0],feedback:feedback?.receipt,busy,error,canRetry:!!pending,invalidated,reinforcement:results.filter(r=>!r.correct).map(r=>r.correctWord),genuine:true};}
 async function load(){
  if(busy)return false;busy=true;error=null;
  try{
   const d=await invoke({action:'queue'});
   if(!/^\d{4}-\d{2}-\d{2}$/.test(d?.day)||!Array.isArray(d.questions)||!Array.isArray(d.completed)||!Number.isInteger(d.invalidated)||d.invalidated<0||d.questions.length+d.completed.length+d.invalidated!==d.allocated||d.allocated>10||
    !d.questions.every(q=>uuid(q?.reviewId)&&typeof q.prompt==='string'&&q.prompt.trim()&&q.questionType==='type_word_from_definition'&&Object.keys(q).sort().join(',')==='prompt,questionType,reviewId')||
    !d.completed.every(validReceipt)||new Set([...d.questions,...d.completed].map(r=>r.reviewId)).size!==d.questions.length+d.completed.length)throw Error('Invalid genuine queue');
   day=d.day;questions=d.questions.slice();results=d.completed.slice();invalidated=d.invalidated;feedback=null;
   let saved;try{saved=journal?.read();}catch{}
   const p=saved?.pending;
   if(saved?.day===day&&p?.action==='respond'&&uuid(p.reviewId)&&uuid(p.attemptId)&&typeof p.answer==='string'&&p.answer.trim()&&p.answer.length<=500&&questions.some(q=>q.reviewId===p.reviewId)){
    questions.sort((a,b)=>Number(b.reviewId===p.reviewId)-Number(a.reviewId===p.reviewId));pending=p;
   }else clear();
   phase=questions.length?'question':results.length?'complete':'empty';return true;
  }catch{error='Daily Review is unavailable. Please try again.';return false;}
  finally{busy=false;}
 }
 async function retry(){
  if(busy||!pending)return false;busy=true;error=null;
  try{
   const receipt=await invoke({...pending});
   if(!validReceipt(receipt)||receipt.reviewId!==pending.reviewId||questions[0]?.reviewId!==receipt.reviewId)throw Error('Invalid receipt');
   feedback={receipt,question:questions.shift()};results.push(receipt);clear();phase='feedback';return true;
  }catch{error='Your first answer could not be confirmed. Retry the same submission, or return and reopen Daily Review.';return false;}
  finally{busy=false;}
 }
 function submit(answer){
  if(phase!=='question'||busy||pending||typeof answer!=='string'||!answer.trim()||answer.length>500)return false;
  const attemptId=newId();if(!uuid(attemptId))throw Error('Invalid attempt identifier');
  pending={action:'respond',reviewId:questions[0].reviewId,attemptId,answer};save();return retry();
 }
 function next(){if(phase!=='feedback'||busy)return false;feedback=null;phase=questions.length?'question':'complete';return true;}
 return {view,load,submit,retry,next};
}
