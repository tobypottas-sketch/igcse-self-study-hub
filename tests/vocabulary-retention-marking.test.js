import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {buildRetentionRecall,markRetentionRecall} from '../supabase/functions/_shared/vocabulary-retention-marking.js';
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
const occurrence={active:true,status:'live',occurrence_id:'o1',sense_id:'s1',vocabulary_id:'v1'};
const item={vocabulary_id:'v1',term:'sustainable',senses:[{senseId:'s1',meaning:'Able to continue without exhausting resources.'}]};
const attemptContext={firstAttempt:true,supportLevel:'none',retryUsed:false,recovery:false};
async function fixture(){
 const {privateMaterial:material,publicPrompt}=await buildRetentionRecall({occurrence,item});
 const assignment={reviewId:'r1',occurrenceId:material.occurrenceId,contentId:material.contentId,contentVersion:1};
 return {assignment,material,publicPrompt,rawAnswer:'Sustainable.',attemptContext};
}
test('public prompt contains no answer or private material',async()=>{
 const f=await fixture();assert.deepEqual(Object.keys(f.publicPrompt).sort(),['prompt','questionType']);
 assert.ok(!JSON.stringify(f.publicPrompt).includes(item.term));
});
test('live sense binding and prompt leak rejection',async()=>{
 for(const [o,i] of [[{...occurrence,active:false},item],[{...occurrence,sense_id:'missing'},item],[occurrence,{...item,senses:[{senseId:'s1',meaning:'Something sustainable'}]}]])
 assert.equal(await buildRetentionRecall({occurrence:o,item:i}),null);
});
test('authoritative normalization and incorrect answer',async()=>{
 const f=await fixture();assert.equal((await markRetentionRecall(f)).correct,true);
 assert.equal((await markRetentionRecall({...f,rawAnswer:'sustain'})).correct,false);
});
test('content drift changes identity and fails settlement',async()=>{
 const f=await fixture();const changed=await buildRetentionRecall({occurrence,item:{...item,term:'renewable'}});
 await assert.rejects(markRetentionRecall({...f,material:changed.privateMaterial}),/CONTENT_CHANGED/);
});
test('assisted and repeated responses cannot become independent evidence',async()=>{
 const f=await fixture();
 for(const p of [{supportLevel:'light'},{retryUsed:true},{firstAttempt:false},{recovery:true}])
 await assert.rejects(markRetentionRecall({...f,attemptContext:{...attemptContext,...p}}),/FIRST_RESPONSE_REQUIRED/);
});
test('fingerprint stable for identical replay and changes for altered answer',async()=>{
 const f=await fixture();const a=await markRetentionRecall(f),b=await markRetentionRecall(f),c=await markRetentionRecall({...f,rawAnswer:'wrong'});
 assert.equal(a.responseFingerprint,b.responseFingerprint);assert.notEqual(a.responseFingerprint,c.responseFingerprint);
});
