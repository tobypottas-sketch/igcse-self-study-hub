\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create role service_role;
create table public.profiles(id uuid primary key,active boolean,role text,must_change_password boolean,display_name text);
create table public.classes(id uuid primary key,active boolean);
create table public.teacher_classes(teacher_id uuid,class_id uuid);
create table public.student_class_memberships(student_id uuid,class_id uuid,started_at timestamptz,ended_at timestamptz);
create table public.activity_events(user_id uuid,app_key text,event_type text,attempt_id uuid,occurred_at timestamptz,metadata jsonb);
create table public.vocabulary_unit_occurrences(occurrence_id text,unit_number integer);
\i docs/vocabulary/supervised-assessment-persistence-candidate.sql
\i docs/vocabulary/supervised-assessment-sandbox-parity.sql
\i docs/vocabulary/supervised-assessment-lifecycle-extension.sql
do $$
declare teacher uuid:=gen_random_uuid(); student uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); q uuid:=gen_random_uuid(); receipt jsonb;
begin
 insert into profiles values(teacher,true,'teacher',false),(student,true,'student',false),(outsider,true,'student',false);
 insert into classes values(c,true);
 insert into student_class_memberships values(student,c,now()-interval '1 day',null);
 insert into assessment_candidate.sessions(id,class_key,teacher_id,title,state,duration_seconds,opened_at,deadline_at)
 values(s,c::text,teacher,'Synthetic test','live',300,now()-interval '1 minute',now()+interval '4 minutes');
 insert into assessment_candidate.items(session_id,item_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key)
 values(s,q,1,'spelling','Word 1','["honour"]','synthetic','sense-1');
 insert into assessment_candidate.eligibility(session_id,student_id) values(s,student),(s,outsider);
 if assessment_candidate.student_allowed(s,student) then raise exception 'default gate failed'; end if;
 insert into assessment_candidate.approved_classes values(c,now(),teacher);
 if not assessment_candidate.student_allowed(s,student) or assessment_candidate.student_allowed(s,outsider) then raise exception 'class gate failed'; end if;
 perform public.assessment_candidate_save(student,s,q,' HONOUR ',2);
 perform public.assessment_candidate_save(student,s,q,'wrong',1);
 if (select answer from assessment_candidate.saved_answers where session_id=s and student_id=student)<>' HONOUR ' then raise exception 'stale overwrite'; end if;
 begin
 perform public.assessment_candidate_save(student,s,q,'different',2);
 raise exception 'EXPECTED_REPLAY_CONFLICT';
 exception when raise_exception then if sqlerrm<>'REPLAY_CONFLICT' then raise; end if; end;
 receipt:=public.assessment_candidate_submit(student,s,gen_random_uuid());
 if receipt ? 'score' or receipt ? 'item_results' then raise exception 'unreleased score'; end if;
 if (select score from assessment_candidate.submissions where session_id=s and student_id=student)<>1 then raise exception 'marking error'; end if;
 if public.assessment_candidate_submit(student,s,gen_random_uuid())<>receipt then raise exception 'idempotency error'; end if;
 begin
 perform public.assessment_candidate_save(student,s,q,'wrong',3);
 raise exception 'EXPECTED_SESSION_CLOSED';
 exception when raise_exception then if sqlerrm<>'SESSION_CLOSED' then raise; end if; end;
 if has_function_privilege('authenticated','public.assessment_candidate_submit(uuid,uuid,uuid)','EXECUTE')
 or has_table_privilege('authenticated','assessment_candidate.items','SELECT') then raise exception 'client grants'; end if;
