import assert from 'node:assert/strict';
import test from 'node:test';
import { protectedMeritOpening } from '../src/vocabulary/merit-recalibration.js';
import { buildMeritStatus } from '../src/vocabulary/merits.js';

test('numbered awards and legacy pending entitlements are preserved independently of the new cap',()=>{
  const opening=protectedMeritOpening({
    pendingNumbers:[5,6,7,8],
    passedMissions:40,
    equivalentAchievementCredits:0
  },[1,2,3,4]);
  assert.deepEqual(opening.protectedNumbers,[5,6,7,8]);
  assert.equal(opening.awardedNumbers.length,4);
  assert.equal(opening.highWater,8);
  assert.equal(opening.progressFifteenths,6);
});

test('fractional credit is exact before and after the introductory milestone',()=>{
  for(const [passed,expected] of [[0,0],[1,5],[2,10],[3,0],[4,3],[7,12],[8,0]]) {
    assert.equal(protectedMeritOpening({
      pendingNumbers:[],passedMissions:passed,equivalentAchievementCredits:0
    },[]).progressFifteenths,expected);
  }
});

test('gaps in award history are preserved and mismatched pending numbers fail closed',()=>{
  const status={pendingNumbers:[5],passedMissions:23,equivalentAchievementCredits:0};
  assert.deepEqual(protectedMeritOpening(status,[1,4]).awardedNumbers,[1,4]);
  assert.throws(()=>protectedMeritOpening(status,[1,3]),/does not reconcile/);
});

test('opening evaluates deduplicated legacy mission progress through the existing calculation',()=>{
  const missions=Array.from({length:6},(_,i)=>({
    student_id:'sample',unit_number:1,pathway_id:'meaning',pathway_stage:'mastery',
    set_number:i+1,outcome:'pass',mission_kind:'pathway',completed_at:'2026-12-01T00:00:00Z'
  }));
  const [r]=buildMeritStatus({students:[{id:'sample'}],missions:[...missions,missions[0]]});
  assert.deepEqual(protectedMeritOpening(r,[]),{
    awardedNumbers:[],protectedNumbers:[1],highWater:1,progressFifteenths:9
  });
});

test('authoritative balances show pending, awarded, carry-over and rollback clearly',async()=>{
  const {numberedStudentMeritCopy,numberedMeritAlerts}=await import('../src/vocabulary/merits.js');
  const student={studentId:'s',displayName:'Example',className:'Class',awarded:16,
    pendingNumbers:[17,18,19,20,21,22,23],creditFifteenths:9,earnedToday:0,mode:'active'};
  assert.match(numberedStudentMeritCopy(student).copy,/16 awarded · 7 awaiting teacher approval.*2 more eligible mastered sets/);
  assert.match(numberedStudentMeritCopy({...student,earnedToday:2}).copy,/Daily limit reached.*carry forward/);
  assert.match(numberedStudentMeritCopy({...student,mode:'frozen'}).copy,/School merit earning is paused/);
  assert.deepEqual(numberedMeritAlerts({students:[student],assignedClassCount:1}).students[0].pendingMeritNumbers,student.pendingNumbers);
});

test('the conditional notifier consumes numbered balances without consulting legacy evidence',async()=>{
  const {refreshFastMeritSnapshot}=await import('../src/admin/fast-merit-snapshot.js');
  const reads=[];
  const result=await refreshFastMeritSnapshot({async rpc(name){
    reads.push(name);
    return {data:{state:'numbered',numbered:{assignedClassCount:1,students:[
      {studentId:'s',displayName:'Example',className:'Class',pendingNumbers:[17,18,19,20,21,22,23]}
    ]}}};
  }},{fallback:()=>assert.fail('legacy fallback used')});
  assert.deepEqual(reads,['read_conditional_merit_inputs']);
  assert.equal(result.snapshot.pendingMerits,7);
});
