import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMeritStatus } from '../src/vocabulary/merits.js';
import { renderTeacherOverview } from '../src/vocabulary/teacher-views.js';
import { normalizeTeacherVocabularyData } from '../src/vocabulary/teacher-data.js';

const students = [{ id:'s1', displayName:'Ava' }, { id:'s2', displayName:'Ben' }];
const missionsFor = (studentId, count) => Array.from({ length:count }, (_, index) => ({
  studentId, unitNumber:1, pathwayId:'meaning', stage:'recall', kind:'pathway',
  setNumber:index+1, outcome:'pass', completedAt:'2026-11-01T12:00:00Z'
}));

test('a student with no saved progress has earned no merit', () => {
  const [row] = buildMeritStatus({ students:[students[0]] });
  assert.equal(row.passedMissions, 0);
  assert.equal(row.completedPathways, 0);
  assert.equal(row.earned, 0);
  assert.deepEqual(row.pendingNumbers, []);
});

test('three qualifying mission passes earn the first merit and five more earn the next', () => {
  for (const [count, pending] of [[2, []], [3, [1]], [7, [1]], [8, [1, 2]]]) {
    const missions = missionsFor('s1', count);
    const [row] = buildMeritStatus({
      students:[students[0]],
      missions:[...missions, missions[0], { ...missions[0], setNumber:12, outcome:'fail' }]
    });
    assert.equal(row.passedMissions, count);
    assert.equal(row.earned, pending.length);
    assert.deepEqual(row.pendingNumbers, pending);
  }
});

test('awarded merits are not offered again, and later merits still are', () => {
  const input = { students:[students[0]], missions:missionsFor('s1', 8) };
  const [first] = buildMeritStatus({ ...input, awards:[{ studentId:'s1', meritNumber:1 }] });
  assert.equal(first.earned, 2);
  assert.deepEqual(first.pendingNumbers, [2]);
  assert.equal(first.awarded, 1);
  const [done] = buildMeritStatus({ ...input, awards:[{ studentId:'s1', meritNumber:1 }, { studentId:'s1', meritNumber:2 }] });
  assert.deepEqual(done.pendingNumbers, []);
});

test('only the student’s own progress counts', () => {
  const [ava, ben] = buildMeritStatus({ students, missions:missionsFor('s2', 3) });
  assert.equal(ava.passedMissions, 0);
  assert.deepEqual(ava.pendingNumbers, []);
  assert.equal(ben.passedMissions, 3);
  assert.deepEqual(ben.pendingNumbers, [1]);
});

test('teacher overview lists merits to award with a mark-awarded button', () => {
  const root = { innerHTML:'' };
  renderTeacherOverview(root, { className:'11A', merits:{ available:true, skillsPerMerit:10, rows:[{ studentId:'s1', displayName:'Ava', passedMissions:3, completedPathways:0, earned:1, pendingNumbers:[1] }, { studentId:'s2', displayName:'Ben', passedMissions:2, completedPathways:0, earned:0, pendingNumbers:[] }] } });
  assert.match(root.innerHTML, /Merits to award \(1\)/);
  assert.match(root.innerHTML, /data-action="teacher-award-merit" data-student-id="s1"/);
  assert.doesNotMatch(root.innerHTML, /data-student-id="s2"/);
});

test('teacher overview explains when merit evidence is unavailable', () => {
  const root = { innerHTML:'' };
  renderTeacherOverview(root, { className:'11A', merits:{ available:false, skillsPerMerit:10, rows:[] } });
  assert.match(root.innerHTML, /Merit evidence unavailable\. Refresh to retry\./);
});

test('missing merit table does not break the teacher data', () => {
  const data = normalizeTeacherVocabularyData({ profiles:[{ id:'s1', role:'student', display_name:'Ava' }], memberships:[{ student_id:'s1', class_id:'c1', ended_at:null }], classes:[{ id:'c1', class_name:'11A' }], awards:null });
  assert.equal(data.classes[0].meritsAvailable, false);
  const ok = normalizeTeacherVocabularyData({ profiles:[], memberships:[], classes:[{ id:'c1', class_name:'11A' }], awards:[{ student_id:'s1', merit_number:1 }] });
  assert.equal(ok.classes[0].meritsAvailable, true);
});
