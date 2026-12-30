import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTeacherActivityData, studentNumberFromEmail } from '../src/admin/activity-data.js';

function occurrenceQuery() {
  const result = { data:[], error:null };
  const query = {
    select() { return query; },
    eq() { return query; },
    in() { return query; },
    is() { return query; },
    gte() { return query; },
    lte() { return query; },
    lt() { return query; },
    order() { return query; },
    range() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
  };
  return query;
}

test('teacher Activity rows are loaded across Supabase RPC pages', async () => {
  const firstPage = Array.from({ length:1000 }, (_, index) => ({
    record_type:'student',
    payload:{ student_id:`student-${index}`, display_name:`Student ${index}`, class_id:'class-1', class_name:'Class 1' }
  }));
  const secondPage = [{
    record_type:'student',
    payload:{ student_id:'student-1000', display_name:'Student 1000', class_id:'class-1', class_name:'Class 1' }
  }];
  const ranges = [];
  const client = {
    rpc(name) {
      if(name==='read_staff_numbered_merits')return {data:null};
      assert.equal(name, 'teacher_activity_rows');
      return {
        in() { return this; },
        order() { return this; },
        async range(start, end) {
          ranges.push([start, end]);
          return { data:start === 0 ? firstPage : secondPage, error:null };
        }
      };
    },
    from(name) {
      if (name === 'classes') return occurrenceQuery();
      if (name === 'profiles') return { select(columns) {
        assert.equal(columns,'id, school_email');
        return { async in(column, ids) {
          assert.equal(column,'id');
          assert.ok(ids.length <= 100);
          return {data:ids.includes('student-1000') ? [{id:'student-1000',school_email:'0001205@example.com'},{id:'outside-roster',school_email:'9999@example.com'}] : [],error:null};
        }};
      }};
      return occurrenceQuery();
    }
  };

  const dashboard = await loadTeacherActivityData(client, { now:new Date('2026-10-27T12:00:00Z') });

  assert.equal(dashboard.students.length, 1001);
  assert.equal(dashboard.students.find(s=>s.studentId==='student-1000').studentNumber,'1205');
  assert.equal(dashboard.students[0].studentNumber,null);
  assert.equal(dashboard.students.some(s=>Object.hasOwn(s,'school_email')),false);
  assert.deepEqual(ranges, [[0,999],[1000,1999]]);
});

 test('school student number strips leading zeros only and rejects nonnumeric usernames', () => {
  assert.equal(studentNumberFromEmail('0001205@example.com'),'1205');
  assert.equal(studentNumberFromEmail('0009080@example.com'),'9080');
  assert.equal(studentNumberFromEmail('123@example.com'),'123');
  assert.equal(studentNumberFromEmail('teacher12@example.com'),null);
  assert.equal(studentNumberFromEmail(null),null);
});

test('merit-only refresh uses scoped RPC with no activity logs, unit checks or email lookups', async () => {
  const filters = [];
  const client = {
    rpc(name) {
      if(name==='read_staff_numbered_merits')return {data:null};
      assert.equal(name,'teacher_activity_rows');
      return { in(column, values) {
        filters.push([column,values]);
        return { order() { return this; }, async range() { return {data:[{record_type:'student',payload:{student_id:'s1',display_name:'Student',class_id:'c1',class_name:'Class 1'}}],error:null}; } };
      }};
    },
    from(name) {
      if (name === 'classes'||name==='vocabulary_missions') return occurrenceQuery();
      // New verified completion input is one student-scoped, paged RLS view read,
      // never a per-student loop or a request for activity logs.
      assert.ok(['vocabulary_unit_occurrences','vocabulary_verified_adaptive_evidence'].includes(name));
      return occurrenceQuery();
    }
  };
  assert.deepEqual(await loadTeacherActivityData(client,{meritOnly:true}),{students:[],pendingMerits:0});
  assert.deepEqual(filters,[['record_type',['student','vocabulary_global_mastery','vocabulary_unit_mastery','merit_award']]]);
});

test('merit refresh preserves an access denial for the session-revocation handler', async () => {
  const query = occurrenceQuery();
  const denied = {in(){return this;},order(){return this;},async range(){
    return {error:{code:'42501',message:'not authorised'},status:403};
  }};
  await assert.rejects(loadTeacherActivityData({rpc:()=>denied,from:()=>query},{meritOnly:true}),
    {code:'42501',status:403});
});

