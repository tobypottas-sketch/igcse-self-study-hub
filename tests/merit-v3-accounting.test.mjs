import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MERIT_UNITS,STAGE_UNITS,LEGACY_UNIT,REVIEW_THRESHOLD,
  reconcileMeritCredit,advanceMeritCredit,exceptionalActivity
} from '../src/vocabulary/merit-v3-accounting.js';

test('V3 exact accounting denominators',()=>{
  assert.equal(MERIT_UNITS,120);
  assert.equal(STAGE_UNITS,15);
  assert.equal(LEGACY_UNIT,8);
  assert.equal(REVIEW_THRESHOLD,5);
});

test('every eight genuinely new stages earns exactly one merit; no daily cap',()=>{
  for(const [stages,merits,residual] of [
    [0,0,0],[1,0,15],[7,0,105],[8,1,0],
    [9,1,15],[16,2,0],[24,3,0],[32,4,0],
    [40,5,0],[48,6,0],[64,8,0]
  ]){
    assert.deepEqual(advanceMeritCredit(0,stages),
      {additionalMerits:merits,residualUnits:residual});
  }
});

test('fractional V2 fifteenths convert exactly without rounding down',()=>{
  for(let fifteenths=0;fifteenths<15;fifteenths++){
    const result=reconcileMeritCredit({
      openingFifteenths:fifteenths,walletFifteenths:0,v2Earned:0,newStages:0
    });
    assert.deepEqual(result,{additionalMerits:0,residualUnits:fifteenths*8});
  }
  assert.deepEqual(reconcileMeritCredit({
    openingFifteenths:14,walletFifteenths:0,v2Earned:0,newStages:1
  }),{additionalMerits:1,residualUnits:7});
});

test('V2 credits are competing models, never summed',()=>{
  assert.deepEqual(reconcileMeritCredit({
    openingFifteenths:10,walletFifteenths:12,v2Earned:0,newStages:0
  }),{additionalMerits:0,residualUnits:96});
  assert.deepEqual(reconcileMeritCredit({
    openingFifteenths:10,walletFifteenths:12,v2Earned:0,newStages:2
  }),{additionalMerits:0,residualUnits:110});
});

test('already-issued V2 numbers offset new evidence without revocation',()=>{
  assert.deepEqual(reconcileMeritCredit({
    openingFifteenths:0,walletFifteenths:0,v2Earned:2,newStages:8
  }),{additionalMerits:0,residualUnits:0});
  assert.deepEqual(reconcileMeritCredit({
    openingFifteenths:0,walletFifteenths:0,v2Earned:1,newStages:16
  }),{additionalMerits:1,residualUnits:0});
});

test('existing V2 wallet is the floor when provisional V3 value is lower',()=>{
  assert.deepEqual(reconcileMeritCredit({
    openingFifteenths:0,walletFifteenths:43,v2Earned:3,newStages:0
  }),{additionalMerits:2,residualUnits:104});
});

test('stage carry-forward is independent of China school-day boundaries',()=>{
  let wallet=advanceMeritCredit(0,5);
  assert.deepEqual(wallet,{additionalMerits:0,residualUnits:75});
  wallet=advanceMeritCredit(wallet.residualUnits,3);
  assert.deepEqual(wallet,{additionalMerits:1,residualUnits:0});
});

test('teacher review indicator never implies a cap',()=>{
  assert.equal(exceptionalActivity(4),false);
  assert.equal(exceptionalActivity(5),true);
  assert.equal(exceptionalActivity(6),true);
  assert.deepEqual(advanceMeritCredit(0,48),
    {additionalMerits:6,residualUnits:0});
});

test('reject invalid or unsafe JavaScript accounting inputs',()=>{
  assert.throws(()=>advanceMeritCredit(-1,1),RangeError);
  assert.throws(()=>advanceMeritCredit(0,1.5),RangeError);
  assert.throws(()=>reconcileMeritCredit({
    openingFifteenths:0,walletFifteenths:0,v2Earned:-1,newStages:0
  }),RangeError);
  assert.throws(()=>advanceMeritCredit(0,Number.MAX_SAFE_INTEGER),RangeError);
});
