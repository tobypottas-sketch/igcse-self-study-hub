-- Disposable isolated database only; schemas mirror the relevant production columns.
do $$begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end$$;
create schema private;
create schema auth;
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
insert into public.classes values ('00000000-0000-4000-8000-000000000101','G11 ESL2',true),('00000000-0000-4000-8000-000000000102','G9 ESL4',true);
insert into public.profiles select ('00000000-0000-4000-8000-0000000000'||n)::uuid,'student',true,false,'Synthetic learner '||n from generate_series(11,14)n;
insert into public.profiles values ('00000000-0000-4000-8000-000000000021','teacher',true,false,'Synthetic teacher'),('00000000-0000-4000-8000-000000000022','teacher',true,false,'Other teacher');
insert into public.teacher_classes values('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000101');
insert into public.student_class_memberships select gen_random_uuid(),id,case when display_name like '%14' then '00000000-0000-4000-8000-000000000102'::uuid else '00000000-0000-4000-8000-000000000101'::uuid end,now()-interval '30 days',null from public.profiles where role='student';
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
 update private.retention_genuine_control set enabled=true;
 if private.retention_genuine_eligible('00000000-0000-4000-8000-000000000014',(now() at time zone 'Asia/Shanghai')::date) then raise exception 'Study class enrolled';end if;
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
