import test from 'node:test';
import assert from 'node:assert/strict';
import {retryAfterSeconds,requestFeedback} from '../src/assessor/student-client.js';
import {validateFormativeAssessment,renderExamTask} from '../src/writing/teacher-workspace.js';
import {createWritingSandbox} from '../src/admin/writing-workflow-sandbox.js';
test('Retry-After delta, server date and JSON are reconciled conservatively',()=>{
 assert.equal(retryAfterSeconds(new Response('',{headers:{'Retry-After':'17'}}),{retryAfterSeconds:20}),20);
 assert.equal(retryAfterSeconds(new Response('',{headers:{'Retry-After':'Wed, 30 Dec 2026 10:01:00 GMT',Date:'Wed, 30 Dec 2026 10:00:00 GMT'}}),{},0),60);
 assert.equal(retryAfterSeconds(new Response('',{headers:{'Retry-After':'invalid'}}),{}),0);
});
test('HTTP 429 without a Worker body still preserves retry information',async()=>{
 await assert.rejects(requestFeedback({auth:{getSession:async()=>({data:{session:{access_token:'synthetic'}}})}},{app:'email',task:'Write an informal email.',response:'Synthetic answer.',privacyNoticeAccepted:true},{fetcher:async()=>new Response('',{status:429,headers:{'Retry-After':'12'}})}),err=>err.code==='rate_unknown'&&err.retryAfterSeconds===12);
});
test('manual marking requires two integer marks and complete feedback; total derived',()=>{
 const valid={content:5,language:7,strengths:'Clear.',priorities:'Detail.',nextSteps:'Add an example.'};
 assert.equal(validateFormativeAssessment(valid).total,12);
 for(const edit of [{content:null},{language:10},{content:2.5},{priorities:''}])assert.throws(()=>validateFormativeAssessment({...valid,...edit}));
 assert.equal(validateFormativeAssessment({...valid,content:0,language:0}).total,0);
});
test('synthetic feedback is scoped to learner and hidden until release',async()=>{
 const f=createWritingSandbox();const assessment={content:5,language:7,total:12,released:false};
 await f.assessment.save('sample-email-1',assessment);
 assert.deepEqual(f.feedbackFor(f.students[0].id),[]);
 await f.assessment.save('sample-email-1',{...assessment,released:true});
 assert.equal(f.feedbackFor(f.students[0].id).length,1);assert.deepEqual(f.feedbackFor(f.students[1].id),[]);
 await assert.rejects(f.assessment.save('real-or-unknown-id',assessment));
});

test('exam task layout separates instructions, three content points and word limit',()=>{
 const task='You and some classmates have started a new club at school. Write an email to a friend who attends another school about it. In your email, you must: describe what the club does; explain why you wanted to start it; suggest how your friend could start a similar club. Write between 120 and 160 words.';
 // Existing prompts may include a comma after the genre.
 const html=renderExamTask(task,'email_writing');
 assert.equal((html.match(/<li>/g)||[]).length,3);
 assert.match(html,/<strong>Write an email/);
 assert.match(html,/<strong>Write between 120 and 160 words/);
 assert.match(html,/6 marks.*9 marks/);
});
test('unrecognised task remains escaped and complete',()=>{
 assert.equal(renderExamTask('<script>custom task</script>','essay_writing'),'<div class="wa-original-task">&lt;script&gt;custom task&lt;/script&gt;</div>');
});
