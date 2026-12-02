import test from 'node:test';
import assert from 'node:assert/strict';
import { homeworkProgress } from '../src/reporting/homework-progress.js';
const a={assigned_at:'2026-12-02T00:00:00Z',due_at:'2026-12-04T12:00:00Z',mission_target:2,unit_number:4,pathway_id:'meaning'};
const m=(id,time,extra={})=>({mission_id:id,student_id:'s',unit_number:4,pathway_id:'meaning',mission_kind:'pathway',completed_at:time,...extra});
const now=Date.parse('2026-12-05T00:00:00Z');
test('excludes earlier, unrelated, future and duplicate missions',()=>{
 const good=m('1','2026-12-03T00:00:00Z');
 const result=homeworkProgress(a,'s',[good,good,m('2','2026-12-01T00:00:00Z'),m('3','2026-12-03T00:00:00Z',{student_id:'other'}),m('4','2026-12-03T00:00:00Z',{unit_number:5}),m('5','2026-12-03T00:00:00Z',{pathway_id:'context'}),m('6','2026-12-06T00:00:00Z')],now);
 assert.equal(result.completed,1);assert.equal(result.status,'overdue');
});
test('deadline inclusive and late completion distinct',()=>{
 const first=m('1','2026-12-03T00:00:00Z');
 assert.equal(homeworkProgress(a,'s',[first,m('2',a.due_at)],now).status,'completed');
 assert.equal(homeworkProgress(a,'s',[first,m('2','2026-12-04T12:00:01Z')],now).status,'completed_late');
});
test('empty and partial assignments before deadline',()=>{
 const t=Date.parse('2026-12-04T00:00:00Z');
 assert.equal(homeworkProgress(a,'s',[],t).status,'not_started');
 assert.equal(homeworkProgress(a,'s',[m('1','2026-12-03T00:00:00Z')],t).status,'in_progress');
});

test('missing evidence is distinct from an authoritative empty result', () => {
  const asOf = Date.parse('2026-12-03T00:00:00Z');
  assert.deepEqual(homeworkProgress(a, 's', null, asOf), {
    completed: null, target: 2, completedAt: null, status: 'unavailable'
  });
  assert.equal(homeworkProgress(a, 's', [], asOf).status, 'not_started');
});
