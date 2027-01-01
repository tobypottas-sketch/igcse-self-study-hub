import test from 'node:test';
import assert from 'node:assert/strict';
import {practiceResult,practiceSummary,practiceCSV,combinedPractice} from '../src/homework/practice-marks.js';
const row=(id,missions,earned,status='completed',evidence='final')=>({student_id:id,display_name:'Synthetic '+id,student_number:'001',mission_count:missions,selected_count:missions,verified_count:missions,earned,status,evidence_status:evidence,evidence_ids:Array.from({length:missions},(_,i)=>id+':'+i),completed_at:status.startsWith('completed')?'2026-12-20T12:00:00Z':null,active:true,current_eligible:true});
test('perfect and zero final marks survive; provisional uses completed mission denominator',()=>{
 assert.equal(practiceResult(row('a',1,10),1).final,10);
 assert.equal(practiceResult(row('a',2,0,'completed_late'),2).final,0);
 const p=practiceResult(row('a',2,15,'in_progress','provisional'),3);
 assert.equal(p.final,null);assert.equal(p.accuracy,75);
 assert.equal(practiceResult(row('a',3,26),3).accuracy,87);
});
test('invalid, missing, mismatched and unavailable evidence cannot turn into zero or final marks',()=>{
 for(const r of [{...row('a',3,26),verified_count:2},{...row('a',3,31)},{...row('a',3,null)},{...row('a',3,26),status:'overdue'},{...row('a',3,26),selected_count:4}]){
  assert.equal(practiceResult(r,3).final,null);
  assert.equal(practiceResult(r,3).status,'insufficient');
 }
 assert.equal(practiceResult({...row('a',3,null),evidence_status:'unavailable'},3).status,'unavailable');
 assert.equal(practiceResult(row('b',0,null,'not_started','not_started'),3).status,'not_started');
});
test('class average excludes unverified marks, but includes genuine zero',()=>{
 const s=practiceSummary([practiceResult(row('a',3,26),3),practiceResult(row('b',3,0),3),practiceResult(row('c',2,15,'in_progress','provisional'),3)],30);
 assert.deepEqual(s,{verified:2,unverified:1,average:13,averageLabel:'13',percentage:43});
 const repeating=practiceSummary([practiceResult(row('a',3,26),3),practiceResult(row('b',3,18),3),practiceResult(row('c',3,0),3)],30);assert.equal(repeating.average,44/3);assert.equal(repeating.averageLabel,'14.66…');
});
test('CSV preserves quotes, unicode, zero, provisional blank, formula safety and timestamp',()=>{
 const a=row('a',3,0);a.display_name='=Formula "测试"';
 const b=row('b',2,15,'in_progress','provisional');
 const csv=practiceCSV('Weekend, revision',[{student:a,result:practiceResult(a,3),eligible:true},{student:b,result:practiceResult(b,3),eligible:true}]);
 assert.ok(csv.startsWith('\uFEFF'));assert.match(csv,/"'=Formula ""测试"""/);assert.match(csv,/"Weekend, revision","3","3","0","30","0"/);
 assert.match(csv,/"Weekend, revision","3","2",,"30","75"/);assert.match(csv,/"2026-12-20T12:00:00Z"/);
});
test('explicit same-class pair totals /40, excludes overlapping and incomplete evidence',()=>{
 const a={id:'a',class_id:'c',module:'vocabulary',mission_target:3,students:[row('x',3,26),row('y',3,30),row('z',3,30)]};
 const b={id:'b',class_id:'c',module:'vocabulary',mission_target:1,students:[{...row('x',1,8),evidence_ids:['b:x:1']},row('y',1,10)]};
 const results=combinedPractice([a,b]);assert.equal(results[0].result.maximum,40);assert.equal(results[0].result.final,34);assert.equal(results[0].result.accuracy,85);assert.equal(results[1].result.status,'insufficient');assert.equal(results[2].result.status,'not_assigned');assert.equal(results[2].result.final,null);
 assert.throws(()=>combinedPractice([a,a]));assert.throws(()=>combinedPractice([a,{...b,class_id:'other'}]));
 const altered=combinedPractice([a,{...b,students:[{...b.students[0],current_eligible:false}]}]);assert.equal(altered[0].result.final,34);assert.equal(altered[0].eligible,false);
});
