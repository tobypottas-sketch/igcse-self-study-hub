import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createClient} from '../../src/vendor/supabase-2.117.3.js';
import {createAttemptJournal,createAttemptPersistence} from '../../src/vocabulary/attempt-persistence.js';

const api=process.env.SUPABASE_URL;
assert.equal(api,'http://127.0.0.1:54321');
const endpoint='http://127.0.0.1:'+JSON.parse(process.env.EDGE_PORTS)['vocabulary-attempt-action'];
const admin=createClient(api,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const checked=async promise=>{const result=await promise;assert.ifError(result.error);return result.data;};
async function student(name){
 const email=name+'@synthetic.invalid',password='Synthetic-p0-only-5!';
 const {user}=await checked(admin.auth.admin.createUser({email,password,email_confirm:true}));
 await checked(admin.from('profiles').upsert({id:user.id,school_email:email,display_name:name,role:'student',active:true,must_change_password:false}));
 const client=createClient(api,process.env.SUPABASE_ANON_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const {session}=await checked(client.auth.signInWithPassword({email,password}));
 return {id:user.id,token:session.access_token,client};
}
async function post(student,payload){
 const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+student.token},body:JSON.stringify(payload)});
 return {status:response.status,body:await response.json()};
}
function disk(){
 const map=new Map();return {get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
test('authenticated Tokyo recovery survives a lost real database response, rejects cross-account replay and never duplicates evidence', {timeout:60000},async()=>{
 const a=await student('p0-recovery-a'),b=await student('p0-recovery-b');
 const occurrence=await checked(admin.from('vocabulary_unit_occurrences').select('occurrence_id').eq('unit_number',4).eq('vocabulary_id','vocab_launch').single());
 const payload={attemptId:crypto.randomUUID(),expectedStudentId:a.id,occurrenceId:occurrence.occurrence_id,contentSource:'unit_activity',activityContentId:'u4_writing_precision_launch_b',primaryEvidenceTargetId:'vocab_launch',questionType:'precision_choice',rawAnswer:'launch',pathwayId:'precision_use',pathwayStage:'match',servedPathwayStage:'recognise',supportLevel:'light',recoveredLater:true};
 const invalid=await post(a,{...payload,attemptId:crypto.randomUUID(),rawAnswer:''});assert.equal(invalid.status,400);assert.match(invalid.body.error,/1–500/);
 const wrong=await post(b,payload);assert.equal(wrong.status,403);assert.equal(wrong.body.code,'account_mismatch');
 const storage=disk(),journal=createAttemptJournal(a.id,()=>storage);
 const before=createAttemptPersistence({journal,autoRetries:0,submit:async body=>{const result=await post(a,body);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.correct,true);throw Error('connection lost after commit');}});
 await before.enqueue({payload,localCorrect:true});
 assert.equal(before.blocked,true);assert.equal(journal.read().length,1);
 assert.equal(createAttemptJournal(b.id,()=>storage).read().length,0);
 const restored=createAttemptPersistence({journal,autoRetries:0,submit:async body=>{const result=await post(a,body);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.duplicate,true);return result.body;}});
 assert.equal(await restored.retry(),true);assert.equal(journal.read().length,0);
 const events=await checked(admin.from('activity_events').select('user_id,score').eq('attempt_id',payload.attemptId));
 assert.deepEqual(events,[{user_id:a.id,score:1}]);
});

test('expired still-open Set settles from real server evidence exactly once, with cross-account protection', {timeout:120000},async()=>{
 const a=await student('p0-expired-open'),b=await student('p0-expired-other');
 const started=await checked(a.client.rpc('start_vocabulary_mission',{p_unit_number:4,p_mission_kind:'pathway',p_pathway_id:'meaning',p_pathway_stage:'recognise',p_set_progression:true,p_set_number:1}));
 assert.equal(started.set_number,1);
 const members=await checked(admin.from('vocabulary_set_members').select('occurrence_id').eq('unit_number',4).eq('pathway_id','meaning').eq('set_number',1));
 assert.equal(members.length,10);
 const old=new Date(Date.now()-13*60*60*1000).toISOString(),startTime=new Date(Date.now()-14*60*60*1000).toISOString();
 await checked(admin.from('vocabulary_mission_starts').update({started_at:startTime,last_resumed_at:startTime}).eq('mission_id',started.mission_id));
 for(const member of members){
   const occurrence=await checked(admin.from('vocabulary_unit_occurrences').select('occurrence_id,vocabulary_id,vocabulary_items(term)').eq('occurrence_id',member.occurrence_id).single());
   const attemptId=crypto.randomUUID();
   const result=await post(a,{attemptId,expectedStudentId:a.id,occurrenceId:member.occurrence_id,contentSource:'item',primaryEvidenceTargetId:occurrence.vocabulary_id,questionType:'definition_to_word',rawAnswer:occurrence.vocabulary_items.term,pathwayId:'meaning',pathwayStage:'recognise',servedPathwayStage:'recognise',supportLevel:'none',missionId:started.mission_id,missionSize:10,missionKind:'pathway',practiceFamily:'recommended'});
   assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.correct,true);
   // Fixture-only clock manipulation via the disposable database owner, never a service-role grant.
   assert.match(process.env.DB_URL??'',/@127\.0\.0\.1:54322\/postgres$/);
   assert.match(attemptId,/^[a-f0-9-]{36}$/);
   execFileSync('psql',[process.env.DB_URL,'-v','ON_ERROR_STOP=1','-c',"update public.activity_events set occurred_at='"+old+"' where attempt_id='"+attemptId+"'"],{stdio:'pipe'});
 }
 const args={p_mission_id:started.mission_id};
 const wrong=await b.client.rpc('record_vocabulary_mission_with_sets',args);assert.ok(wrong.error);
 const parallel=await Promise.all([checked(a.client.rpc('record_vocabulary_mission_with_sets',args)),checked(a.client.rpc('record_vocabulary_mission_with_sets',args))]);
 assert.deepEqual(parallel.map(x=>x.duplicate).sort(),[false,true]);assert.ok(parallel.every(x=>x.score===10));
 const repeat=await checked(a.client.rpc('record_vocabulary_mission_with_sets',args));assert.equal(repeat.duplicate,true);
 const rows=await checked(admin.from('vocabulary_missions').select('mission_id,student_id,score').eq('mission_id',started.mission_id));
 assert.deepEqual(rows,[{mission_id:started.mission_id,student_id:a.id,score:10}]);
});