end $$;
do $$
declare teacher uuid:=gen_random_uuid(); student uuid:=gen_random_uuid(); absent uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); s uuid; q uuid; snapshot jsonb;
begin
 insert into profiles values(teacher,true,'teacher',false),(student,true,'student',false),(absent,true,'student',false),(outsider,true,'teacher',false);
 insert into classes values(c,true);
 insert into teacher_classes values(teacher,c);
 insert into student_class_memberships values(student,c,now()-interval '1 day',null),(absent,c,now()-interval '1 day',null);
 s:=public.assessment_candidate_create(teacher,c,'Synthetic lifecycle',300,'[{"type":"spelling","prompt":"honour","teacherWord":"honour","accepted":["honour"],"occurrenceKey":"synthetic","catalogueVersion":"v1"}]');
 begin
 perform public.assessment_candidate_manage(outsider,s,'ready');
 raise exception 'EXPECTED_ACCESS_DENIED';
 exception when raise_exception then if sqlerrm<>'ACCESS_DENIED' then raise; end if; end;
 perform public.assessment_candidate_manage(teacher,s,'ready');
 begin
 perform public.assessment_candidate_manage(teacher,s,'live');
 raise exception 'EXPECTED_INVALID_TRANSITION';
 exception when raise_exception then if sqlerrm<>'INVALID_TRANSITION' then raise; end if; end;
 insert into assessment_candidate.approved_classes values(c,now(),teacher);
 snapshot:=public.assessment_candidate_student(student,s,false);
 if snapshot->'questions'<>'null'::jsonb then raise exception 'waiting leaked'; end if;
 perform public.assessment_candidate_manage(teacher,s,'live');
 snapshot:=public.assessment_candidate_student(student,s,true);
 if snapshot::text like '%honour%' then raise exception 'answer leaked'; end if;
 q:=(snapshot->'questions'->0->>'id')::uuid;
 perform public.assessment_candidate_save(student,s,q,'honour',1);
 update assessment_candidate.sessions set opened_at=now()-interval '2 minutes',deadline_at=now()-interval '1 minute' where id=s;
 snapshot:=public.assessment_candidate_student(student,s,false);
 if snapshot->>'state'<>'closed' or snapshot->'result'<>'null'::jsonb then raise exception 'deadline or release gate'; end if;
 if (select count(*) from assessment_candidate.submissions where session_id=s)<>1 then raise exception 'absent score'; end if;
 perform public.assessment_candidate_manage(teacher,s,'released');
 snapshot:=public.assessment_candidate_student(student,s,false);
 if snapshot->'result'->>'finalisation'<>'deadline' or (snapshot->'result'->>'score')::int<>1 then raise exception 'released result'; end if;
 snapshot:=public.assessment_candidate_teacher_report(teacher,s);
 if snapshot->'items'->0->>'teacherWord'<>'honour' then raise exception 'teacher preview'; end if;
 if jsonb_array_length(snapshot->'roster')<>2 then raise exception 'roster missing'; end if;
 begin
 perform public.assessment_candidate_teacher_report(outsider,s);
 raise exception 'EXPECTED_ACCESS_DENIED';
 exception when raise_exception then if sqlerrm<>'ACCESS_DENIED' then raise; end if; end;
 if public.assessment_candidate_list(student,null)::text like '%honour%' then raise exception 'list answer leak'; end if;
 perform public.assessment_candidate_manage(teacher,s,'archive');
 if not exists(select 1 from assessment_candidate.submissions where session_id=s) then raise exception 'archive destroyed evidence'; end if;
end $$;

do $$
declare t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); s uuid; m uuid; q uuid;
begin
 insert into profiles(id,active,role,must_change_password) values(t,true,'teacher',false),(a,true,'student',false),(b,true,'student',false);
 insert into classes values(c,true);
 insert into teacher_classes values(t,c);
 insert into student_class_memberships values(a,c,now()-interval '1 day',null),(b,c,now()-interval '1 day',null);
 insert into assessment_candidate.approved_classes values(c,now(),t);
 s:=public.assessment_candidate_create(t,c,'Test',300,'[{"type":"spelling","occurrenceKey":"word","catalogueVersion":"v1","accepted":["honour"],"prompt":"Word 1","teacherWord":"honour"}]');
 perform public.assessment_candidate_edit(t,s,'Edited',120,null);
 perform public.assessment_candidate_phase(t,s,'baseline');
 select item_id into q from assessment_candidate.items where session_id=s;
 perform public.assessment_candidate_edit_item(t,s,q,'Word 1','["honour","honor"]','Private example');
 perform public.assessment_candidate_manage(t,s,'ready');
 perform public.assessment_candidate_manage(t,s,'live');
 select item_id into q from assessment_candidate.items where session_id=s;
 perform public.assessment_candidate_save(a,s,q,'honour',1);
 update assessment_candidate.sessions set opened_at=now()-interval '4 minutes',deadline_at=now()-interval '1 minute' where id=s;
 if public.assessment_candidate_finalize_due(100)<1 then raise exception 'worker did not close'; end if;
 if not exists(select 1 from assessment_candidate.submissions where session_id=s and student_id=a and finalisation='deadline' and score=1) then raise exception 'deadline result absent'; end if;
 if exists(select 1 from assessment_candidate.submissions where session_id=s and student_id=b) then raise exception 'absent result fabricated'; end if;
 perform public.assessment_candidate_manage(t,s,'released');
 if jsonb_array_length(public.assessment_candidate_impact(t,c)->'forms')<>1 then raise exception 'impact form missing'; end if;
 m:=public.assessment_candidate_copy(t,s,b);
 if m<>public.assessment_candidate_copy(t,s,b) then raise exception 'makeup replay'; end if;
 perform public.assessment_candidate_manage(t,m,'ready');
 if (select count(*) from assessment_candidate.eligibility where session_id=m)<>1 or not exists(select 1 from assessment_candidate.eligibility where session_id=m and student_id=b) then raise exception 'makeup scope'; end if;
 if exists(select 1 from assessment_candidate.items where session_id=m and item_id=q) then raise exception 'makeup item reused'; end if;
