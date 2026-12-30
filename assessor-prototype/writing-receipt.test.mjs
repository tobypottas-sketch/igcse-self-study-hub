import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import {issueWritingReceipt} from './writing-receipt.js';
const secret='synthetic-only-secret-for-hmac-test-123456789';
const base={studentId:'synthetic',app:'email',task:'Prompt\n',response:'Response\n\n2nd paragraph ',feedback:{partial:false,scores:{content:0,language:0,total:0},strengths:[],improvements:[]}};
test('receipt signs exact UTF-8 bytes, identity and valid zero marks',async()=>{
 const r=await issueWritingReceipt(base,secret,new Date('2026-12-16T04:00:00Z'));
 assert.equal(r.mac,createHmac('sha256',secret).update(r.body).digest('hex'));
 const c=JSON.parse(r.body);assert.equal(c.studentId,'synthetic');assert.equal(c.appKey,'email_writing');
 assert.equal(c.responseDigest,createHash('sha256').update(base.response).digest('hex'));assert.equal(c.taskDigest,createHash('sha256').update(base.task).digest('hex'));
 assert.equal(c.feedback.scores.total,0);assert.equal(c.status,'assessed');
 const edited=await issueWritingReceipt({...base,response:base.response.trim()},secret,new Date('2026-12-16T04:00:00Z'));assert.notEqual(edited.mac,r.mac);
});
test('partial or invalid score becomes null, never zero',async()=>{
 for(const feedback of [{...base.feedback,partial:true},{...base.feedback,scores:{content:7,language:1,total:8}}]){const c=JSON.parse((await issueWritingReceipt({...base,feedback},secret)).body);assert.equal(c.status,'partial');assert.equal(c.feedback.scores,null);}
});
test('missing secret and unknown app fail closed',async()=>{await assert.rejects(issueWritingReceipt(base,''));await assert.rejects(issueWritingReceipt({...base,app:'unknown'},secret));});