test('usage is emitted before mastery reads and permission remains server scoped',async()=>{const calls=[];let ready=false;const client={rpc(name){if(name==='read_staff_numbered_merits')return {data:null};assert.equal(name,'teacher_activity_rows');let types;return {in(_column,v){types=v;return this},order(){return this},async range(){calls.push(types);if(types.includes('vocabulary_global_mastery'))assert.equal(ready,true);return {data:types.includes('student')?[{record_type:'student',payload:{student_id:'s1',display_name:'Student',class_id:'c1',class_name:'Class 1'}}]:[],error:null}}}},from(){return occurrenceQuery()}};const snapshot=await loadTeacherActivityData(client,{selectedPeriod:{start:0,end:1000,asOf:999},onUsageReady:partial=>{ready=true;assert.equal(partial.detailsPending,true);assert.equal(partial.students[0].pendingMerits,null);assert.equal(partial.students[0].awardedMerits,0);assert.deepEqual(calls,[['student','unit_check','merit_award']]);}});assert.equal(snapshot.students[0].pendingMerits,0);assert.equal(calls.length,2)});
test('navigation cancellation prevents detailed mastery request',async()=>{let calls=0;const client={rpc(){return {in(){return this},order(){return this},async range(){calls++;return {data:[],error:null}}}},from(){return occurrenceQuery()}};assert.equal(await loadTeacherActivityData(client,{selectedPeriod:{start:0,end:1000,asOf:999},onUsageReady:()=>false}),null);assert.equal(calls,1)});

test('historical qualifying missions appear in merit alerts, already awarded numbers disappear',async()=>{let awarded=false;const student={record_type:'student',payload:{student_id:'s1',display_name:'Fixture',class_id:'c1',class_name:'Class 1'}};const missions=['recognise','match','apply','recognise'].map((stage,i)=>({mission_id:String(i),student_id:'s1',unit_number:4,mission_kind:'pathway',pathway_id:'meaning',pathway_stage:stage,set_number:1,outcome:'pass',completed_at:'2026-11-13T00:00:00Z'}));const client={rpc(){return {in(){return this},order(){return this},async range(){return {data:[student,...(awarded?[{record_type:'merit_award',payload:{student_id:'s1',merit_number:1}}]:[])],error:null}}}},from(name){if(name==='vocabulary_missions')return {select(){return this},in(){return this},order(){return this},async range(){return {data:missions,error:null,count:4}}};return occurrenceQuery()}};let r=await loadTeacherActivityData(client,{meritOnly:true});assert.equal(r.pendingMerits,1);assert.deepEqual(r.students[0].pendingMeritNumbers,[1]);awarded=true;r=await loadTeacherActivityData(client,{meritOnly:true});assert.equal(r.pendingMerits,0)});

test('personal merit feed for a teaching admin restricts roster to assigned classes and counts a student once',async()=>{
 const roster=[['s1','mine'],['s1','mine2'],['s2','other']].map(([student_id,class_id])=>({record_type:'student',payload:{student_id,class_id,display_name:student_id,class_name:class_id}}));
 const missions=['s1','s2'].flatMap(student_id=>['recognise','match','apply'].map((pathway_stage,i)=>({mission_id:student_id+i,student_id,unit_number:4,mission_kind:'pathway',pathway_id:'meaning',pathway_stage,set_number:1,outcome:'pass',completed_at:'2026-11-13T00:00:00Z'})));
 let requested=[];
 const client={rpc(){return {in(){return this},order(){return this},async range(){return {data:roster,error:null}}}},from(name){if(name==='classes')return {select(){return this},eq(){return this},order(){return this},async range(){return {data:[{id:'mine'},{id:'mine2'},{id:'other'}],count:3,error:null}}};if(name==='teacher_classes')return {select(){return this},eq(key,id){assert.equal(key,'teacher_id');assert.equal(id,'admin1');return this},order(){return this},async range(){return {data:[{class_id:'mine'},{class_id:'mine2'}],count:2,error:null}}};if(name==='vocabulary_missions')return {select(){return this},in(key,ids){requested=ids;return this},order(){return this},async range(){const rows=missions.filter(m=>requested.includes(m.student_id));return {data:rows,count:rows.length,error:null}}};return occurrenceQuery()}};
 const result=await loadTeacherActivityData(client,{meritOnly:true,assignedActorId:'admin1'});assert.deepEqual(requested,['s1']);assert.equal(result.assignedClassCount,2);assert.equal(result.pendingMerits,1);assert.deepEqual(result.students.map(s=>s.studentId),['s1']);
 const all=await loadTeacherActivityData(client,{meritOnly:true});assert.equal(all.pendingMerits,2);
});
test('personal feed with no class assignments never falls back to school-wide roster',async()=>{
 const client={rpc(){return {in(){return this},order(){return this},async range(){return {data:[{record_type:'student',payload:{student_id:'s1',class_id:'other'}}],error:null}}}},from(name){if(name==='vocabulary_missions')throw Error('No out-of-scope mission request');return occurrenceQuery()}};
 const result=await loadTeacherActivityData(client,{meritOnly:true,assignedActorId:'admin1'});assert.deepEqual(result,{students:[],pendingMerits:0,assignedClassCount:0});
});

 test('fully populated compact overview makes only two concurrent RPCs and defers mastery',async()=>{
 const s={id:'s1',classId:'c1',className:'Class 1',displayName:'Synthetic',studentNumber:'123'};
 const summary={studentId:s.id,classId:s.classId,sufficient:true,activeDays:1,completedActivities:2,estimatedSeconds:60,lastPractice:'2026-12-01T00:00:00Z',learningAreas:['reading'],activeDateKeys:['2026-12-01'],recentActivity:[],individualUsage:{attempts:2,daily:[],areas:[]}};
 const calls=[];const client={from(){throw Error('Raw table reads must not occur in the compact overview');},async rpc(name){calls.push(name);if(name==='teacher_progress_summary')return {data:{version:1,students:[summary],roster:[s],classes:[{classId:'c1',className:'Class 1'}],vocabUnits:[],lifetimePractice:[{student_id:'s1',last_practice:summary.lastPractice}]}};if(name==='read_staff_numbered_merits')return {data:{students:[{studentId:'s1',awarded:4,pendingNumbers:[5]}]}};if(name==='teacher_progress_last_practice')return {data:[{student_id:'s1',last_practice:summary.lastPractice}]};throw Error(name);}};
 const report=await loadTeacherActivityData(client,{selectedPeriod:{start:0,end:1000,asOf:999},assignedActorId:'teacher',useEvidenceRpc:true,deferMastery:true,onUsageReady:()=>{throw Error('No provisional report needed');}});
 assert.deepEqual(calls.sort(),['read_staff_numbered_merits','teacher_progress_summary']);assert.equal(report.masteryDeferred,true);assert.equal(report.students[0].unitPathways,null);assert.equal(report.students[0].activeDays,1);assert.equal(report.students[0].completedActivities,2);assert.equal(report.students[0].awardedMerits,4);assert.equal(report.pendingMerits,1);
 });
 test('compact overview does not fall back on an authorisation failure',async()=>{
 const client={from(){throw Error('Do not fall back');},async rpc(name){return name==='teacher_progress_summary'?{error:{code:'42501'}}:{data:null};}};
 await assert.rejects(loadTeacherActivityData(client,{selectedPeriod:{start:0,end:1000,asOf:999},useEvidenceRpc:true,deferMastery:true,onUsageReady:()=>{}}),{code:'42501'});
 });