end $$;
do $$
declare administrator uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); s uuid; q uuid; r jsonb;
begin
 insert into profiles(id,active,role,must_change_password) values(administrator,true,'admin',false),(other,true,'admin',false);
 s:=public.assessment_candidate_sandbox_init(administrator);
 if assessment_candidate.can_manage_session(s,other) then raise exception 'sandbox isolation'; end if;
 perform public.assessment_candidate_manage(administrator,s,'ready');
 perform public.assessment_candidate_manage(administrator,s,'live');
 r:=public.assessment_candidate_student(administrator,s,true);
 if r::text like '%honour%' or r::text like '%teacherWord%' then raise exception 'sandbox answer leak'; end if;
 select item_id into q from assessment_candidate.items where session_id=s and ordinal=1;
 perform public.assessment_candidate_save(administrator,s,q,'honour',1);
 perform public.assessment_candidate_event(administrator,s,gen_random_uuid(),'blur');
 if (select count(*) from assessment_candidate.integrity_events where session_id=s)<>1 then raise exception 'advisory event missing'; end if;
 perform public.assessment_candidate_submit(administrator,s,gen_random_uuid());
 perform public.assessment_candidate_manage(administrator,s,'closed');
 perform public.assessment_candidate_manage(administrator,s,'released');
 r:=public.assessment_candidate_student(administrator,s,false);
 if (r->'result'->>'score')::integer<>1 then raise exception 'sandbox settlement'; end if;
 if public.assessment_candidate_list(administrator,null)<>'[]'::jsonb then raise exception 'sandbox leakage'; end if;
 if (public.assessment_candidate_sandbox_impact(administrator,s)->'attempts'->0->>'score')::int<>1 then raise exception 'sandbox impact invalid'; end if;
end $$;

do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; learner uuid; test_id uuid; copy_id uuid; q uuid; r jsonb;
begin
 insert into profiles(id,active,role,must_change_password,display_name) values(a,true,'admin',false,'Private admin'),(b,true,'admin',false,'Other admin');
 c:=(public.assessment_candidate_sandbox_classes(a)->0->>'id')::uuid;
 learner:=(select id from assessment_candidate.sandbox_learners where class_id=c order by label limit 1);
 if public.assessment_candidate_sandbox_class_scope(b,c) then raise exception 'cross-owner class access'; end if;
 test_id:=public.assessment_candidate_create(a,c,'Sandbox form',120,'[{"type":"spelling","occurrenceKey":"test","catalogueVersion":"v1","accepted":["honour"],"prompt":"Word 1","teacherWord":"honour"}]');
 if not public.assessment_candidate_sandbox_scope(a,test_id) then raise exception 'sandbox ownership missing'; end if;
 if jsonb_array_length(public.assessment_candidate_list(a,c))<>1 then raise exception 'sandbox history missing'; end if;
 perform public.assessment_candidate_phase(a,test_id,'baseline');
 perform public.assessment_candidate_manage(a,test_id,'ready');
 perform public.assessment_candidate_manage(a,test_id,'live');
 if not public.assessment_candidate_sandbox_session_learner(a,test_id,learner) or public.assessment_candidate_sandbox_session_learner(b,test_id,learner) then raise exception 'learner scope'; end if;
 r:=public.assessment_candidate_student(learner,test_id,true);
 q:=(r->'questions'->0->>'id')::uuid;
 perform public.assessment_candidate_save(learner,test_id,q,'honour',1);
 perform public.assessment_candidate_submit(learner,test_id,gen_random_uuid());
 perform public.assessment_candidate_manage(a,test_id,'closed');
 perform public.assessment_candidate_manage(a,test_id,'released');
 r:=public.assessment_candidate_impact(a,c);
 if jsonb_array_length(r->'forms')<>1 or r->'usage'<>'[]'::jsonb or r::text like '%Private admin%' then raise exception 'impact isolation failure'; end if;
 copy_id:=public.assessment_candidate_copy(a,test_id,null);
 if not public.assessment_candidate_sandbox_scope(a,copy_id) then raise exception 'copy escaped sandbox'; end if;
 if exists(select 1 from assessment_candidate.approved_classes where class_id=c) then raise exception 'sandbox class was approved for genuine students'; end if;
end $$;

