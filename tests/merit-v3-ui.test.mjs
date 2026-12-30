import assert from 'node:assert/strict';
import test from 'node:test';
import {meritV3Presentation,simulatedMeritV3Balance} from '../src/vocabulary/merit-v3-ui.js';

test('student progress renders exact eight-stage units with no rounding',()=>{
 assert.deepEqual(meritV3Presentation({
   ...simulatedMeritV3Balance,creditUnits:75
 }),{units:75,percent:63,exact:true,stageCount:5,pending:1,confirmed:2,label:'5 / 8 new stages'});
});
test('fractional V2 entitlement is shown as accurate progress percentage',()=>{
 const p=meritV3Presentation({...simulatedMeritV3Balance,creditUnits:83});
 assert.equal(p.label,'69% toward your next merit');
 assert.equal(p.exact,false);
 assert.equal(p.stageCount,null);
});
test('invalid or V2 balances never masquerade as authoritative V3',()=>{
 assert.equal(meritV3Presentation({creditUnits:120,policyVersion:3,pendingNumbers:[],awarded:0}),null);
 assert.equal(meritV3Presentation({creditUnits:75,policyVersion:2,pendingNumbers:[],awarded:0}),null);
 assert.equal(meritV3Presentation({creditUnits:-5,policyVersion:3,pendingNumbers:[],awarded:0}),null);
});
