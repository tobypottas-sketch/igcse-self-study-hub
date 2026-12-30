import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [teacher,unrelated,learner,other,klass,foreign,request,request2]=Array.from({length:8},(_,i)=>id(i+1));
const as=async(actor,fn,role='authenticated')=>{
 await db.exec('reset role');
 await db.query("select set_config('test.actor',$1,false)",[actor??'']);
 await db.exec('set role '+role);
 try{return await fn();}finally{await db.exec('reset role');}
};
try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create schema private;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
 create table profiles(id uuid primary key,role text,active boolean,must_change_password boolean);
 create table classes(id uuid primary key,active boolean);
 create table teacher_classes(teacher_id uuid,class_id uuid);
 create table student_class_memberships(id uuid primary key,student_id uuid,class_id uuid,started_at timestamptz,ended_at timestamptz);
 create table vocabulary_unit_occurrences(occurrence_id text,unit_number integer,active boolean,status text,vocabulary_id text);
 create table vocabulary_set_members(occurrence_id text,unit_number integer,pathway_id text);
 create table homework_assignments(id uuid primary key default gen_random_uuid(),request_id uuid,class_id uuid,owner_id uuid,
  module text default 'vocabulary',title text,instructions text,unit_number integer,pathway_id text,mission_target integer,
  assigned_at timestamptz,due_at timestamptz,cancelled_at timestamptz,archived_at timestamptz,writing_app text,writing_task text,writing_task_id text,writing_task_version text,unique(owner_id,request_id));
 create table homework_recipients(assignment_id uuid,student_id uuid,membership_id uuid,primary key(assignment_id,student_id));
 create table homework_audit(assignment_id uuid,actor_id uuid,action text,detail jsonb);
 create table learning_interventions(id uuid primary key default gen_random_uuid(),created_by uuid,intervention_type text,
  target_scope text,learning_area text,skill text,context jsonb,session jsonb,status text,reason_code text,due_at timestamptz,outcome_status text,reviewed_at timestamptz,updated_at timestamptz,outcome_summary jsonb);
 create table learning_intervention_targets(intervention_id uuid,student_id uuid);
 create function private.homework_can_manage(p_class uuid,p_owner uuid) returns boolean language sql stable as $$
  select exists(select 1 from public.teacher_classes where teacher_id=auth.uid() and class_id=p_class) and p_owner=auth.uid() $$;
 create function public.class_learning_intelligence(p_class uuid,p_start timestamptz,p_end timestamptz,p_assigned_only boolean)
 returns jsonb language sql stable as $$
  select jsonb_build_object('evidenceContract','phase3b-v1','classId',p_class,
   'eligibleStudents',coalesce((select jsonb_agg(student_id) from public.student_class_memberships where class_id=p_class and ended_at is null),'[]'),
   'paths',jsonb_build_array(jsonb_build_object('unit_number',7,'pathway_id','paraphrasing')),
   'targets',jsonb_build_array(jsonb_build_object('unit_number',7,'pathway_id','paraphrasing','occurrence_id','o7','vocabulary_id','v7','students',jsonb_build_array('${learner}'))))
 $$;
 create function public.student_learning_intelligence(uuid,timestamptz,timestamptz,integer,text,integer,integer,boolean,boolean)
 returns jsonb language sql stable as $$
  select '{"evidenceContract":"phase3a-v1","pathways":[{"unit_number":7,"pathway_id":"paraphrasing","diagnostic_known":10,"diagnostic_total":10}],"troubleSpots":[{"unit_number":7,"pathway_id":"paraphrasing","occurrence_id":"o7","vocabulary_id":"v7","known":4,"error_sessions":2}]}'::jsonb $$;
 insert into vocabulary_unit_occurrences values('o7',7,true,'live','v7');
 insert into vocabulary_set_members values('o7',7,'paraphrasing');
 `);
 // Use the actual existing recipient and publish functions, not a second mock publisher.
 const orig=await readFile(new URL('../supabase/migrations/20261201110000_homework_centre.sql',import.meta.url),'utf8');
 await db.exec(orig.slice(orig.indexOf('create function private.homework_add_recipients('),orig.indexOf('create function public.homework_publish(')));
 const latest=await readFile(new URL('../supabase/migrations/20261217044800_writing_homework_disabled.sql',import.meta.url),'utf8');
 await db.exec(latest.slice(latest.indexOf('CREATE OR REPLACE FUNCTION public.homework_publish('),latest.indexOf('CREATE OR REPLACE FUNCTION public.homework_start_revision(')));
 await db.exec(await readFile(new URL('../supabase/migrations/20261224110000_targeted_homework_intervention_link.sql',import.meta.url),'utf8'));
 for(const [actor,role] of [[teacher,'teacher'],[unrelated,'teacher'],[learner,'student'],[other,'student']])await db.query('insert into profiles values($1,$2,true,false)',[actor,role]);
 await db.query('insert into classes values($1,true),($2,true)',[klass,foreign]);
 await db.query('insert into teacher_classes values($1,$2),($3,$4)',[teacher,klass,unrelated,foreign]);
 await db.query("insert into student_class_memberships values($1,$2,$3,now()-interval '30 days',null),($4,$5,$6,now()-interval '30 days',null)",[id(20),learner,klass,id(21),other,foreign]);
 const start=new Date(Date.now()-86400000*7).toISOString(),end=new Date(Date.now()-10000).toISOString(),due=new Date(Date.now()+86400000*7).toISOString();
 const publish=async({req=request,students=[learner],classId=klass,source='class',occurrences=['o7'],title='Synthetic targeted homework'}={})=>(await db.query('select public.homework_publish_intervention($1,$2,$3,$4,7,\'paraphrasing\',3,$5,$6,$7,$8,$9,$9,true,$10) id',[req,classId,title,'Review the vocabulary',due,students,source,start,end,occurrences])).rows[0].id;
 for(const actor of [null,learner,unrelated])await assert.rejects(as(actor,()=>publish()),{code:'42501'});
 await assert.rejects(as(null,()=>publish(),'anon'),{code:'42501'});
 await assert.rejects(as(teacher,()=>publish({students:[learner,other]})),{code:'22023'});
 await assert.rejects(as(teacher,()=>publish({students:[]})),{code:'22023'});
 await assert.rejects(as(teacher,()=>publish({occurrences:['other']})),{code:'22023'});
 const assignment=await as(teacher,()=>publish());
 assert.equal(await as(teacher,()=>publish()),assignment);
 await assert.rejects(as(teacher,()=>publish({title:'Different title'})),{code:'22023'});
 const {rows:[link]}=await db.query('select * from learning_interventions');
 assert.equal(link.status,'assigned');assert.equal(link.homework_assignment_id,assignment);
 assert.deepEqual(link.context.targets,[{occurrenceId:'o7',vocabularyId:'v7'}]);assert.equal(link.context.targetScope,'exact-targets');
 assert.equal((await db.query('select count(*)::int n from homework_assignments')).rows[0].n,1);
 assert.equal((await db.query('select count(*)::int n from homework_recipients')).rows[0].n,1);
 assert.equal((await db.query('select count(*)::int n from learning_intervention_targets')).rows[0].n,1);
 const meta=await as(teacher,async()=>(await db.query('select public.homework_intervention_read($1) result',[assignment])).rows[0].result);
 assert.equal(meta.context.source,'phase3c');assert.equal(meta.outcomeStatus,null);
 await assert.rejects(as(unrelated,()=>db.query('select public.homework_intervention_read($1)',[assignment])),{code:'42501'});
 await assert.rejects(as(learner,()=>db.query('select public.homework_intervention_read($1)',[assignment])),{code:'42501'});
 await assert.rejects(db.query('insert into homework_recipients values($1,$2,$3)',[assignment,other,id(21)]),{code:'22023'});
 const individual=await as(teacher,()=>publish({req:request2,source:'individual'}));assert.notEqual(individual,assignment);
 // Install the actual new progress/read functions with the minimal existing schema.
 await db.exec(`
 alter table profiles add column school_email text, add column display_name text default 'Synthetic learner';
 alter table classes add column class_name text default 'Synthetic class';
 create table private.homework_revision_cutover(singleton boolean,cutover_at timestamptz);
 create table public.vocabulary_missions(mission_id uuid,student_id uuid,unit_number integer,mission_kind text,pathway_id text,set_number integer,completed_at timestamptz,outcome text);
 create table public.vocabulary_mission_starts(mission_id uuid,student_id uuid,status text);
 create table public.homework_revision_missions(mission_id uuid,assignment_id uuid,student_id uuid,unit_number integer,pathway_id text,started_at timestamptz);
 create table public.vocabulary_adaptive_completions(challenge_id uuid,student_id uuid,unit_number integer,pathway_id text,classification text,verified_at timestamptz);
 create table public.activity_events(id uuid default gen_random_uuid(),attempt_id uuid unique,user_id uuid,app_key text,event_type text,occurred_at timestamptz default clock_timestamp(),metadata jsonb,score integer,max_score integer,class_id uuid,active_seconds integer);
 create table private.homework_archive_snapshots(assignment_id uuid,summary jsonb,students jsonb);
 create function private.current_role() returns text language sql stable as $$select role from public.profiles where id=auth.uid()$$;
 create function private.homework_assignment_progress(p_module text,p_assignment uuid,p_student uuid,p_unit integer,p_pathway text,p_target integer,p_start timestamptz,p_end timestamptz)
 returns table(mission_count integer,completed_at timestamptz) language plpgsql stable as $$begin
 return query select * from private.homework_vocabulary_progress(p_assignment,p_student,p_unit,p_pathway,p_target,p_start,p_end);end$$;
 `);
 const rounds=await readFile(new URL('../supabase/migrations/20261224112000_targeted_homework_rounds.sql',import.meta.url),'utf8');
 await db.exec(rounds);
 const startRound=()=>as(learner,async()=>(await db.query('select public.homework_start_target_round($1) result',[assignment])).rows[0].result);
 const read=()=>as(teacher,async()=>(await db.query('select public.homework_read($1) result',[assignment])).rows[0].result[0]);
 const review=()=>as(teacher,async()=>(await db.query('select public.homework_review_intervention($1) result',[assignment])).rows[0].result);
 await assert.rejects(as(other,()=>db.query('select public.homework_start_target_round($1)',[assignment])),{code:'42501'});
 await assert.rejects(as(teacher,()=>db.query('select public.homework_start_target_round($1)',[assignment])),{code:'42501'});
 await assert.rejects(review(),{code:'22023'});
 const first=await startRound();assert.equal(first.totalTargets,1);assert.deepEqual(first.remaining.map(t=>t.occurrenceId),['o7']);
 assert.deepEqual(await startRound(),first);
 const event=async(attemptId,{actor=learner,occurrence='o7',pathway='paraphrasing',score=0}={})=>db.query(
 "insert into activity_events(attempt_id,user_id,app_key,event_type,metadata,score,max_score) values($1,$2,'vocabulary_paraphrase','question_attempt',$3,$4,1)",
 [attemptId,actor,{occurrence_id:occurrence,unit_number:7,pathway_id:pathway,attempt_number:1},score]);
 await assert.rejects(event(first.remaining[0].attemptId,{actor:other}),{code:'23514'});
 await assert.rejects(event(first.remaining[0].attemptId,{occurrence:'other'}),{code:'23514'});
 await assert.rejects(event(first.remaining[0].attemptId,{pathway:'meaning'}),{code:'23514'});
 await event(id(200));assert.equal((await read()).students[0].mission_count,0);
 assert.equal((await read()).students[0].status,'in_progress');
 await event(first.remaining[0].attemptId);assert.equal((await read()).students[0].mission_count,1);
 const second=await startRound();assert.equal(second.roundNumber,2);assert.notEqual(second.remaining[0].attemptId,first.remaining[0].attemptId);
 await event(second.remaining[0].attemptId,{score:1});
 const third=await startRound();await event(third.remaining[0].attemptId,{score:1});
 assert.deepEqual(await startRound(),{complete:true});assert.equal((await read()).summary.completed,1);
 assert.equal((await read()).target_count,1);
 assert.equal((await review()).outcomeStatus,'insufficient_follow_up_evidence');
 assert.deepEqual(await review(),await review());
 await assert.rejects(as(learner,()=>db.query('select public.homework_review_intervention($1)',[assignment])),{code:'42501'});
 const pending=await as(learner,async()=>(await db.query('select public.homework_start_target_round($1) result',[individual])).rows[0].result);
 // Reconcile publication and linked reporting with the actual deployed
 // class and individual intelligence definitions, not mocked evidence.
 await db.exec(`
 create table admin_reward_sandbox_bindings(student_id uuid primary key);
 create table vocabulary_items(vocabulary_id text,term text);
 insert into vocabulary_items values('v7','Synthetic target');
 create table vocabulary_adaptive_attempts(attempt_id uuid,challenge_id uuid,question_id uuid,sequence integer,recorded_at timestamptz,student_id uuid,correct boolean,assisted boolean);
 create table vocabulary_adaptive_challenges(challenge_id uuid,student_id uuid,unit_number integer,pathway_id text);
 create table vocabulary_adaptive_assignments(challenge_id uuid,question_id uuid,occurrence_id text,question_family text);
 create table private.student_notification_receipts(student_id uuid,notification_key text,read_at timestamptz);
 alter table homework_recipients add column added_at timestamptz default now();
 create function private.homework_vocabulary_progress(uuid,integer,text,integer,timestamptz,timestamptz)
 returns table(mission_count integer,completed_at timestamptz) language sql stable as $$select 0,null::timestamptz$$;
 `);
 for(let n=310;n<322;n++)await db.query("insert into activity_events(attempt_id,user_id,app_key,event_type,occurred_at,metadata,score,max_score,class_id) values($1,$2,'vocabulary_paraphrase','question_attempt',now()-interval '2 days',$3,0,1,$4)",[id(n),learner,{outcome:'try_again',support_level:'none',attempt_number:1,unit_number:7,pathway_id:'paraphrasing',occurrence_id:'o7',question_type:'build_paraphrase',mission_id:'session'+n},klass]);
 await db.exec(await readFile(new URL('../supabase/migrations/20261223134551_class_learning_intelligence_window_identity.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../supabase/migrations/20261224113000_targeted_homework_reporting.sql',import.meta.url),'utf8'));
 const actual=await as(teacher,()=>publish({req:id(40)}));assert.ok(actual);
 const report=await as(teacher,async()=>(await db.query("select public.student_learning_intelligence($1,now()-interval '7 days',now(),null,null,12,0,false,true) report",[learner])).rows[0].report);
 assert.ok(report.homework.some(a=>a.id===assignment&&a.progress===3&&a.target_count===1&&a.intervention_reviewed_at));
 const notifications=await as(learner,async()=>(await db.query('select public.student_notifications_read() result')).rows[0].result);
 assert.ok(notifications.some(n=>n.assignment_id===assignment&&n.kind==='completed'));
 // Transfer after preview: reject the entire request atomically, not silently shrink or assign a new class.
 await db.query("update student_class_memberships set ended_at=now() where student_id=$1",[learner]);
 await assert.rejects(as(teacher,()=>publish({req:id(30)})),{code:'22023'});
 await assert.rejects(event(pending.remaining[0].attemptId),{code:'23514'});
 await assert.rejects(as(learner,()=>db.query('select public.homework_start_target_round($1)',[individual])),{code:'42501'});
 assert.equal((await db.query('select count(*)::int n from homework_assignments')).rows[0].n,3);
 console.log('PASS: isolated atomic publication, exact-target rounds, role/scope enforcement, retry, transfer and review');
}finally{await db.close();}
