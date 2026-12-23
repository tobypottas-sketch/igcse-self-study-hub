import test from 'node:test';
import assert from 'node:assert/strict';
import {renderClassIntelligence,classIntelligenceKey} from '../src/reporting/class-intelligence.js';
const group={classId:'c1',enrolled:4,students:[{studentId:'a',displayName:'<Alice>'},{studentId:'b',displayName:'Bob'},{studentId:'c',displayName:'Chen'},{studentId:'d',displayName:'Dee'}]};
const data={classId:'c1',evidenceContract:'phase3b-v1',eligibleStudents:['a','b','c','d'],studentsWithEvidence:3,paths:[{unit_number:1,pathway_id:'paraphrasing',affected:2,sufficient:3,observed:4,foundation:['a','b'],consolidation:[],extension:['c'],pooled_correct:18,pooled_known:35,student_weighted_accuracy:.6}],targets:[{unit_number:1,pathway_id:'paraphrasing',term:'<target>',affected:2,sufficient:3,students:['a','b']}]};
test('shared weakness has explicit three denominators, weighted scores, groups and escaped drilldown',()=>{
 const html=renderClassIntelligence(group,data);
 assert.match(html,/2 affected \/ 3 sufficiently evidenced \/ 4 eligible/);
 assert.match(html,/Pooled practice accuracy: 51%/);assert.match(html,/equal-student accuracy among sufficiently evidenced: 60%/);
 assert.match(html,/Foundation · 2/);assert.match(html,/Insufficient evidence · 1/);
 assert.match(html,/&lt;Alice&gt;/);assert.match(html,/&lt;target&gt;/);
 assert.match(html,/data-student-id="a"/);assert.doesNotMatch(html,/<Alice>|<target>/);
});
test('missing and mismatched membership are not rendered as poor outcomes',()=>{
 assert.match(renderClassIntelligence(group,null),/Loading class learning evidence/);
 assert.match(renderClassIntelligence(group,{...data,classId:'wrong'}),/unavailable/);
 assert.match(renderClassIntelligence(group,{...data,eligibleStudents:['unknown']}),/membership has changed/);
 assert.match(renderClassIntelligence(group,{...data,paths:[],studentsWithEvidence:0}),/No qualifying practice opportunities/);
});
test('scope actor class and period distinguish cache keys',()=>{
 const s={scope:'mine',classId:'c1',period:{start:1,end:2}};
 for(const other of [{...s,scope:'all'},{...s,classId:'c2'},{...s,period:{start:2,end:3}}])assert.notEqual(classIntelligenceKey('t',s),classIntelligenceKey('t',other));
 assert.notEqual(classIntelligenceKey('t',s),classIntelligenceKey('u',s));
});
