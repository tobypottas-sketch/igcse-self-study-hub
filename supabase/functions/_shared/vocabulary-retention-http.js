// Transport candidate, intentionally not registered as a production Edge Function.
import {createDailyReviewService} from './vocabulary-retention-service.js';
import {createRetentionStore} from './vocabulary-retention-store.js';
export function createRetentionHttpHandler({enabled=false,authClient,adminClient,allowedOrigin,clock,sandbox=false}={}){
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
   const service=createDailyReviewService({enabled:true,clock,
    authenticate:async()=>{const {data,error}=await authClient.auth.getUser(bearer[1]);return error?null:data?.user?.id;},
    store:createRetentionStore(adminClient,{sandbox})});
   const result=await service({authorization:bearer[1],body});
   return reply(result.status,result.body,origin);
  }catch{return reply(503,{error:'REVIEW_UNAVAILABLE'},origin);}
 };
}
