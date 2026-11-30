import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeChecker } from '../src/reporting/activity-checker.js';
test('requires every set and distinguishes prior completion',()=>{
 const members=Array.from({length:20},(_,i)=>({pathway_id:'meaning',set_number:1+Math.floor(i/10),occurrence_id:String(i)}));
 const sets=[['a',1,'2026-11-26'],['a',2,'2026-11-28'],['b',1,'2026-11-28'],['c',1,'2026-11-25'],['c',2,'2026-11-26']].map(([student_id,set_number,date])=>({student_id,set_number,pathway_id:'meaning',status:'maintain',completed_at:date+'T12:00:00+08:00'}));
 const period={start:Date.parse('2026-11-27T00:00:00+08:00'),end:Date.parse('2026-11-30T00:00:00+08:00'),asOf:Date.parse('2026-11-29T20:00:00+08:00')};
 const rows=summarizeChecker(['a','b','c','d'],members,sets,[],period);
 assert.deepEqual(rows.map(r=>r.paths.meaning.status),['Complete','Incomplete','Previously completed','No recorded activity']);
 assert.equal(rows[0].paths.context.status,'Unavailable');
});

test('accelerated Set and standard Set form one real completed pathway without phantom missions',()=>{
 const members=Array.from({length:20},(_,i)=>({unit_number:4,pathway_id:'meaning',set_number:1+Math.floor(i/10),occurrence_id:'u'+i}));
 const standard=[{student_id:'a',pathway_id:'meaning',set_number:2,status:'maintain',completed_at:'2026-11-28T10:00:00+08:00'}];
 const adaptive=[{student_id:'a',unit_number:4,pathway_id:'meaning',set_number:1,classification:'verified_accelerated',
  route_version:1,verified_at:'2026-11-27T09:00:00+08:00',membership_snapshot:members.slice(0,10).map(x=>x.occurrence_id)}];
 const period={start:Date.parse('2026-11-27T00:00:00+08:00'),end:Date.parse('2026-11-30T00:00:00+08:00'),asOf:Date.parse('2026-11-29T20:00:00+08:00')};
 const [result]=summarizeChecker(['a'],members,standard,[],period,adaptive);
 assert.equal(result.paths.meaning.status,'Complete');
 assert.equal(result.paths.meaning.verifiedAcceleratedSets,1);
 assert.equal(result.paths.meaning.standardMaintainSets,1);
 assert.equal(result.paths.meaning.actualMissions,0);
 const changed=adaptive.map(row=>({...row,membership_snapshot:[...row.membership_snapshot.slice(1),'retired']}));
 assert.equal(summarizeChecker(['a'],members,standard,[],period,changed)[0].paths.meaning.status,'Incomplete');
 const failed=adaptive.map(row=>({...row,classification:'supported'}));
 assert.equal(summarizeChecker(['a'],members,standard,[],period,failed)[0].paths.meaning.status,'Incomplete');
});

test('duplicate verified evidence does not inflate Activity Checker Set counts',()=>{
 const members=Array.from({length:10},(_,i)=>({unit_number:4,pathway_id:'meaning',set_number:1,occurrence_id:'u'+i}));
 const item={student_id:'a',unit_number:4,pathway_id:'meaning',set_number:1,classification:'verified_accelerated',
  route_version:1,verified_at:'2026-11-28T10:00:00+08:00',membership_snapshot:members.map(x=>x.occurrence_id)};
 const period={start:Date.parse('2026-11-27T00:00:00+08:00'),end:Date.parse('2026-11-30T00:00:00+08:00'),asOf:Date.parse('2026-11-29T20:00:00+08:00')};
 const [student]=summarizeChecker(['a'],members,[],[],period,[item,item]);
 assert.equal(student.paths.meaning.verifiedAcceleratedSets,1);
 assert.equal(student.paths.meaning.status,'Complete');
});
