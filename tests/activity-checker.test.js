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
