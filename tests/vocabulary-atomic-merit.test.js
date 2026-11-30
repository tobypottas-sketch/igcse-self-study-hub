import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateAtomicMeritInputs,isAtomicMeritAwardEligible,wasAtomicMeritAlreadyRecorded} from '../src/vocabulary/merit-atomic-evaluation.js';
import {saveVocabularyMerits} from '../src/vocabulary/merit-awards.js';
import {readFile} from 'node:fs/promises';

const student='00000000-0000-0000-0000-000000000003';
const stages=['recognise','match','apply'];
const missions=stages.map((stage,i)=>({
 student_id:student,unit_number:4,pathway_id:'meaning',
 pathway_stage:stage,set_number:1,mission_kind:'pathway',
 outcome:'pass',completed_at:new Date(Date.UTC(2026,10,30,1,i)).toISOString()
}));
const payload=()=>({
 proof:'a'.repeat(64),students:[{id:student,display_name:'Synthetic learner'}],
 missions,mastery:[],awards:[],adaptiveCompletions:[],setMembers:[],
 catalogue:{occurrences:[],items:[],contexts:[],activities:[]}
});

test('atomic server evidence counts actual mission passes without manufacturing stage records',()=>{
 const result=evaluateAtomicMeritInputs(payload(),student);
 assert.equal(result.student.passedMissions,3);
 assert.equal(result.student.completedPathways,0);
 assert.deepEqual(result.student.pendingNumbers,[1]);
 assert.equal(isAtomicMeritAwardEligible(result,1),true);
 assert.equal(isAtomicMeritAwardEligible(result,2),false);
});

test('wrong learner, absent proof, incomplete input and incorrect merit numbers fail closed',()=>{
 assert.throws(()=>evaluateAtomicMeritInputs(payload(),'different'),/scope mismatch/);
 assert.throws(()=>evaluateAtomicMeritInputs({...payload(),proof:'bad'},student),/proof/);
 const broken=payload();delete broken.setMembers;
 assert.throws(()=>evaluateAtomicMeritInputs(broken,student),/evidence/);
 const result=evaluateAtomicMeritInputs(payload(),student);
 assert.equal(isAtomicMeritAwardEligible(result,1.5),false);
 assert.equal(isAtomicMeritAwardEligible(result,1001),false);
});

test('stale or substituted adaptive membership is excluded from reward eligibility',()=>{
 const data=payload();
 data.adaptiveCompletions=[{
   student_id:student,unit_number:4,pathway_id:'meaning',set_number:1,
   route_version:1,classification:'verified_accelerated',
   membership_snapshot:Array.from({length:10},(_,i)=>'original_'+i)
 }];
 data.setMembers=Array.from({length:10},(_,i)=>({
   unit_number:4,pathway_id:'meaning',set_number:1,
   occurrence_id:i===9?'substitute':'original_'+i
 }));
 const result=evaluateAtomicMeritInputs(data,student);
 assert.equal(result.adaptiveCompletionCount,0);
 assert.equal(result.student.passedMissions,3);
});

test('teacher award client uses server-only confirmation and never upserts awards',async()=>{
 const calls=[];
 const client={functions:{invoke:async(name,{body})=>{
   calls.push({name,body});return {data:{ok:true,recorded:[1,2]},error:null};
 }},from(){throw Error('Unsafe direct database mutation');}};
 await saveVocabularyMerits(client,'teacher',student,[2,1,1]);
 assert.deepEqual(calls,[{name:'vocabulary-merit-atomic',body:{studentId:student,meritNumbers:[1,2]}}]);
});

test('server errors, partial confirmations and eligibility changes refuse local success',async()=>{
 const make=data=>({functions:{invoke:async()=>({data,error:null})},
   from(){throw Error('Direct award is forbidden');}});
 await assert.rejects(saveVocabularyMerits(make({ok:true,recorded:[1]}),
   'teacher',student,[1,2]),/eligibility changed/);
 await assert.rejects(saveVocabularyMerits(make({error:'Eligibility changed'}),
   'teacher',student,[1]),/Eligibility changed/);
 await assert.rejects(saveVocabularyMerits({functions:{invoke:async()=>({
   data:null,error:new Error('unavailable')})}},'teacher',student,[1]),/Secure merit/);
});

test('candidate migration restricts direct writes and rechecks database proof in a transaction',async()=>{
 const sql=await readFile(new URL('../supabase/migrations/20261129218000_vocabulary_atomic_merit_confirm.sql',import.meta.url),'utf8');
 const cutover=await readFile(new URL('../supabase/operations/vocabulary-atomic-merit-cutover.sql',import.meta.url),'utf8');
 assert.doesNotMatch(sql,/revoke insert on public\.vocabulary_merit_awards from authenticated/);
 assert.match(cutover,/revoke insert on public\.vocabulary_merit_awards from authenticated/);
 assert.match(sql,/pg_try_advisory_xact_lock/);
 assert.match(sql,/Merit confirmation is already in progress/);
 assert.match(sql,/share mode nowait/);
 assert.match(sql,/v_current is distinct from p_proof/);
 assert.match(sql,/auth\.role\(\)/);
});

test('already committed merit retry is recognised without crediting another learner or a gap',()=>{
 const inputs={awards:[{student_id:student,merit_number:1},{student_id:'other',merit_number:2}]};
 assert.equal(wasAtomicMeritAlreadyRecorded(inputs,student,1),true);
 assert.equal(wasAtomicMeritAlreadyRecorded(inputs,student,2),false);
 assert.equal(wasAtomicMeritAlreadyRecorded(inputs,'other',1),false);
 assert.equal(wasAtomicMeritAlreadyRecorded(inputs,student,1.5),false);
});

test('large teacher merit backlog is processed in bounded server-confirmed batches',async()=>{
 const batches=[];
 const client={
   from(){throw Error('Legacy upsert forbidden');},
   functions:{invoke:async(_endpoint,{body})=>{
     batches.push(body.meritNumbers);
     return {data:{ok:true,recorded:body.meritNumbers},error:null};
   }}
 };
 await saveVocabularyMerits(client,'teacher',student,Array.from({length:23},(_,i)=>23-i));
 assert.deepEqual(batches,[
   Array.from({length:10},(_,i)=>i+1),
   Array.from({length:10},(_,i)=>i+11),
   [21,22,23]
 ]);
});

test('partial batch failure fails closed; teacher can safely retry server-recorded history',async()=>{
 const recorded=new Set();let calls=0;
 const client={functions:{invoke:async(_endpoint,{body})=>{
   calls++;
   if(calls===2)return {data:{ok:false,error:'Merit eligibility changed',recorded:[]},error:null};
   for(const n of body.meritNumbers)recorded.add(n);
   return {data:{ok:true,recorded:body.meritNumbers},error:null};
 }}};
 const request=Array.from({length:12},(_,i)=>i+1);
 await assert.rejects(saveVocabularyMerits(client,'teacher',student,request),/eligibility changed/);
 assert.equal(recorded.size,10);
 await saveVocabularyMerits(client,'teacher',student,request);
 assert.equal(recorded.size,12);
});
