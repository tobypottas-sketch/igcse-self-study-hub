import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {practiceResult,practiceSummary,combinedPractice,practiceCSV} from '../src/homework/practice-marks.js';
import {markCuratedAnswer} from '../supabase/functions/_shared/vocabulary-engine.js';
import {buildStoredAttemptMetadata} from '../supabase/functions/vocabulary-attempt-action/validation.js';
const db=new PGlite();
const fixture=await readFile(new URL('./fixtures/homework-practice-marks-schema.sql',import.meta.url),'utf8');
const migration=await readFile(process.env.HOMEWORK_MARKS_SQL??new URL('../supabase/migrations/20270101021003_homework_practice_marks.sql',import.meta.url),'utf8');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const teacher=uid(1),other=uid(2),admin=uid(3),classId=uid(4),otherClass=uid(5);
let counter=1000;
const newId=()=>uid(counter++);
const students=Array.from({length:6},(_,i)=>uid(10+i));
const quote=s=>s===null?'null':"'"+String(s).replaceAll("'","''")+"'";
const values=(...args)=>'('+args.map(x=>typeof x==='number'?String(x):typeof x==='boolean'?String(x):quote(x)).join(',')+')';
const date=(day,hour=0)=>`2026-12-${day}T${String(hour).padStart(2,'0')}:00:00Z`;
const escJSON=x=>quote(JSON.stringify(x))+'::jsonb';
const insert=(table,cols,rows)=>db.exec('insert into '+table+'('+cols+') values '+rows.join(',')+';');
const read=async (sql,args=[]) => (await db.query(sql,args)).rows;
const assertStatus=(data,id,status,earned)=>{const r=data.students.find(s=>s.student_id===id);assert.equal(r.evidence_status,status);assert.equal(r.earned,earned);return r;};
try {
 await db.exec(fixture);
 await db.exec(migration);
 await insert('profiles','id,role,active,must_change_password,display_name,school_email',[values(teacher,'teacher',true,false,'Synthetic Teacher',null),values(other,'teacher',true,false,'Other Teacher',null),values(admin,'admin',true,false,'Sandbox Admin',null),...students.map((id,i)=>values(id,'student',i!==5,false,'Synthetic Learner '+(i+1),1000+i+'@example.invalid'))]);
 await insert('classes','id,class_name,active',[values(classId,'Synthetic Class',true),values(otherClass,'Other Class',true)]);
 await insert('private.teacher_classes','teacher_id,class_id',[values(teacher,classId),values(other,otherClass)]);
 for(let i=0;i<students.length;i++)await insert('student_class_memberships','id,student_id,class_id,ended_at',[values(uid(30+i),students[i],classId,i===4?date(18):null)]);
 async function assignment(id,unit,path,target,{start=date(15),due=date(20),roster=students,owner=teacher,cls=classId}={}){
  await insert('homework_assignments','id,class_id,owner_id,module,title,unit_number,pathway_id,mission_target,assigned_at,due_at',[values(id,cls,owner,'vocabulary','Assignment '+unit,unit,path,target,start,due)]);
  await insert('homework_recipients','assignment_id,student_id,membership_id',roster.map(s=>values(id,s,uid(30+students.indexOf(s)))));
 }
 const A=uid(100),B=uid(101),C=uid(102),D=uid(103);
 await assignment(A,4,'meaning',3);await assignment(B,5,'context',1);await assignment(C,6,'paraphrasing',2);await assignment(D,7,'paraphrasing',4);
 const plans=new Set();
 async function mission(student,unit,path,set,day,correct,{missing=false,assisted=false,retry=false,revision=null,unrelated=false,duplicate=false,historical=false,firstCheck=null,matchingEvents=null,matrixTypes=null,fullMissionEvents=null}={}){
  const id=newId(),start=date(day,1),complete=date(day,4),targets=Array.from({length:10},(_,i)=>'u'+unit+'_'+(10*set+i));
  if(!revision&&!plans.has(unit+'-'+path+'-'+set)){
   plans.add(unit+'-'+path+'-'+set);
   await insert('vocabulary_set_members','unit_number,pathway_id,set_number,occurrence_id',targets.map(t=>values(unit,path,set,t)));
  }
  await insert('vocabulary_mission_starts','mission_id,student_id,status,started_at',[values(id,student,'completed',start)]);
  await insert('vocabulary_missions','mission_id,student_id,unit_number,pathway_id,mission_kind,mission_size,set_number,completed_at',[values(id,student,unit,path,unrelated?'free':'pathway',10,revision?null:set,complete)]);
  if(revision)await db.exec('insert into homework_revision_missions values '+values(id,revision,student,unit,path,'{'+targets.join(',')+'}',start));
  const events=[];
  const fullTargets=fullMissionEvents?[...new Set(fullMissionEvents.filter(e=>e.attempt_number===1&&!e.recovery&&!e.retry_used).map(e=>e.occurrence_id))]:null;
  if(fullTargets)assert.equal(fullTargets.length,10);
  for(let i=0;i<(missing?9:10);i++){
   const meta={mission_id:id,occurrence_id:targets[i],unit_number:unit,pathway_id:path,attempt_number:1,recovery:false,retry_used:false,support_level:assisted&&i===0?'light':'none',outcome:i<correct?'correct':'try_again',question_type:i===0?'word_definition_match':'type_missing_word'};
   if(i===0&&!historical)meta.match_first_check_correct=firstCheck??i<correct;
   if(matrixTypes){
    const type=matrixTypes[i],wantCorrect=i%3!==1,supported=i%3===2;
    const reverse=['spot_meaning_change','identify_inaccurate_paraphrase'].includes(type);
    const raw=wantCorrect?(reverse?'wrong meaning':'colour'):(reverse?'colour':'not accepted');
    const result=markCuratedAnswer({item:{vocabularyId:'synthetic'},sense:{masteryContexts:[{contextId:'ctx',meaning:'colour'}],wrongParaphrases:['wrong meaning']},context:{contextId:'ctx',acceptedAnswers:['colour','color'],distractors:[{text:'wrong meaning',misconceptionCategory:'meaning_confusion'}]},questionType:type,rawAnswer:raw});
    assert.equal(result.correct,wantCorrect);
    Object.assign(meta,buildStoredAttemptMetadata({questionType:type,unitNumber:unit,strand:'meaning',correct:result.correct,firstAttempt:true,retryUsed:false,recoveredLater:false,supportLevel:supported?'light':'none',vocabularyId:'synthetic',occurrenceId:targets[i],pathwayId:path,pathwayStage:'match',servedPathwayStage:supported?'recognise':'match',matchFirstCheckCorrect:type==='word_definition_match'?result.correct:null}));
   }
   if(fullMissionEvents){const first=fullMissionEvents.find(e=>e.occurrence_id===fullTargets[i]&&e.attempt_number===1&&!e.recovery&&!e.retry_used);Object.assign(meta,first,{mission_id:id,occurrence_id:targets[i],unit_number:unit,pathway_id:path});}
   if(i===0&&matchingEvents){const first=matchingEvents[0];Object.assign(meta,first,{mission_id:id,occurrence_id:targets[i],unit_number:unit,pathway_id:path});if(assisted)meta.support_level='light';if(historical)delete meta.match_first_check_correct;}
   const row=(meta,score,when)=>'('+[quote(newId()),quote(newId()),quote(student),quote(classId),quote('vocabulary_paraphrase'),quote('question_attempt'),quote(when),escJSON(meta),score,1].join(',')+')';
   events.push(row(meta,meta.outcome==='correct'?1:0,date(day,2)));
   if(fullMissionEvents)for(const subsequent of fullMissionEvents.filter(e=>e.occurrence_id===fullTargets[i]&&(e.attempt_number!==1||e.recovery||e.retry_used)))events.push(row({...meta,...subsequent,mission_id:id,occurrence_id:targets[i],unit_number:unit,pathway_id:path},subsequent.outcome==='correct'?1:0,date(day,3)));
   if(i===0&&matchingEvents)for(const subsequent of matchingEvents.slice(1))events.push(row({...meta,...subsequent,mission_id:id,occurrence_id:targets[i],unit_number:unit,pathway_id:path},subsequent.outcome==='correct'?1:0,date(day,3)));
   if(retry&&i>=correct)events.push(row({...meta,attempt_number:2,retry_used:true,support_level:'light',outcome:'correct'},1,date(day,3)),row({...meta,recovery:true,outcome:'correct'},1,date(day,3)));
   if(duplicate&&i===0)events.push(row(meta,i<correct?1:0,date(day,3)));
  }
  await insert('activity_events','id,attempt_id,user_id,class_id,app_key,event_type,occurred_at,metadata,score,max_score',events);
 }
 for(let i=1;i<=3;i++)await mission(students[0],4,'meaning',i,15+i,i===1?10:8,{retry:true});
 await mission(students[0],4,'meaning',4,19,10);
 for(let i=1;i<=3;i++)await mission(students[1],4,'meaning',i,20+i,0,{retry:true});
 await mission(students[2],4,'meaning',1,16,7);await mission(students[2],4,'meaning',2,17,8);
 for(let i=1;i<=3;i++)await mission(students[3],4,'meaning',i,15+i,10,{missing:i===2});
 await mission(students[4],4,'meaning',1,16,10);await mission(students[4],4,'meaning',2,19,10);
 await mission(students[5],4,'meaning',1,16,10);
 await mission(students[0],5,'context',1,16,9,{assisted:true});
 await mission(students[1],5,'context',1,16,10,{duplicate:true});
 await mission(students[2],5,'context',1,16,10,{revision:B});
 await mission(students[3],5,'context',1,16,10,{unrelated:true});
 await mission(students[0],6,'paraphrasing',1,16,10);await mission(students[0],6,'paraphrasing',2,17,10);
 for(let i=1;i<=4;i++)await mission(students[0],7,'paraphrasing',i,15+i,10);
 // Older fulfilled assignment does not compete for a later mission. An unresolved overlapping assignment does.
 const old=uid(200),newer=uid(201),competing=uid(202);
 await assignment(old,8,'meaning',1,{start:date(12),roster:[students[0]]});await assignment(newer,8,'meaning',2,{start:date(15),roster:[students[0]]});
 await mission(students[0],8,'meaning',1,13,10);await mission(students[0],8,'meaning',2,16,10);await mission(students[0],8,'meaning',3,17,10);
 const rpc=async ids=>(await read('select public.homework_practice_marks($1::uuid[]) result',[ids]))[0].result;
 const actor=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
 await actor(teacher);
 let [data]=await rpc([A]);assertStatus(data,students[0],'final',26);assert.equal(assertStatus(data,students[1],'final',0).status,'completed_late');assertStatus(data,students[2],'provisional',15);assertStatus(data,students[3],'insufficient',null);assert.equal(assertStatus(data,students[4],'provisional',10).current_eligible,false);assert.equal(assertStatus(data,students[5],'provisional',10).current_eligible,false);
 [data]=await rpc([B]);assertStatus(data,students[0],'final',8);assertStatus(data,students[1],'insufficient',null);assertStatus(data,students[2],'final',10);assertStatus(data,students[3],'not_started',null);
 [data]=await rpc([C]);assertStatus(data,students[0],'final',20);
 [data]=await rpc([D]);assertStatus(data,students[0],'final',40);
 [data]=await rpc([newer]);assertStatus(data,students[0],'final',20);
 const pair=await rpc([A,B]);assert.equal(pair.length,2);
 const a=pair.find(x=>x.id===A),individual=a.students.filter(s=>s.current_eligible!==false).map(s=>practiceResult(s,a.mission_target));
 const summary=practiceSummary(individual,30);assert.equal(summary.verified,2);assert.equal(summary.average,13);assert.equal(summary.percentage,43);
 const combined=combinedPractice(pair), c=combined.find(r=>r.student.student_id===students[0]);assert.equal(c.result.final,34);assert.equal(c.result.maximum,40);assert.equal(c.result.accuracy,85);
 assert.match(practiceCSV('Weekend',combined),/"4","4","34","40","85"/);
 assert.equal(combined.find(r=>r.student.student_id===students[1]).result.final,null);
 await assert.rejects(rpc([A,A]),/Select one or two/);
 await db.exec('reset role');await assignment(competing,8,'meaning',2,{start:date(15),roster:[students[0]]});await actor(teacher);
 [data]=await rpc([newer]);assertStatus(data,students[0],'final',20);[data]=await rpc([competing]);assertStatus(data,students[0],'insufficient',null);
 // Matching first-check evidence: a later correct primary cannot change a known wrong first check.
 await db.exec('reset role');const M=uid(204);await assignment(M,13,'meaning',1);
 const capture=process.env.HOMEWORK_MATCHING_BROWSER==='1'?JSON.parse(await readFile('homework-marks-evidence/matching-first-checks.json','utf8')):null;
 const eventCase=kind=>capture?.find(x=>x.kind===kind)?.events??null;
 await mission(students[0],13,'meaning',1,16,10,{matchingEvents:eventCase('correct')});
 await mission(students[1],13,'meaning',1,16,10,{firstCheck:false,matchingEvents:eventCase('wrong_then_correct')});
 await mission(students[2],13,'meaning',1,16,10,{firstCheck:false,matchingEvents:eventCase('wrong_twice')});
 await mission(students[3],13,'meaning',1,16,10,{assisted:true,matchingEvents:eventCase('correct')});
 await mission(students[4],13,'meaning',1,16,10,{historical:true,matchingEvents:eventCase('secondary_retry')});
 const N=uid(205);await assignment(N,14,'meaning',1,{roster:[students[0]]});
 const full=capture?.find(x=>x.kind==='wrong_twice')?.missionEvents;
 if(capture)assert.ok(full?.some(e=>e.recovery&&e.outcome==='correct'));
 await mission(students[0],14,'meaning',1,16,9,{firstCheck:false,fullMissionEvents:full});
 await actor(teacher);[data]=await rpc([M]);assertStatus(data,students[0],'final',10);assertStatus(data,students[1],'final',9);assertStatus(data,students[2],'final',9);assertStatus(data,students[3],'final',9);assertStatus(data,students[4],'insufficient',null);
 await mkdir('homework-marks-evidence',{recursive:true});await writeFile('homework-marks-evidence/matching-sql-results.json',JSON.stringify(data,null,2));
 const [fullResult]=await rpc([N]);assertStatus(fullResult,students[0],'final',capture?9:8);
 await db.exec('reset role');await mission(students[0],13,'meaning',2,17,0);await db.exec("update homework_assignments set due_at='2026-12-25',title='Edited title',archived_at='2026-12-24' where id='"+M+"';");
 await actor(teacher);[data]=await rpc([M]);assertStatus(data,students[0],'final',10);
 // Representative authoritative-answer matrix across all 52 accepted activity types.
 await db.exec('reset role');
 const types=["meaning_match","paraphrase_match","context_inference","question_text_bridge","context_gap_fill","replace_phrase","produce_paraphrase","use_target","identify_inaccurate_paraphrase","mini_mixed_check","which_situation_fits","meaning_in_context","correct_usage","collocation_builder","word_family_switch","find_evidence","phrase_match","build_paraphrase","complete_paraphrase","rewrite_phrase","same_idea","spot_meaning_change","build_same_idea","rewrite_idea","improve_vocabulary","explain_another_way","definition_to_word","word_definition_match","drag_word_definition","drag_definition_word","gap_fill_bank","drag_word_sentence","type_missing_word","spell_word","choose_word_sentence","word_family_choice","type_word_from_definition","context_sentence_match","word_family_match","precision_choice","precision_match","spelling_choice","spelling_cue_match","spelling_rebuild","spell_in_context","gloss_in_context_type","type_in_passage","word_family_identify","family_multi_form","precision_type_cued","upgrade_passage","spot_the_error"];
 const expectedMatrix=[];
 for(let j=0;j<Math.ceil(types.length/10);j++){
  const id=uid(300+j),batch=types.slice(j*10,j*10+10);while(batch.length<10)batch.push('type_missing_word');
  await assignment(id,20+j,'meaning',1,{roster:[students[0]]});
  await mission(students[0],20+j,'meaning',1,16,10,{matrixTypes:batch});
  expectedMatrix.push({id,mark:batch.filter((_,i)=>i%3===0).length});
 }
 await actor(teacher);
 for(const {id,mark} of expectedMatrix){const [matrix]=await rpc([id]);assertStatus(matrix,students[0],'final',mark);const row=matrix.students.find(s=>s.student_id===students[0]),result=practiceResult(row,1);assert.equal(result.final,mark);assert.equal(result.accuracy,mark*10);assert.match(practiceCSV('Matrix',[{student:row,result,eligible:true}]),new RegExp(',"1","1","'+mark+'","10","'+mark*10+'"'));}
 console.log('PASS: 52 activity types, 60 planned first responses, independent expected raw marks, SQL, presentation and CSV agree exactly');
 // A completion-credit adaptive route can represent more than ten planned activities, so it cannot be a /10 mark.
 await db.exec('reset role');const adaptive=uid(203);await assignment(adaptive,9,'meaning',1,{roster:[students[0]]});await insert('vocabulary_adaptive_completions','challenge_id,student_id,unit_number,pathway_id,classification,verified_at',[values(newId(),students[0],9,'meaning','verified_accelerated',date(17))]);await actor(teacher);
 [data]=await rpc([adaptive]);assertStatus(data,students[0],'insufficient',null);
 await db.exec('reset role');
 for(const [j,size] of [[0,10],[1,6]]){
  const target=uid(210+j),round=newId();await assignment(target,10+j,'meaning',1,{roster:[students[0]]});
  await db.exec('insert into learning_interventions values ('+quote(target)+','+escJSON({targetScope:'exact-targets',targets:Array.from({length:size},(_,i)=>'target-'+i)})+')');
  await insert('private.homework_target_rounds','id,assignment_id,student_id,round_number,started_at',[values(round,target,students[0],1,date(16))]);
  for(let k=0;k<size;k++){
   const attempt=newId(),occ='target-'+k;
   await insert('private.homework_target_questions','round_id,occurrence_id,attempt_id',[values(round,occ,attempt)]);
   await db.exec('insert into activity_events values ('+[quote(newId()),quote(attempt),quote(students[0]),quote(classId),quote('vocabulary_paraphrase'),quote('question_attempt'),quote(date(16,2)),escJSON({occurrence_id:occ,unit_number:10+j,pathway_id:'meaning',attempt_number:1,recovery:false,retry_used:false,support_level:'none',outcome:k<8?'correct':'try_again',question_type:'type_missing_word'}),k<8?1:0,1].join(',')+')');
  }
  await actor(teacher);[data]=await rpc([target]);assertStatus(data,students[0],size===10?'final':'insufficient',size===10?8:null);await db.exec('reset role');
 }
 await assignment(uid(215),12,'meaning',1,{roster:[students[0]],owner:other,cls:otherClass});
 await actor(teacher);await assert.rejects(rpc([A,uid(215)]),/Select one or two/);
 await actor(other);await assert.rejects(rpc([A]),/Select one or two/);
 await actor(students[0]);await assert.rejects(rpc([A]),/Homework marks unavailable/);
 await actor(admin);[data]=await rpc([A]);assertStatus(data,students[0],'final',26);
 await db.exec('reset role');await db.exec('set role anon');await assert.rejects(rpc([A]),/permission denied/);
 console.log('PASS: SQL scoring 1–4 missions, incorrect/retry/assisted/revision/missing/duplicate/overlap/adaptive/transfer/inactivity, existing completion, authorized staff and student/anon denial');
}finally{await db.close();}
