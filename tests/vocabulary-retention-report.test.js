import test from 'node:test';
import assert from 'node:assert/strict';
import {recallLabel,renderVocabularyRetentionReport} from '../src/reporting/vocabulary-retention-report.js';
test('insufficient evidence is distinct from failed recall',()=>{
 assert.equal(recallLabel(0,0),'Insufficient evidence');
 assert.equal(recallLabel(0,4),'0% (0/4)');
 assert.equal(recallLabel(2,3),'67% (2/3)');
});
test('retention report escapes names, includes denominators and observed interval caution',()=>{
 const root={innerHTML:''};
 renderVocabularyRetentionReport(root,{cohort:2,eligible:1,participating:1,correct:1,attempts:2,students:[{display_name:'<img onerror=x>',eligible:true,allocated:2,correct:1,attempts:2}],intervals:[],trends:[],reinforcement:[]});
 assert.match(root.innerHTML,/50% \(1\/2\)/);assert.match(root.innerHTML,/external|outside the Hub/);assert.match(root.innerHTML,/Insufficient evidence/);
 assert.doesNotMatch(root.innerHTML,/<img onerror/);
});
