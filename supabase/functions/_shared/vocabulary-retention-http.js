// Transport candidate, intentionally not registered as a production Edge Function.
import {createDailyReviewService} from './vocabulary-retention-service.js';
import {createRetentionStore} from './vocabulary-retention-store.js';
export function createRetentionHttpHandler({enabled=false,authClient,adminClient,allowedOrigin,clock,sandbox=false,genuine=false}={}){
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
 function reply(status,body,origin){
  const h={...headers};
  if(origin&&origin===allowedOrigin)h['Access-Control-Allow-Origin']=origin;
  return new Response(JSON.stringify(body),{status,headers:h});
 }
 return async request=>{
  const origin=request.headers.get('Origin');
  if(origin&&origin!==allowedOrigin)return reply(403,{error:'ORIGIN_DENIED'},origin);
  if(enabled!==true)return reply(404,{error:'REVIEW_DISABLED'},origin);
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Origin':allowedOrigin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, content-type, apikey, x-client-info'}});
  if(request.method!=='POST')return reply(405,{error:'METHOD_NOT_ALLOWED'},origin);
  const bearer=/^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization')??'');
  if(!bearer)return reply(401,{error:'AUTH_REQUIRED'},origin);
  try{
   const reader=request.body?.getReader();
   if(!reader)return reply(400,{error:'INVALID_REQUEST'},origin);
   let size=0,raw='';const decoder=new TextDecoder('utf-8',{fatal:true});
   while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>4096){await reader.cancel();return reply(413,{error:'PAYLOAD_TOO_LARGE'},origin);}
    raw+=decoder.decode(value,{stream:true});}
   raw+=decoder.decode();
   let body;try{body=JSON.parse(raw);}catch{return reply(400,{error:'INVALID_REQUEST'},origin);}
   if(genuine && !sandbox){
    const {data:auth,error:authError}=await authClient.auth.getUser(bearer[1]);
    const actor=auth?.user?.id;
    if(authError||typeof actor!=='string'||!/^[0-9a-f-]{36}$/i.test(actor))return reply(401,{error:'AUTH_REQUIRED'},origin);
    if(!body||typeof body!=='object'||Array.isArray(body))return reply(400,{error:'INVALID_REQUEST'},origin);
    const keys=Object.keys(body).sort().join(',');
    const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
    let result;
    if(body.action==='queue'&&keys==='action')result=await adminClient.rpc('retention_genuine_queue',{p_student:actor});
    else if(body.action==='respond'&&keys==='action,answer,attemptId,reviewId'&&uuid(body.reviewId)&&uuid(body.attemptId)&&typeof body.answer==='string'&&body.answer.trim()&&body.answer.length<=500)
     result=await adminClient.rpc('retention_genuine_respond',{p_student:actor,p_review:body.reviewId,p_attempt:body.attemptId,p_answer:body.answer});
    else return reply(400,{error:'INVALID_REQUEST'},origin);
    if(result.error)return reply(result.error.code==='42501'?403:503,{error:'REVIEW_UNAVAILABLE'},origin);
    if(result.data?.error)return reply(409,{error:result.data.error},origin);
    return reply(200,result.data,origin);
   }
   const service=createDailyReviewService({enabled:true,clock,
    authenticate:async()=>{const {data,error}=await authClient.auth.getUser(bearer[1]);return error?null:data?.user?.id;},
    store:createRetentionStore(adminClient,{sandbox})});
   const result=await service({authorization:bearer[1],body});
   return reply(result.status,result.body,origin);
  }catch{return reply(503,{error:'REVIEW_UNAVAILABLE'},origin);}
 };
}