do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid; d uuid; r uuid; learner uuid;
begin
 insert into profiles values(a,true,'admin',false,'Synthetic owner'),(b,true,'admin',false,'Synthetic outsider');
 c:=(public.assessment_candidate_sandbox_classes(a)->0->>'id')::uuid;
 learner:=(select id from assessment_candidate.sandbox_learners where class_id=c order by label limit 1);
 d:=public.assessment_candidate_create(a,c,'Deletion test',120,'[{"type":"spelling","occurrenceKey":"test","catalogueVersion":"v1","accepted":["honour"],"prompt":"Word 1","teacherWord":"honour"}]');
 begin perform public.assessment_candidate_delete_draft(b,d); raise exception 'unauthorised deletion succeeded'; exception when others then if sqlerrm<>'ACCESS_DENIED' then raise; end if; end;
 if not public.assessment_candidate_delete_draft(a,d) then raise exception 'draft deletion failed'; end if;
 if exists(select 1 from assessment_candidate.sessions where id=d) or not exists(select 1 from assessment_candidate.deleted_draft_audit where session_id=d) then raise exception 'deletion audit failed'; end if;
 r:=public.assessment_candidate_create(a,c,'Cancellation test',120,'[{"type":"spelling","occurrenceKey":"test","catalogueVersion":"v1","accepted":["honour"],"prompt":"Word 1","teacherWord":"honour"}]');
 perform public.assessment_candidate_manage(a,r,'ready');
 begin perform public.assessment_candidate_delete_draft(a,r); raise exception 'ready deletion succeeded'; exception when others then if sqlerrm<>'INVALID_TRANSITION' then raise; end if; end;
 perform public.assessment_candidate_schedule(a,r,now()+interval '1 day');
 if not public.assessment_candidate_cancel_ready(a,r) then raise exception 'cancel failed'; end if;
 if assessment_candidate.student_allowed(r,learner) then raise exception 'cancelled assessment accessible'; end if;
 begin perform public.assessment_candidate_manage(a,r,'live'); raise exception 'cancelled start succeeded'; exception when others then if sqlerrm<>'ARCHIVED' then raise; end if; end;
 if not exists(select 1 from assessment_candidate.eligibility where session_id=r) then raise exception 'cancel erased eligibility'; end if;
end $$;

\i docs/vocabulary/supervised-assessment-moderated-cycle-candidate.sql
do $$
declare a uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); c uuid; b uuid; f uuid; d uuid; cycle uuid; learner uuid; q uuid; r jsonb; formid uuid;
begin
 insert into profiles values(a,true,'admin',false,'Synthetic owner'),(other,true,'admin',false,'Synthetic outsider');
 c:=(public.assessment_candidate_sandbox_classes(a)->0->>'id')::uuid;
 learner:=(select id from assessment_candidate.sandbox_learners where class_id=c order by label limit 1);
 b:=public.assessment_candidate_create(a,c,'Baseline',120,'[{"type":"spelling","occurrenceKey":"test","catalogueVersion":"v1","accepted":["honour"],"prompt":"Word 1","teacherWord":"honour"}]');
 f:=public.assessment_candidate_copy(a,b,null);
 d:=public.assessment_candidate_copy(a,b,null);
 cycle:=public.assessment_candidate_create_cycle(a,c,b,f,d,'Practice target sense','Moderated equivalent coverage and time',7,14);
 if jsonb_array_length(public.assessment_candidate_cycles(a,c))<>1 then raise exception 'cycle missing'; end if;
 begin perform public.assessment_candidate_cycle_report(other,c,cycle);raise exception 'foreign cycle accessible';exception when others then if sqlerrm<>'ACCESS_DENIED' then raise;end if;end;
 foreach formid in array array[b,f,d] loop
  perform public.assessment_candidate_manage(a,formid,'ready');
  perform public.assessment_candidate_manage(a,formid,'live');
  r:=public.assessment_candidate_student(learner,formid,true);
  q:=(r->'questions'->0->>'id')::uuid;
  perform public.assessment_candidate_save(learner,formid,q,case when formid=b then 'incorrect' else 'honour' end,1);
  perform public.assessment_candidate_submit(learner,formid,gen_random_uuid());
  perform public.assessment_candidate_manage(a,formid,'closed');
  perform public.assessment_candidate_manage(a,formid,'released');
 end loop;
 r:=public.assessment_candidate_cycle_report(a,c,cycle);
 if jsonb_array_length(r->'forms')<>3 or not exists(select 1 from jsonb_array_elements(r->'attempts') x where x->>'formId'=b::text and x->>'score'='0') then raise exception 'cycle released evidence missing';end if;
 if exists(select 1 from assessment_candidate.approved_classes where class_id=c) then raise exception 'sandbox class activated';end if;
end $$;
