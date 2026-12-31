import test from 'node:test';
import assert from 'node:assert/strict';
import {assignmentContext,writingTaskArgs,writingHomeworkAvailable} from '../src/homework/writing.js';
const id='22222222-2222-4222-8222-222222222222';
const a={id,module:'writing',writing_app:'review_writing',writing_task:'Review the fictional museum.',writing_task_id:'hw_'+id,writing_task_version:1,students:[{current_eligible:true,active:true}]};
test('ordinary availability uses independent backend status and fails closed',async()=>{
 let calls=[];const client={rpc:async(name)=>{calls.push(name);return {data:true}}};
 assert.equal(await writingHomeworkAvailable(client),true);assert.deepEqual(calls,['homework_formative_writing_status']);
 assert.equal(await writingHomeworkAvailable(client,{enabled:false}),false);assert.equal(calls.length,1);
 assert.equal(await writingHomeworkAvailable({rpc:async()=>({data:false})}),false);
 assert.equal(await writingHomeworkAvailable({rpc:async()=>({error:{message:'missing function'}})}),false);
 assert.equal(await writingHomeworkAvailable(client,{enabled:true}),true);
 assert.equal(await writingHomeworkAvailable({rpc:async()=>({data:true,error:{}})},{enabled:true}),false);
 assert.equal(await writingHomeworkAvailable({rpc:async()=>({data:'true'})},{enabled:true}),false);
});
test('all three types produce exact snapshot and stable identity',()=>{
 for(const app of ['email_writing','review_writing','essay_writing'])assert.deepEqual(writingTaskArgs(app,'  Fictional writing prompt.  ',()=>id),{p_app:app,p_task:'Fictional writing prompt.',p_task_id:'hw_'+id,p_task_version:1});
 assert.throws(()=>writingTaskArgs('unknown','Fictional writing prompt.',()=>id));
 assert.throws(()=>writingTaskArgs('essay_writing','short',()=>id));
});
test('assignment routes reject non-owned, closed, completed, transferred and malformed contexts',()=>{
 assert.deepEqual(assignmentContext([a],id),{appKey:a.writing_app,task:a.writing_task,taskId:a.writing_task_id,taskVersion:1,assignmentId:id});
 for(const row of [{...a,id:'else'},{...a,module:'vocabulary'},{...a,archived_at:'now'},{...a,cancelled_at:'now'},{...a,students:[]},{...a,students:[{current_eligible:true,completed_at:'now'}]},{...a,students:[{current_eligible:false}]},{...a,students:[{current_eligible:true,transferred_at:'now'}]},{...a,writing_task_version:null}])assert.throws(()=>assignmentContext([row],id));
 assert.throws(()=>assignmentContext([],id));assert.throws(()=>assignmentContext([a,a],id));
});
