import test from 'node:test';
import assert from 'node:assert/strict';
import {renderClassIntelligence,classIntelligenceKey} from '../src/reporting/class-intelligence.js';
const group={classId:'c1',enrolled:4,students:[{studentId:'a',displayName:'<Alice>'},{studentId:'b',displayName:'Bob'},{studentId:'c',displayName:'Chen'},{studentId:'d',displayName:'Dee'}]};
const data={classId:'c1',evidenceContract:'phase3b-v1',eligibleStudents:['a','b','c','d'],studentsWithEvidence:3,paths:[{unit_number:1,pathway_id:'paraphrasing',affected:2,sufficient:3,observed:4,foundation:['a','b'],consolidation:[],extension:['c'],pooled_correct:18,pooled_known:35,student_weighted_accuracy:.6}],targets:[{unit_number:1,pathway_id:'paraphrasing',term:'<target>',affected:2,sufficient:3,students:['a','b']}]};
test('shared weakness has explicit three denominators, weighted scores, groups and escaped drilldown',()=>{
 const html=renderClassIntelligence(group,data);
 assert.match(html,/2 \/ 3<\/strong> affected/);assert.match(html,/3 \/ 4 eligible covered/);assert.match(html,/67% of evidenced students/);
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

test('priority filtering and progressive target disclosure retain all available evidence',()=>{
 const target=data.targets[0];
 const html=renderClassIntelligence(group,{...data,paths:[...data.paths,{...data.paths[0],unit_number:2,affected:0}],targets:Array.from({length:8},(_,i)=>({...target,term:'word '+i}))});
 assert.match(html,/data-ci-filter="unit"/);
 assert.match(html,/data-ci-filter="path"/);
 assert.match(html,/data-ci-filter="shared"/);
 assert.match(html,/Show 3 more targets/);
 assert.match(html,/word 7/);
 assert.match(html,/<article hidden class="sp-ci-priority"[^>]*data-ci-unit="2"/);
 assert.match(html,/Classroom review list/);
});

test('31-day activity chart keeps every daily interaction and only seven visible date ticks',async()=>{
 const {renderStudentProgress}=await import('../src/views/student-progress.js');
 const start=Date.parse('2026-11-24T00:00:00+08:00'),end=start+31*86400000;
 const root={innerHTML:''};
 renderStudentProgress(root,{classId:'c1',tab:'overview',kind:'last30',period:{start,end,asOf:end-1},snapshot:{classes:[{classId:'c1',className:'Class'}],students:[{studentId:'a',classId:'c1',displayName:'Alice',practiceState:'recorded',activeDateKeys:['2026-11-24'],activeDays:1}]}});
 assert.equal((root.innerHTML.match(/data-action="sp-overview-day"/g)??[]).length,31);
 assert.equal((root.innerHTML.match(/class="sp-column-date">/g)??[]).length,7);
 assert.match(root.innerHTML,/title="24\/12\/2026: 0 students"/);
 assert.match(root.innerHTML,/class="sp-column-date">24\/11/);
 assert.match(root.innerHTML,/class="sp-column-date">24\/12/);
});

test('prepare homework is visible before opening evidence, with an explicit recommended count',()=>{
 const html=renderClassIntelligence(group,data);
 assert.match(html,/data-ci-recommend="2">Prepare homework<\/button>/);
 assert.ok(html.indexOf('Prepare homework')<html.indexOf('class="sp-ci-evidence"'));
 assert.match(html,/2 recommended/);
 assert.match(html,/data-ci-prepare-group="foundation">Prepare group homework/);
 assert.doesNotMatch(html,/data-ci-prepare-group="insufficient"/);
});
