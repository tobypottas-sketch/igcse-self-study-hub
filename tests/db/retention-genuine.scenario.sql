-- Disposable isolated database only; schemas mirror the relevant production columns.
do $$begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end$$;
create schema private;
create schema auth;
create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.test_actor',true),'')::uuid$$;
create table public.profiles(id uuid primary key,role text,active boolean,must_change_password boolean default false,display_name text);
create table public.classes(id uuid primary key,class_name text,active boolean);
create table public.student_class_memberships(id uuid primary key,student_id uuid,class_id uuid,started_at timestamptz,ended_at timestamptz);
create table public.teacher_classes(teacher_id uuid,class_id uuid);
create table public.vocabulary_items(vocabulary_id text primary key,term text,senses jsonb,status text,updated_at timestamptz);
create table public.vocabulary_unit_occurrences(occurrence_id text primary key,vocabulary_id text,sense_id text,unit_number integer,active boolean,status text,updated_at timestamptz);
create table public.activity_events(attempt_id uuid,user_id uuid,class_id uuid,app_key text,event_type text,occurred_at timestamptz,metadata jsonb);
create table public.vocabulary_adaptive_challenges(challenge_id uuid primary key,student_id uuid,status text,assistance_used boolean);
create table public.vocabulary_adaptive_assignments(challenge_id uuid,question_id text,stage text,occurrence_id text,question_family text,content_source text,prompt_fingerprint text);
create table public.vocabulary_adaptive_attempts(challenge_id uuid,question_id text,attempt_id uuid primary key,student_id uuid,sequence integer,correct boolean,typed boolean,assisted boolean,recorded_at timestamptz);
\ir ../../supabase/migrations/20270101142614_vocabulary_retention_genuine_pilot_reconciled.sql
-- IDs are synthetic, no production connections.
insert into public.classes values ('00000000-0000-4000-8000-000000000101','G11 ESL2',true),('00000000-0000-4000-8000-000000000102','Outside pilot',true),('00000000-0000-4000-8000-000000000103','G10 ESL 5',true),('00000000-0000-4000-8000-000000000104','G9 ESL 2',true),('00000000-0000-4000-8000-000000000105','G9 ESL 4',true);
insert into public.profiles select ('00000000-0000-4000-8000-0000000000'||n)::uuid,'student',true,false,'Synthetic learner '||n from generate_series(11,17)n;
insert into public.profiles values ('00000000-0000-4000-8000-000000000021','teacher',true,false,'Synthetic teacher'),('00000000-0000-4000-8000-000000000022','teacher',true,false,'Other teacher');
insert into public.teacher_classes select '00000000-0000-4000-8000-000000000021',id from public.classes;
insert into public.teacher_classes values('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000104');
insert into public.student_class_memberships select gen_random_uuid(),id,case right(display_name,2) when '14' then '00000000-0000-4000-8000-000000000102'::uuid when '15' then '00000000-0000-4000-8000-000000000103'::uuid when '16' then '00000000-0000-4000-8000-000000000104'::uuid when '17' then '00000000-0000-4000-8000-000000000105'::uuid else '00000000-0000-4000-8000-000000000101'::uuid end,now()-interval '30 days',null from public.profiles where role='student';
insert into private.retention_genuine_classes select id,true,(now() at time zone 'Asia/Shanghai')::date-3,(now() at time zone 'Asia/Shanghai')::date+3,array[(now() at time zone 'Asia/Shanghai')::date] from public.classes;
insert into private.retention_genuine_enrolments(student_id,class_id,membership_id,enabled) select student_id,class_id,id,true from public.student_class_memberships;
insert into public.vocabulary_items select 'v'||n,'word'||n,jsonb_build_array(jsonb_build_object('senseId','s','meaning','Definition number '||n)),'live',now()-interval '15 days' from generate_series(1,13)n;
insert into public.vocabulary_unit_occurrences select 'o'||n,'v'||n,'s',1,true,'live',now()-interval '15 days' from generate_series(1,13)n;
insert into private.retention_genuine_prompts(occurrence_id,version,sense_id,item_revision,occurrence_revision,prompt,canonical,accepted,enabled)
 select o.occurrence_id,1,'s',i.updated_at,o.updated_at,i.senses->0->>'meaning',i.term,array[i.term,'variant'||substring(i.vocabulary_id from 2)],true from public.vocabulary_unit_occurrences o join public.vocabulary_items i using(vocabulary_id);
