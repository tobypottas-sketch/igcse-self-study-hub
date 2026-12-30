// The receipt is not a new AI call or persistent store. Sign only the verified returned student view.
const enc=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async value=>hex(await crypto.subtle.digest('SHA-256',enc.encode(value)));
const apps={email:'email_writing',review:'review_writing',essay:'essay_writing'};
export async function issueWritingReceipt({studentId,app,task,response,feedback},secret,now=new Date()){
 if(typeof secret!=='string'||secret.length<32||!apps[app]||typeof task!=='string'||typeof response!=='string'||!feedback||typeof feedback.partial!=='boolean')throw new Error('INVALID_RECEIPT_INPUT');
 const scores=feedback.scores;
 const complete=!feedback.partial&&Number.isInteger(scores?.content)&&scores.content>=0&&scores.content<=6&&Number.isInteger(scores?.language)&&scores.language>=0&&scores.language<=9&&scores.total===scores.content+scores.language;
 const body=JSON.stringify({version:1,studentId,appKey:apps[app],taskDigest:await digest(task),responseDigest:await digest(response),status:complete?'assessed':'partial',
  assessedAt:now.toISOString(),expiresAt:new Date(+now+86400000).toISOString(),rubricVersion:'Cambridge IGCSE ESL 0511/11 May-June 2024',
  model:'@cf/meta/llama-3.3-70b-instruct-fp8-fast',promptVersion:'staff-assessment.js:c2bd4e4079c21bf8c903bbf9396ac335cf62c75bd',
  feedback:{...feedback,scores:complete?scores:null}});
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return {body,mac:hex(await crypto.subtle.sign('HMAC',key,enc.encode(body)))};
}
