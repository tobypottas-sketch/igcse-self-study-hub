import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {proposeInterventionOutcomes} from '../supabase/functions/_shared/intervention-follow-up.js';
const db=new PGlite();
const readFileAt=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const read=async(sql,params=[])=> (await db.query(sql,params)).rows[0].result;
try{
 const scenario=await readFileAt('tests/db/supervised-assessment-candidate.scenario.sql');
 // Reuse the real isolated assessment candidate schema, not mock grading.
 await db.exec(scenario.slice(scenario.indexOf('create role anon;'),scenario.indexOf('\\i docs/vocabulary/supervised-assessment-persistence-candidate.sql')));
 for(const f of ['persistence-candidate','sandbox-parity','lifecycle-extension','moderated-cycle-candidate','intervention-review-candidate'])await db.exec(await readFileAt('docs/vocabulary/supervised-assessment-'+f+'.sql'));
 const actor='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000112';
 await db.query("insert into profiles values($1,true,'admin',false,'Synthetic owner'),($2,true,'admin',false,'Synthetic outsider')",[actor,other]);
 const klass=(await read('select public.assessment_candidate_sandbox_classes($1) result',[actor]))[0].id;
 const learner=(await db.query('select id from assessment_candidate.sandbox_learners where class_id=$1 order by label limit 1',[klass])).rows[0].id;
 const items=phase=>Array.from({length:5},(_,i)=>({type:'meaning',occurrenceKey:'fictional-target-'+i,catalogueVersion:'synthetic-v1',prompt:phase+' synthetic contextual cue '+(i+1),accepted:['fictional-answer-'+i]}));
 const create=phase=>read('select public.assessment_candidate_create($1,$2,$3,300,$4::jsonb) result',[actor,klass,phase,JSON.stringify(items(phase))]);
 const b=await create('Baseline'),f=await create('Follow-up'),d=await create('Unused delayed draft');
 const cycle=await read("select public.assessment_candidate_create_cycle($1,$2,$3,$4,$5,'Exact fictional target practice','Matched targets, supervised independent forms and comparable difficulty',7,14) result",[actor,klass,b,f,d]);
 const cycleReport=()=>read('select public.assessment_candidate_cycle_report($1,$2,$3) result',[actor,klass,cycle]);
 const review=proposal=>read('select public.assessment_candidate_intervention_review($1,$2,$3,$4::jsonb) result',[actor,klass,cycle,proposal?JSON.stringify(proposal):null]);
 assert.equal(proposeInterventionOutcomes(await cycleReport()).status,'insufficient_evidence');
 assert.equal(await review(null),null);
 for(const form of [b,f]){
  await db.query("select public.assessment_candidate_manage($1,$2,'ready')",[actor,form]);
  await db.query("select public.assessment_candidate_manage($1,$2,'live')",[actor,form]);
  const started=await read('select public.assessment_candidate_student($1,$2,true) result',[learner,form]);
  for(const [i,q] of started.questions.entries())await db.query('select public.assessment_candidate_save($1,$2,$3,$4,1)',[learner,form,q.id,form===f?'fictional-answer-'+i:'incorrect']);
  await db.query('select public.assessment_candidate_submit($1,$2,gen_random_uuid())',[learner,form]);
  await db.query("select public.assessment_candidate_manage($1,$2,'closed')",[actor,form]);
  await db.query("select public.assessment_candidate_manage($1,$2,'released')",[actor,form]);
 }
 const report=await cycleReport();
 // Delayed checkpoint deliberately stays a draft; no Phase 3D activation.
 assert.equal(report.forms.length,2);
 const proposal=proposeInterventionOutcomes(report);
 assert.equal(proposal.status,'teacher_review_required',JSON.stringify(proposal));
 assert.equal(proposal.rows.find(x=>x.studentId===learner).proposal,'improved');
 const confirmed=await review(proposal);assert.ok(confirmed.reviewedAt);
 assert.deepEqual(confirmed,await review(proposal));assert.deepEqual(confirmed,await review(null));
 await assert.rejects(read('select public.assessment_candidate_intervention_review($1,$2,$3,null) result',[other,klass,cycle]),/ACCESS_DENIED/);
 assert.equal((await db.query('select count(*)::int n from assessment_candidate.approved_classes')).rows[0].n,0);
 assert.equal((await db.query("select state from assessment_candidate.sessions where id=$1",[d])).rows[0].state,'draft');
 assert.equal((await db.query("select has_function_privilege('authenticated','public.assessment_candidate_intervention_review(uuid,uuid,uuid,jsonb)','EXECUTE') allowed")).rows[0].allowed,false);
 console.log('PASS: actual isolated supervised baseline/follow-up, independent marking, teacher-confirmed synthetic review, role isolation, no delayed or genuine activation');
}finally{await db.close();}
