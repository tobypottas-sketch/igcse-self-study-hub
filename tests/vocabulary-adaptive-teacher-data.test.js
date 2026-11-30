import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTeacherVocabularyData} from '../src/vocabulary/teacher-data.js';

const student='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const evidence=id=>({
  student_id:id,unit_number:4,pathway_id:'meaning',set_number:1,
  classification:'verified_accelerated',route_version:1,
  membership_snapshot:Array.from({length:10},(_,i)=>'u4_'+i)
});
test('teacher roster receives only its students verified adaptive evidence',()=>{
  const output=normalizeTeacherVocabularyData({
    profiles:[{id:student,display_name:'Student A',role:'student',active:true},
              {id:other,display_name:'Student B',role:'student',active:true}],
    memberships:[{student_id:student,class_id:'class_a',ended_at:null},
                 {student_id:other,class_id:'class_b',ended_at:null}],
    classes:[{id:'class_a',class_name:'Class A'},{id:'class_b',class_name:'Class B'}],
    adaptiveCompletions:[evidence(student),evidence(other)]
  });
  assert.deepEqual(output.classes.map(c=>c.adaptiveCompletions.map(e=>e.student_id)),[[student],[other]]);
  assert.equal(output.classes[0].missions.length,0);
});
test('supported and invalid accelerated labels never appear as verified evidence',()=>{
  const data=normalizeTeacherVocabularyData({
    profiles:[{id:student,role:'student',active:true}],
    memberships:[{student_id:student,class_id:'class_a',ended_at:null}],
    classes:[{id:'class_a',class_name:'Class A'}],
    adaptiveCompletions:[{...evidence(student),classification:'supported'},
      {...evidence(student),unit_number:9},evidence(student)]
  });
  assert.equal(data.classes[0].adaptiveCompletions.length,1);
});

test('missing legacy merit tables are optional, but authorisation failures are not',async()=>{
  const {optionalLegacyVocabularyRead}=await import('../src/vocabulary/teacher-data.js');
  assert.equal(await optionalLegacyVocabularyRead(async()=>{throw Object.assign(new Error('missing table'),{code:'42P01'});}),null);
  assert.equal(await optionalLegacyVocabularyRead(async()=>{throw Object.assign(new Error('missing schema'),{code:'PGRST205'});}),null);
  await assert.rejects(optionalLegacyVocabularyRead(async()=>{throw Object.assign(new Error('permission denied'),{code:'42501'});}),/permission denied/);
  await assert.rejects(optionalLegacyVocabularyRead(async()=>{throw new Error('network unavailable');}),/network unavailable/);
  assert.deepEqual(await optionalLegacyVocabularyRead(async()=>[{merit_number:1}]),[{merit_number:1}]);
});
