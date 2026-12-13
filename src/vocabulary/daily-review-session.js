// Pilot client contract. Never fall back to sample data or local marking.
// Not mounted in production. Server endpoint and grants remain release gates.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function createDailyReviewSession({invoke,newId=()=>crypto.randomUUID()}){
 if(typeof invoke!=='function')throw new TypeError('Review transport required');
 let questions=[],index=0,results=[],pending=null,busy=false,phase='idle',error=null;
 function view(){return {phase,total:questions.length,completed:results.length,correct:results.filter(r=>r.correct).length,
  question:questions[index]?{...questions[index]}:null,feedback:phase==='feedback'?{...results.at(-1)}:null,
  busy,error,canRetry:!!pending};}
 async function load(){
  if(busy||phase!=='idle')return false;
  busy=true;error=null;
  try{
   const data=await invoke({action:'queue'});
   if(!Array.isArray(data?.questions)||data.questions.length>10||new Set(data.questions.map(q=>q?.reviewId)).size!==data.questions.length||
   data.questions.some(q=>!uuid(q?.reviewId)||typeof q.prompt!=='string'||!q.prompt.trim()||q.questionType!=='type_word_from_definition'||Object.keys(q).sort().join(',')!=='prompt,questionType,reviewId'))throw Error('Invalid review queue');
   questions=data.questions.map(q=>({...q}));phase=questions.length?'question':'empty';return true;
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
   pending=null;phase='feedback';return true;
  }catch{error='Your answer could not be confirmed. Retry the same submission.';return false;}
  finally{busy=false;}
 }
 async function submit(answer){
  if(phase!=='question'||busy||pending||typeof answer!=='string'||!answer.trim()||answer.length>500)return false;
  const attemptId=newId();if(!uuid(attemptId))throw Error('Invalid attempt identifier');
  pending={action:'respond',reviewId:questions[index].reviewId,attemptId,answer};
  return send();
 }
 function next(){
  if(phase!=='feedback'||busy)return false;
  index++;phase=index===questions.length?'complete':'question';return true;
 }
 return {view,load,submit,retry:send,next};
}
export function createDailyReviewTransport(client){
 return async body=>{
  const {data,error}=await client.functions.invoke('vocabulary-retention-action',{body});
  if(error||!data||data.error)throw Error('Review unavailable');
  return data;
 };
}
