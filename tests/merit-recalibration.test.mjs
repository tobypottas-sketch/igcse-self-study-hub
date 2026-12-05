import assert from 'node:assert/strict';
import test from 'node:test';
import { protectedMeritOpening } from '../src/vocabulary/merit-recalibration.js';
import { buildMeritStatus } from '../src/vocabulary/merits.js';

test('numbered awards and legacy pending entitlements are preserved independently of the new cap',()=>{
  const opening=protectedMeritOpening({
    pendingNumbers:[17,18,19,20,21,22,23],
    passedMissions:115,
    equivalentAchievementCredits:0
  },Array.from({length:16},(_,i)=>i+1));
  assert.deepEqual(opening.protectedNumbers,[17,18,19,20,21,22,23]);
  assert.equal(opening.awardedNumbers.length,16);
  assert.equal(opening.highWater,23);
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