test('individual mastery reads only selected learner and retains lifetime unit checks', async()=>{
 const {loadStudentMasteryDetails}=await import('../src/admin/activity-data.js');
 const calls=[];
 const client={
  rpc(name,args){
   assert.equal(name,'teacher_activity_rows');assert.equal(args.p_assigned_only,true);
   assert.deepEqual(args.p_types,['student','unit_check']);
   return {in(){return this;},eq(key,value){assert.equal(key,'payload->>student_id');assert.equal(value,'a');return this;},order(){return this;},
    async range(){return {data:[{record_type:'student',payload:{student_id:'a',class_id:'c'}},{record_type:'unit_check',payload:{student_id:'a',unit_number:1,form_id:'A',attempt_number:1,score:8,max_score:10,completed_at:'2026-12-01T00:00:00Z'}}],count:2,error:null};}};
  },
  from(table){
   const filters={};const q={select(){return q;},eq(k,v){filters[k]=v;return q;},order(){return q;},async range(){
    calls.push([table,{...filters}]);
    if(table==='vocabulary_missions')return {data:[{student_id:'a',unit_number:1,pathway_id:'meaning',outcome:'passed',completed_at:'2026-12-01T00:00:00Z'}],count:1,error:null};
    return {data:[],count:0,error:null};
   }};return q;
  }
 };
 const result=await loadStudentMasteryDetails(client,{studentId:'a',classId:'c',assignedActorId:'teacher',asOf:Date.parse('2026-12-23')});
 assert.equal(result.unitChecks[0].latestScore,8);
 assert.equal(result.missionHistory[0].completedAt,'2026-12-01T00:00:00Z');
 assert.deepEqual(result.unitPathways,[]);
 for(const [table,filters] of calls.filter(([t])=>['vocabulary_global_mastery','vocabulary_unit_mastery','vocabulary_missions','vocabulary_verified_adaptive_evidence'].includes(t)))assert.equal(filters.student_id,'a',table);
 assert.equal(calls.some(([t])=>['activity_events','classes','profiles'].includes(t)),false);
});

test('individual mastery fails closed when selected class is no longer authorised', async()=>{
 const {loadStudentMasteryDetails}=await import('../src/admin/activity-data.js');
 const client={rpc(){return {in(){return this;},eq(){return this;},order(){return this;},async range(){return {data:[{record_type:'student',payload:{student_id:'a',class_id:'other'}}],count:1};}};},from(){assert.fail('must not request detail without authorised membership');}};
 await assert.rejects(loadStudentMasteryDetails(client,{studentId:'a',classId:'c',assignedActorId:'teacher',asOf:Date.now()}),{code:'42501'});
});