insert into public.vocabulary_adaptive_challenges select gen_random_uuid(),id,'completed_verified',false from public.profiles where role='student' and display_name not like '%13';
insert into public.vocabulary_adaptive_assignments select c.challenge_id,'q'||n,'recall','o'||n,'type_word_from_definition','item',encode(sha256(convert_to('recall|type_word_from_definition|Definition number '||n,'UTF8')),'hex') from public.vocabulary_adaptive_challenges c cross join generate_series(1,12)n;
insert into public.vocabulary_adaptive_attempts select q.challenge_id,q.question_id,gen_random_uuid(),c.student_id,1,true,true,false,now()-interval '3 days' from public.vocabulary_adaptive_assignments q join public.vocabulary_adaptive_challenges c using(challenge_id);
insert into public.activity_events select a.attempt_id,a.student_id,m.class_id,'vocabulary_paraphrase','question_attempt',a.recorded_at,jsonb_build_object('occurrence_id',q.occurrence_id,'target_id','v'||substring(q.occurrence_id from 2),'question_type','type_word_from_definition','outcome','correct','attempt_number',1,'support_level','none','retry_used',false,'recovery',false) from public.vocabulary_adaptive_attempts a join public.vocabulary_adaptive_assignments q using(challenge_id,question_id) join public.student_class_memberships m on m.student_id=a.student_id;
do $$declare s uuid:='00000000-0000-4000-8000-000000000011'; other uuid:='00000000-0000-4000-8000-000000000012'; teacher uuid:='00000000-0000-4000-8000-000000000021'; c uuid:='00000000-0000-4000-8000-000000000101'; r jsonb; receipt jsonb; rid uuid; aid uuid:=gen_random_uuid(); variant text; oid text;
begin
 if private.retention_genuine_eligible(s,(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Default enabled';end if;
 -- Test the exact fixed scheduled boundary on the unmodified default.
 if (select activate_at from private.retention_genuine_control)<>timestamptz '2027-01-10 16:00:00+00' then raise exception 'Wrong scheduled instant';end if;
 if private.retention_genuine_schedule_open(timestamptz '2027-01-11 00:00:00+08') then raise exception 'Unarmed schedule opened';end if;
 update private.retention_genuine_control set enabled=true;
 if private.retention_genuine_schedule_open(timestamptz '2027-01-10 15:59:59.999999+00') or not private.retention_genuine_schedule_open(timestamptz '2027-01-10 16:00:00+00') then raise exception 'Activation boundary failed';end if;
 update private.retention_genuine_control set activate_at=clock_timestamp()+interval '1 day';
 if private.retention_genuine_eligible(s,(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Early runtime eligibility';end if;
 begin perform public.retention_genuine_queue(s);raise exception 'Early allocation';exception when insufficient_privilege then null;end;
 perform set_config('app.test_actor',teacher::text,true);
 if jsonb_array_length(public.retention_genuine_access()->'classes')<>0 then raise exception 'Early teacher access';end if;
 -- Disposable synthetic runtime only: backdate the private configured schedule
 -- so CI can exercise the unchanged runtime before or after the real date.
 update private.retention_genuine_control set activate_at=clock_timestamp()-interval '1 day';
 if private.retention_genuine_eligible('00000000-0000-4000-8000-000000000014',(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Outside class enrolled';end if;
 r:=public.retention_genuine_queue(s);
 if (r->>'day')::date<>(now() at time zone 'Asia/Shanghai')::date or private.retention_genuine_eligible(s,(now() at time zone 'Asia/Shanghai')::date+1) then raise exception 'China school calendar boundary';end if;
 if (r->>'allocated')::int<>10 or jsonb_array_length(r->'questions')<>10 then raise exception 'Cap failure %',r;end if;
 if r<>public.retention_genuine_queue(s) then raise exception 'Queue changed';end if;
 if (public.retention_genuine_queue('00000000-0000-4000-8000-000000000013')->>'allocated')::int<>0 then raise exception 'Unknown exposure seeded';end if;
 rid:=(r->'questions'->0->>'reviewId')::uuid;
 receipt:=public.retention_genuine_respond(s,rid,aid,'wrong answer');
 if (receipt->>'correct')::boolean then raise exception 'Incorrect credited';end if;
 if receipt<>public.retention_genuine_respond(s,rid,aid,'wrong answer') then raise exception 'Replay changed';end if;
 begin perform public.retention_genuine_respond(s,rid,gen_random_uuid(),receipt->>'correctWord');raise exception 'Correction accepted';exception when others then if sqlerrm<>'REVIEW_ALREADY_SETTLED' then raise;end if;end;
 begin perform public.retention_genuine_respond(other,rid,gen_random_uuid(),'wrong');raise exception 'Cross account';exception when insufficient_privilege then null;end;
 rid:=(r->'questions'->1->>'reviewId')::uuid;
 select accepted[2] into variant from private.retention_genuine_reviews where id=rid;
 if not (public.retention_genuine_respond(s,rid,gen_random_uuid(),upper(variant))->>'correct')::boolean then raise exception 'Alternative failed';end if;
 rid:=(r->'questions'->2->>'reviewId')::uuid;
 select occurrence_id into oid from private.retention_genuine_reviews where id=rid;
 update public.vocabulary_unit_occurrences set updated_at=clock_timestamp() where occurrence_id=oid;
 if public.retention_genuine_respond(s,rid,gen_random_uuid(),'word')->>'error'<>'REVIEW_CONTENT_CHANGED' then raise exception 'Stale credit';end if;
 perform set_config('app.test_actor',teacher::text,true);
 r:=public.retention_genuine_class_report(c);
 if jsonb_array_length(r->'records')<>10 or (select count(*) from jsonb_array_elements(r->'records') x where x->>'state'='completed')<>2 or (select count(*) from jsonb_array_elements(r->'records') x where x->>'correct'='true')<>1 then raise exception 'Reconciliation failed %',r;end if;
 perform set_config('app.test_actor','00000000-0000-4000-8000-000000000022',true);
 begin perform public.retention_genuine_class_report(c);raise exception 'Unauthorized teacher';exception when insufficient_privilege then null;end;
 if has_function_privilege('authenticated','public.retention_genuine_queue(uuid)','execute') or has_table_privilege('authenticated','private.retention_genuine_reviews','select') then raise exception 'RLS boundary';end if;
 update public.profiles set active=false where id=other;
 begin perform public.retention_genuine_queue(other);raise exception 'Disabled learner';exception when insufficient_privilege then null;end;
 update public.profiles set active=true where id=other;
 update public.student_class_memberships set ended_at=clock_timestamp() where student_id=other;
 begin perform public.retention_genuine_queue(other);raise exception 'Transferred learner';exception when insufficient_privilege then null;end;
 -- restore isolated fixture for browser/load checks
 update public.student_class_memberships set ended_at=null where student_id=other;
end$$;

-- Four simultaneously authorised synthetic classes, private snapshot aggregation.
do $$declare t uuid:='00000000-0000-4000-8000-000000000021'; limited uuid:='00000000-0000-4000-8000-000000000022';
 s uuid; q jsonb; r jsonb; rid uuid; total int; c uuid;
begin
 for s in select student_id from private.retention_genuine_enrolments where class_id in ('00000000-0000-4000-8000-000000000103','00000000-0000-4000-8000-000000000104','00000000-0000-4000-8000-000000000105') loop
  q:=public.retention_genuine_queue(s);
  if (q->>'allocated')::int<>10 then raise exception 'Four-class allocation failed';end if;
  rid:=(q->'questions'->0->>'reviewId')::uuid;
  if (public.retention_genuine_respond(s,rid,gen_random_uuid(),'wrong')->>'correct')::boolean then raise exception 'False recall credited';end if;
 end loop;
 perform set_config('app.test_actor',t::text,true);
 r:=public.retention_genuine_cohort_report();
 if jsonb_array_length(r->'classIds')<>4 or jsonb_array_length(r->'learners')<>6 or jsonb_array_length(r->'records')<>40 or
 (select count(*) from jsonb_array_elements(r->'records') v where v->>'state'='completed')<>5 or
 (select count(*) from jsonb_array_elements(r->'records') v where v->>'correct'='true')<>1 then raise exception 'Cohort reconciliation failed %',r;end if;
 if jsonb_array_length(public.retention_genuine_access()->'classes')<>4 then raise exception 'Outside class visible';end if;
 begin perform public.retention_genuine_class_report('00000000-0000-4000-8000-000000000102');raise exception 'Outside report exposed';exception when insufficient_privilege then null;end;
 perform set_config('app.test_actor',limited::text,true);
 if jsonb_array_length(public.retention_genuine_access()->'classes')<>1 then raise exception 'Teacher scope leak';end if;
 begin perform public.retention_genuine_cohort_report();raise exception 'Unauthorised cohort';exception when insufficient_privilege then null;end;
 perform set_config('app.test_actor',t::text,true);
 update private.retention_genuine_classes set enabled=false where class_id='00000000-0000-4000-8000-000000000105';
 if jsonb_array_length(public.retention_genuine_cohort_report()->'classIds')<>3 or private.retention_genuine_eligible('00000000-0000-4000-8000-000000000017',(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Class override failed';end if;
 update private.retention_genuine_classes set enabled=true where class_id='00000000-0000-4000-8000-000000000105';
 update private.retention_genuine_control set enabled=false;
 if jsonb_array_length(public.retention_genuine_access()->'classes')<>0 or private.retention_genuine_eligible('00000000-0000-4000-8000-000000000015',(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Global override failed';end if;
 update private.retention_genuine_control set enabled=true;
end $$;

-- Independently authorised acceptance namespace, not a clock bypass. Existing
-- disposable outside-pilot learner has twelve verified synthetic fixture seeds.
do $$declare run_id uuid:=gen_random_uuid(); c uuid:='00000000-0000-4000-8000-000000000102'; s uuid:='00000000-0000-4000-8000-000000000014';
 t uuid:='00000000-0000-4000-8000-000000000023'; genuine_teacher uuid:='00000000-0000-4000-8000-000000000021'; q jsonb; r jsonb; rid uuid; aid uuid:=gen_random_uuid(); original_time timestamptz;
begin
 update private.retention_genuine_control set enabled=false,activate_at=timestamptz '2027-01-10 16:00:00+00';
 select activate_at into original_time from private.retention_genuine_control;
 insert into private.retention_acceptance_runs(id,approval_reference,starts_at,expires_at) values(run_id,'Disposable CI approval',now()-interval '1 hour',now()+interval '1 hour');
 update public.classes set class_name='Retention acceptance '||run_id||' / A' where id=c;
 update private.retention_genuine_classes set acceptance_id=run_id where class_id=c;
 insert into public.profiles values(t,'teacher',true,false,'Synthetic acceptance teacher');
 insert into public.teacher_classes values(t,c);
 insert into auth.users values(s,'learner@retention-acceptance.synthetic.invalid',jsonb_build_object('retention_acceptance_id',run_id)),(t,'teacher@retention-acceptance.synthetic.invalid',jsonb_build_object('retention_acceptance_id',run_id));
 if private.retention_genuine_eligible(s,(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Missing grant opened';end if;
 insert into private.retention_acceptance_actors values(s,run_id,true),(t,run_id,true);
 if private.retention_genuine_eligible(s,(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Disabled run opened';end if;
 update private.retention_acceptance_runs set enabled=true where id=run_id;
 q:=public.retention_genuine_queue(s);
 -- One target was revised in the previous scenario; eleven remain, cap still ten.
 if (q->>'allocated')::int<>10 then raise exception 'Synthetic cap %',q;end if;
 if q<>public.retention_genuine_queue(s) then raise exception 'Synthetic queue not idempotent';end if;
 rid:=(q->'questions'->0->>'reviewId')::uuid;
 r:=public.retention_genuine_respond(s,rid,aid,'incorrect');
 if (r->>'correct')::boolean or r<>public.retention_genuine_respond(s,rid,aid,'incorrect') then raise exception 'Synthetic first response';end if;
 begin perform public.retention_genuine_respond(s,rid,gen_random_uuid(),r->>'correctWord');raise exception 'Synthetic correction accepted';exception when others then if sqlerrm<>'REVIEW_ALREADY_SETTLED' then raise;end if;end;
 perform set_config('app.test_actor',t::text,true);
 r:=public.retention_genuine_class_report(c);
 if r->>'acceptanceId'<>run_id::text or jsonb_array_length(r->'records')<>10 or (select count(*) from jsonb_array_elements(r->'records') x where x->>'correct'='false')<>1 then raise exception 'Synthetic report reconciliation %',r;end if;
 if jsonb_array_length(public.retention_genuine_access()->'classes')<>1 then raise exception 'Synthetic class scope';end if;
 perform set_config('app.test_actor',genuine_teacher::text,true);
 begin perform public.retention_genuine_class_report(c);raise exception 'Genuine staff read synthetic';exception when insufficient_privilege then null;end;
 if (select activate_at from private.retention_genuine_control)<>original_time or (select enabled from private.retention_genuine_control) then raise exception 'Genuine control changed';end if;
 if exists(select 1 from private.retention_genuine_reviews where student_id=s and acceptance_id is distinct from run_id) then raise exception 'Synthetic evidence not labelled';end if;
 if has_table_privilege('authenticated','private.retention_acceptance_runs','update') or has_table_privilege('service_role','private.retention_acceptance_actors','insert') or has_function_privilege('authenticated','private.retention_scope_open(uuid,uuid,text)','execute') then raise exception 'Acceptance grant exposed';end if;
 update private.retention_acceptance_runs set enabled=false where id=run_id;
 begin perform public.retention_genuine_queue(s);raise exception 'Disabled synthetic run opened';exception when insufficient_privilege then null;end;
 -- Existing disposable browser and concurrency scenarios use normal genuine test fixtures.
 update private.retention_genuine_control set enabled=true,activate_at=clock_timestamp()-interval '1 day';
end$$;
-- A fresh dedicated learner for simultaneous first allocations (not a cached queue).
insert into public.profiles values('00000000-0000-4000-8000-000000000018','student',true,false,'Synthetic acceptance concurrent learner');
insert into auth.users select '00000000-0000-4000-8000-000000000018','concurrent@retention-acceptance.synthetic.invalid',jsonb_build_object('retention_acceptance_id',id) from private.retention_acceptance_runs;
insert into private.retention_acceptance_actors(actor_id,acceptance_id,enabled) select '00000000-0000-4000-8000-000000000018',id,true from private.retention_acceptance_runs;
insert into public.student_class_memberships values(gen_random_uuid(),'00000000-0000-4000-8000-000000000018','00000000-0000-4000-8000-000000000102',now()-interval '30 days',null);
insert into private.retention_genuine_enrolments(student_id,class_id,membership_id,enabled) select student_id,class_id,id,true from public.student_class_memberships where student_id='00000000-0000-4000-8000-000000000018';
insert into public.vocabulary_adaptive_challenges values(gen_random_uuid(),'00000000-0000-4000-8000-000000000018','completed_verified',false);
insert into public.vocabulary_adaptive_assignments select c.challenge_id,'q'||n,'recall','o'||n,'type_word_from_definition','item',encode(sha256(convert_to('recall|type_word_from_definition|Definition number '||n,'UTF8')),'hex') from public.vocabulary_adaptive_challenges c cross join generate_series(1,12)n where c.student_id='00000000-0000-4000-8000-000000000018';
insert into public.vocabulary_adaptive_attempts select q.challenge_id,q.question_id,gen_random_uuid(),c.student_id,1,true,true,false,now()-interval '3 days' from public.vocabulary_adaptive_assignments q join public.vocabulary_adaptive_challenges c using(challenge_id) where c.student_id='00000000-0000-4000-8000-000000000018';
insert into public.activity_events select a.attempt_id,a.student_id,m.class_id,'vocabulary_paraphrase','question_attempt',a.recorded_at,jsonb_build_object('occurrence_id',q.occurrence_id,'target_id','v'||substring(q.occurrence_id from 2),'question_type','type_word_from_definition','outcome','correct','attempt_number',1,'support_level','none','retry_used',false,'recovery',false) from public.vocabulary_adaptive_attempts a join public.vocabulary_adaptive_assignments q using(challenge_id,question_id) join public.student_class_memberships m on m.student_id=a.student_id where a.student_id='00000000-0000-4000-8000-000000000018';
