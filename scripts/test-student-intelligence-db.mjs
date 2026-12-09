import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [teacher,admin,student,outside,disabled,reset,unassigned,archived,c1,c2]=Array.from({length:10},(_,i)=>id(i+1));
const as=async(actor,fn,role='authenticated')=>{
 await db.exec('reset role');
 await db.query("select set_config('test.actor',$1,false)",[actor??'']);
 await db.exec('set role '+role);
 try{return await fn();}finally{await db.exec('reset role');}
};
const read=async(target=student,assigned=true,history=false,limit=20)=>{
 const {rows:[r]}=await db.query("select public.student_learning_intelligence($1,now()-interval '7 days',now(),null,null,$2,0,$3,$4) report",[target,limit,history,assigned]);
 return r.report;
};
try{
 await db.exec(`
 create role anon; create role authenticated; create schema auth; create schema private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create table profiles(id uuid primary key,role text,active boolean,must_change_password boolean);
 create table classes(id uuid primary key,active boolean);
 create table teacher_classes(teacher_id uuid,class_id uuid);
 create table student_class_memberships(id uuid primary key,student_id uuid,class_id uuid,started_at timestamptz,ended_at timestamptz);
 create table activity_events(id uuid primary key,attempt_id uuid,user_id uuid,app_key text,event_type text,occurred_at timestamptz,metadata jsonb,score numeric,max_score numeric,class_id uuid,active_seconds integer);
 create table vocabulary_adaptive_attempts(attempt_id uuid,challenge_id uuid,question_id uuid,sequence integer,recorded_at timestamptz,student_id uuid,correct boolean,assisted boolean);
 create table vocabulary_adaptive_challenges(challenge_id uuid,student_id uuid,unit_number integer,pathway_id text);
 create table vocabulary_adaptive_assignments(challenge_id uuid,question_id uuid,occurrence_id text,question_family text);
 create table vocabulary_missions(mission_id uuid,student_id uuid,unit_number integer,pathway_id text,mission_kind text,outcome text,completed_at timestamptz);
 create table vocabulary_unit_occurrences(occurrence_id text,unit_number integer,vocabulary_id text);
 create table vocabulary_items(vocabulary_id text,term text);
 create table homework_assignments(id uuid,title text,assigned_at timestamptz,due_at timestamptz,unit_number integer,pathway_id text,mission_target integer,cancelled_at timestamptz,archived_at timestamptz,class_id uuid,owner_id uuid);
 create table homework_recipients(assignment_id uuid,student_id uuid,membership_id uuid);
 create function private.homework_can_manage(uuid,uuid) returns boolean language sql stable as $$select false$$;
 create function private.homework_vocabulary_progress(uuid,integer,text,integer,timestamptz,timestamptz) returns table(mission_count integer,completed_at timestamptz) language sql stable as $$select 0,null::timestamptz$$;
 `);
 for(const [actor,role,active,needsReset] of [[teacher,'teacher',true,false],[admin,'admin',true,false],[student,'student',true,false],[outside,'student',true,false],[disabled,'teacher',false,false],[reset,'teacher',true,true],[unassigned,'teacher',true,false],[archived,'student',false,false]]) await db.query('insert into profiles values($1,$2,$3,$4)',[actor,role,active,needsReset]);
 await db.query('insert into classes values($1,true),($2,true)',[c1,c2]);
 await db.query('insert into teacher_classes values($1,$3),($2,$3)',[teacher,admin,c1]);
 for(const [n,learner,klass] of [[20,student,c1],[21,outside,c2],[22,archived,c1]])await db.query("insert into student_class_memberships values($1,$2,$3,now()-interval '5 days',null)",[id(n),learner,klass]);
 await db.exec("insert into vocabulary_items values('v','Synthetic word'); insert into vocabulary_unit_occurrences values('o',1,'v')");
 const event=async(n,learner,klass,days,correct,extra={})=>db.query("insert into activity_events values($1,$2,$3,'vocabulary_paraphrase','question_attempt',now()-make_interval(days=>$4),$5,$6,1,$7,null)",[id(n),id(n+100),learner,days,{outcome:correct?'correct':'try_again',support_level:'none',attempt_number:1,unit_number:1,pathway_id:'meaning',occurrence_id:'o',mission_id:'s'+n,...extra},correct?1:0,klass]);
 await event(30,student,c1,4,false);await event(31,student,c1,3,false);await event(32,student,c1,2,true);
 await event(33,student,c1,6,true);await event(34,student,c1,1,true,{preview:true});await event(35,outside,c2,1,true);
 await event(36,student,c1,1,true,{support_level:'light'});
 await db.query("insert into vocabulary_adaptive_challenges values($1,$2,1,'meaning')",[id(80),student]);
 await db.query("insert into vocabulary_adaptive_assignments values($1,$2,'o','recall')",[id(80),id(81)]);
 await db.query("insert into vocabulary_adaptive_attempts values($1,$2,$3,1,now()-interval '1 day',$4,true,true)",[id(136),id(80),id(81),student]);
 await db.exec(await readFile(new URL('../supabase/migrations/20261209160000_student_learning_intelligence.sql',import.meta.url),'utf8'));
 for(const actor of [null,student,disabled,reset,unassigned])await assert.rejects(as(actor,()=>read()),{code:'42501'});
 await assert.rejects(as(null,()=>read(),'anon'),{code:'42501'});
 await assert.rejects(as(teacher,()=>read(outside,false)),{code:'42501'});
 await assert.rejects(as(admin,()=>read(outside,true)),{code:'42501'});
 await assert.rejects(as(admin,()=>read(archived,false)),{code:'42501'});
 await assert.rejects(as(teacher,()=>read(student,true,false,51)),{code:'22023'});
 const result=await as(teacher,()=>read());
 assert.equal(result.summary.attempts,4);assert.equal(result.summary.correct,2);assert.equal(result.summary.incorrect,2);
 assert.equal(result.summary.assisted,1);assert.equal(result.summary.independent_correct,1);
 assert.equal(result.history.length,0);assert.equal(result.troubleSpots.length,1);
 const detail=await as(teacher,()=>read(student,true,true,2));
 assert.equal(detail.history.length,2);assert.equal(detail.historyTotal,4);
 assert.equal(detail.history[0].source,'adaptive');assert.equal(detail.history[0].assisted,true);
 assert.equal((await as(admin,()=>read(outside,false))).summary.attempts,1);
 await db.query('update student_class_memberships set ended_at=now() where student_id=$1',[student]);
 await db.query('insert into student_class_memberships values($1,$2,$3,now(),null)',[id(90),student,c2]);
 await assert.rejects(as(teacher,()=>read()),{code:'42501'});
 assert.equal((await as(admin,()=>read(student,false))).summary.attempts,0);
 console.log('Analytics RPC: role/scope/transfer, preview exclusion, adaptive deduplication, recovery and lazy history passed.');
}finally{await db.close();}
