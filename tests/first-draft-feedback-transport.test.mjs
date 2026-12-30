import test from 'node:test';
import assert from 'node:assert/strict';
import {requestCapturedFeedback,requestFeedback} from '../src/assessor/student-client.js';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const evidence={appKey:'email_writing',task:'Write to a fictional friend.',response:'A fictional response.',privacyNoticeAccepted:true,captureId:id(1),sessionId:id(2),assignmentId:id(3),taskId:'task_a',taskVersion:1};
const client={auth:{getSession:async()=>({data:{session:{access_token:'synthetic-test-token'}}})}};
test('captured feedback transport is off by default and never fetches without complete proof',async()=>{
 let calls=0;const fetcher=async()=>{calls++;throw Error('Unexpected request');};
 await assert.rejects(requestCapturedFeedback(client,evidence,{fetcher}),/not available/);
 await assert.rejects(requestCapturedFeedback(client,{...evidence,captureId:null},{enabled:true,fetcher}),/Write something first/);
 await assert.rejects(requestFeedback(client,{app:'email',task:evidence.task,response:evidence.response,privacyNoticeAccepted:true,captureId:evidence.captureId},{fetcher}),/Write something first/);
 assert.equal(calls,0);
});
test('only explicit synthetic opt-in sends the exact proof and text to the existing Worker transport',async()=>{
 for(const appKey of ['email_writing','review_writing','essay_writing']){
  const input={...evidence,appKey};let seen;
  const fetcher=async(url,options)=>{seen={url,options,body:JSON.parse(options.body)};return new Response(JSON.stringify({feedback:{partial:true,strengths:[],improvements:[]}}),{status:200});};
  const result=await requestCapturedFeedback(client,input,{enabled:true,fetcher});assert.equal(result.partial,true);
  const {appKey:ignored,...expected}=input;assert.deepEqual(seen.body,{...expected,app:appKey.split('_')[0]});assert.equal(seen.options.credentials,'omit');assert.equal(seen.options.redirect,'error');assert.equal(seen.options.cache,'no-store');assert.equal(seen.options.headers.Authorization,'Bearer synthetic-test-token');
 }
});
