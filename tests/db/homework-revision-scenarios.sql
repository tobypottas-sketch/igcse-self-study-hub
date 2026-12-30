\set ON_ERROR_STOP on
create role authenticated;
create role anon;
create schema auth;
create schema private;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid',true),'')::uuid $$;
create or replace function private.current_role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('test.role',true),''),'student') $$;
create or replace function private.homework_can_manage(uuid,uuid) returns boolean language sql stable as $$ select true $$;
create or replace function private.vocabulary_adaptive_membership_is_current(uuid) returns boolean language sql stable as $$ select true $$;
create table public.profiles(id uuid primary key,display_name text,active boolean,school_email text);
create table public.classes(id uuid primary key,class_name text);
create table public.student_class_memberships(id uuid primary key,class_id uuid,student_id uuid,ended_at timestamptz);
create table public.homework_assignments(
 id uuid primary key,request_id uuid,class_id uuid,owner_id uuid,module text default 'vocabulary',
 title text,instructions text,unit_number integer,pathway_id text,mission_target integer,
 assigned_at timestamptz,due_at timestamptz,cancelled_at timestamptz,archived_at timestamptz);
create table public.homework_recipients(assignment_id uuid,student_id uuid,membership_id uuid,primary key(assignment_id,student_id));
create table public.vocabulary_set_members(unit_number integer,pathway_id text,set_number integer,position integer,occurrence_id text);
create table public.vocabulary_pathway_sets(student_id uuid,unit_number integer,pathway_id text,set_number integer,status text,completed_at timestamptz);
create table public.vocabulary_adaptive_completions(student_id uuid,unit_number integer,pathway_id text,set_number integer,classification text,challenge_id uuid,verified_at timestamptz);
create table public.vocabulary_mission_starts(mission_id uuid primary key,mission_seed text,student_id uuid,unit_number integer,mission_kind text,pathway_id text,pathway_stage text,status text,started_at timestamptz);
create table public.vocabulary_missions(
 mission_id uuid primary key,student_id uuid,unit_number integer,mission_kind text,
 pathway_id text,pathway_stage text,practice_family text,score integer,
 set_number integer,completed_at timestamptz);
create table public.activity_events(user_id uuid,event_type text,metadata jsonb);
-- Stand-in for the existing, separately verified mission identity RPC.
-- This fixture does NOT claim to test production's start RPC.
create or replace function public.start_vocabulary_mission(
 p_unit_number integer,p_mission_kind text,p_pathway_id text default null,
 p_pathway_stage text default null,p_mission_phase text default 'stage',
 p_new boolean default false,p_set_progression boolean default false,
 p_set_number integer default null)
returns jsonb language plpgsql as $$
declare v_id uuid; v_seed text;
begin
 if not p_new then
  select mission_id,mission_seed into v_id,v_seed from public.vocabulary_mission_starts
   where student_id=auth.uid() and unit_number=p_unit_number and mission_kind=p_mission_kind
    and pathway_id=p_pathway_id and pathway_stage=p_pathway_stage and status='open'
   order by started_at desc limit 1;
 end if;
 if v_id is null then
  update public.vocabulary_mission_starts set status='abandoned'
    where student_id=auth.uid() and unit_number=p_unit_number
    and pathway_id=p_pathway_id and pathway_stage=p_pathway_stage and status='open';
  v_id:=gen_random_uuid(); v_seed:=gen_random_uuid()::text;
  insert into public.vocabulary_mission_starts
    (mission_id,mission_seed,student_id,unit_number,mission_kind,pathway_id,pathway_stage,status,started_at)
  values(v_id,v_seed,auth.uid(),p_unit_number,p_mission_kind,p_pathway_id,p_pathway_stage,'open',clock_timestamp());
 end if;
 return jsonb_build_object('mission_id',v_id,'mission_seed',v_seed,'started_at',clock_timestamp(),
   'resumed',not p_new,'set_number',null);
end $$;
\ir ../../supabase/migrations/20261211170000_homework_pathway_revision.sql
\ir ../../supabase/migrations/20261211170500_homework_mastered_warning.sql
\ir ../../supabase/migrations/20261211190000_homework_mastered_students.sql
create table public.homework_audit (
 id bigint generated always as identity primary key, assignment_id uuid,
 actor_id uuid, action text, occurred_at timestamptz default now(), detail jsonb
);
\ir ../../supabase/migrations/20261214110000_homework_close_archive_snapshot.sql

select set_config('test.uid','00000000-0000-4000-8000-000000000001',false);
select set_config('test.role','student',false);
insert into public.profiles values
 ('00000000-0000-4000-8000-000000000001','Student',true,'001@example.test'),
 ('00000000-0000-4000-8000-000000000002','Other',true,'002@example.test');
insert into public.classes values('00000000-0000-4000-8000-000000000010','G9 ESL');
insert into public.student_class_memberships values
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001',null);
insert into public.homework_assignments(id,class_id,owner_id,title,unit_number,pathway_id,mission_target,assigned_at,due_at)
select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 '00000000-0000-4000-8000-000000000010',
 '00000000-0000-4000-8000-000000000020', 'Unit 4 '||pathway,4,pathway,3,
 clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 day'
from (values(101,'meaning'),(102,'context'),(103,'word_families'),(104,'paraphrasing'),
 (105,'precision_use'),(106,'spelling_recall')) p(n,pathway);
insert into public.homework_assignments(id,class_id,owner_id,title,unit_number,pathway_id,mission_target,assigned_at,due_at)
select '00000000-0000-4000-8000-000000000107',class_id,owner_id,'Second Precision assignment',
 4,'precision_use',3,assigned_at,due_at from public.homework_assignments
 where id='00000000-0000-4000-8000-000000000105';
insert into public.homework_recipients
select id,'00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011'
from public.homework_assignments;
insert into public.vocabulary_set_members
select 4,p.pathway,1,n,'u4_'||p.pathway||'_'||n
from (values('meaning'),('context'),('word_families'),('paraphrasing'),('precision_use'),('spelling_recall')) p(pathway)
cross join generate_series(1,10) n;
insert into public.vocabulary_pathway_sets
select '00000000-0000-4000-8000-000000000001',4,pathway,1,'maintain',now()-interval '5 days'
from (values('meaning'),('context'),('word_families'),('paraphrasing'),('precision_use'),('spelling_recall')) p(pathway);

do $$
declare v_pathway text; v_task uuid; v_mission jsonb; v_id uuid; v_count integer; v_target text;
begin
 for v_pathway in select distinct pathway_id from public.vocabulary_set_members loop
  select id into v_task from public.homework_assignments where pathway_id=v_pathway
    order by id limit 1;
  v_mission:=public.homework_start_revision(v_task,false);
  if jsonb_array_length(v_mission->'target_ids')<>10 then raise exception 'Not ten revision targets'; end if;
  if exists (select 1 from jsonb_array_elements_text(v_mission->'target_ids') x(id)
    where x.id not like 'u4_'||v_pathway||'_%') then raise exception 'Wrong pathway targets'; end if;
  if v_pathway='precision_use' then
   for v_count in 1..3 loop
    if v_count>1 then v_mission:=public.homework_start_revision(v_task,false); end if;
    v_id:=(v_mission->>'mission_id')::uuid;
    -- Repeat call is idempotent prior to completion.
    if (public.homework_start_revision(v_task,false)->>'mission_id')::uuid <> v_id then
      raise exception 'Open mission was not resumable';
    end if;
    for v_target in select jsonb_array_elements_text(v_mission->'target_ids') loop
      insert into public.activity_events(user_id,event_type,metadata)
      values(auth.uid(),'question_attempt',jsonb_build_object('mission_id',v_id::text,'occurrence_id',v_target));
    end loop;
    insert into public.vocabulary_missions values(v_id,auth.uid(),4,'pathway','precision_use','mastery',
      'homework_revision',9,null,clock_timestamp());
    update public.vocabulary_mission_starts set status='completed' where mission_id=v_id;
   end loop;
  end if;
 end loop;
end $$;
-- A distinct SQL statement has a fresh statement_timestamp(), as a subsequent API read does.
do $$
declare v_count integer;
begin
 select (public.homework_read('00000000-0000-4000-8000-000000000105',null,false)->0->'students'->0->>'mission_count')::integer
 into v_count;
 if v_count<>3 then raise exception 'Expected 3/3 credited, got %',v_count; end if;
 select (public.homework_read('00000000-0000-4000-8000-000000000107',null,false)->0->'students'->0->>'mission_count')::integer
 into v_count;
 if v_count<>0 then raise exception 'Cross-assignment credit leak: %',v_count; end if;
 if (public.homework_read('00000000-0000-4000-8000-000000000105',null,false)->0->'students'->0->>'status')<>'completed'
 then raise exception 'Completed homework status missing'; end if;
end $$;
-- No recipient means a different student cannot mint a mission.
select set_config('test.uid','00000000-0000-4000-8000-000000000002',false);
do $$
begin
 begin
  perform public.homework_start_revision('00000000-0000-4000-8000-000000000105',false);
  raise exception 'unauthorised revision launch succeeded';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('test.uid','00000000-0000-4000-8000-000000000001',false);
-- Teacher aggregate must find one mastered enrollee.
do $$
begin
 if public.homework_mastered_count('00000000-0000-4000-8000-000000000010',4,'precision_use',null)<>1
 then raise exception 'Mastery count mismatch'; end if;
end $$;
do $$
begin
 if (select count(*) from public.homework_mastered_students('00000000-0000-4000-8000-000000000010',4,'precision_use',null))<>1 then raise exception 'Mastered list mismatch'; end if;
 if not exists(select 1 from public.homework_mastered_students('00000000-0000-4000-8000-000000000010',4,'precision_use',null) where mastered_at between now()-interval '6 days' and now()-interval '4 days') then raise exception 'Mastery timestamp mismatch'; end if;
 if exists(select 1 from public.homework_mastered_students('00000000-0000-4000-8000-000000000010',4,'precision_use',array['00000000-0000-4000-8000-000000000002'::uuid])) then raise exception 'Recipient filter failed'; end if;
end $$;
select 'HOMEWORK_REVISION_SYNTHETIC_PASS' as result;

-- Archive snapshot integrity: future due dates, late evidence, duplicates and transfers.
select set_config('test.uid','00000000-0000-4000-8000-000000000020',false);
select set_config('test.role','teacher',false);
do $$
declare a uuid := '00000000-0000-4000-8000-000000000101'; first_record jsonb; second_record jsonb;
begin
  first_record := public.homework_read(a,null,false)->0;
  if first_record->'summary'->>'not_started' <> '1'
    then raise exception 'Fixture must be incomplete before closure'; end if;
  perform public.homework_manage(a,'archive');
  if not exists (select 1 from private.homework_archive_snapshots where assignment_id=a)
    then raise exception 'Archive did not persist snapshot'; end if;
  perform public.homework_manage(a,'archive');
  if (select count(*) from public.homework_audit where assignment_id=a and action='archive')<>1
    then raise exception 'Duplicate closure created extra audit'; end if;
  -- Simulate eventual deadline passing; fresh, valid vocabulary evidence; and membership transfer.
  update public.homework_assignments set due_at=clock_timestamp()-interval '2 days' where id=a;
  update public.student_class_memberships set ended_at=clock_timestamp()
    where id='00000000-0000-4000-8000-000000000011';
  insert into public.vocabulary_mission_starts
    (mission_id, student_id, unit_number, mission_kind, pathway_id, pathway_stage, status, started_at)
    values ('00000000-0000-4000-8000-000000000901',
            '00000000-0000-4000-8000-000000000001',4,'pathway','meaning','mastery','completed',clock_timestamp());
  insert into public.vocabulary_missions
    (mission_id, student_id, unit_number, mission_kind, pathway_id, pathway_stage,
     practice_family, score, set_number, completed_at)
    values ('00000000-0000-4000-8000-000000000901',
            '00000000-0000-4000-8000-000000000001',4,'pathway','meaning','mastery',
            'general_practice',9,1,clock_timestamp());
  second_record := public.homework_read(a,null,false)->0;
  if second_record->'summary' is distinct from first_record->'summary'
    then raise exception 'Frozen aggregate drifted following deadline and transfer'; end if;
  if second_record->'students' is distinct from first_record->'students'
    then raise exception 'Frozen per-student evidence drifted following deadline and transfer'; end if;
  if (select archived_at from public.homework_assignments where id=
     '00000000-0000-4000-8000-000000000102') is not null
    then raise exception 'Closure unexpectedly affected overlapping assignment'; end if;
end $$;
select set_config('test.role','student',false);
select set_config('test.uid','00000000-0000-4000-8000-000000000001',false);
do $$
begin
 if public.homework_read(null,null,true)::text <> '0'
   then raise exception 'Closed homework counted as outstanding'; end if;
 if (public.homework_read('00000000-0000-4000-8000-000000000101',null,false)->0->'students'->0->>'status') <> 'not_started'
   then raise exception 'Archived student status drifted'; end if;
end $$;
-- The production authorization helper is reused by homework_manage.
-- In this synthetic fixture, change its test implementation to deny students.
create or replace function private.homework_can_manage(uuid,uuid) returns boolean
 language sql stable as $testauth$ select private.current_role() = 'teacher' $testauth$;
do $testclosure$
begin
  begin
    perform public.homework_manage('00000000-0000-4000-8000-000000000102','archive');
    raise exception 'Unauthorized student was able to archive assignment';
  exception when insufficient_privilege then null; end;
end $testclosure$;
select set_config('test.role','teacher',false);
do $testclosure$
begin
  perform public.homework_manage('00000000-0000-4000-8000-000000000102','archive');
  if (select count(*) from private.homework_archive_snapshots
      where assignment_id='00000000-0000-4000-8000-000000000102')<>1 then
    raise exception 'Authorized teacher could not archive overlapping assignment'; end if;
end $testclosure$;
select 'HOMEWORK_ARCHIVE_SYNTHETIC_PASS' as result;


-- Test candidate against the real homework progress and archive functions in this isolated fixture.
alter table public.profiles add column role text not null default 'student';
alter table public.classes add column active boolean not null default true;
create temporary table original_archive_copy as select * from private.homework_archive_snapshots;
\ir ../../docs/vocabulary/homework-active-membership-candidate.sql

insert into public.classes(id,class_name) values ('10000000-0000-4000-8000-000000000001','Synthetic 18/15/3');
insert into public.profiles(id,display_name,active,school_email)
select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid, 'Synthetic '||n,n<=15,n||'@example.test'
from generate_series(1,18) n;
insert into public.student_class_memberships(id,class_id,student_id,ended_at)
select ('30000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 '10000000-0000-4000-8000-000000000001',
 ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,null
from generate_series(1,18) n;
insert into public.homework_assignments(id,class_id,owner_id,title,unit_number,pathway_id,mission_target,assigned_at,due_at)
values ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',
 auth.uid(),'Synthetic active cohort',4,'meaning',1,now()-interval '2 days',now()-interval '1 day');
insert into public.homework_recipients
select '40000000-0000-4000-8000-000000000001',student_id,id
from public.student_class_memberships where class_id='10000000-0000-4000-8000-000000000001';
-- Twelve active completions and one inactive completion; actual progress SQL counts evidence.
insert into public.vocabulary_mission_starts(mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage,status,started_at)
select ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,4,'pathway','meaning','mastery','completed',now()-interval '36 hours'
from generate_series(1,16) n where n<=12 or n=16;
insert into public.vocabulary_missions(mission_id,student_id,unit_number,mission_kind,pathway_id,pathway_stage,practice_family,score,set_number,completed_at)
select mission_id,student_id,4,'pathway','meaning','mastery','general_practice',9,1,now()-interval '30 hours'
from public.vocabulary_mission_starts where mission_id::text like '50000000-%';
insert into public.vocabulary_pathway_sets
select id,4,'meaning',1,'maintain',now()-interval '5 days' from public.profiles where id::text like '20000000-%';

do $cohort$
declare a uuid:='40000000-0000-4000-8000-000000000001'; c uuid:='10000000-0000-4000-8000-000000000001'; data jsonb; frozen jsonb;
begin
 data:=public.homework_read(a)->0;
 if data->'summary'->>'assigned'<>'15' or data->'summary'->>'completed'<>'12'
    or data->'summary'->>'overdue'<>'3' or data->'summary'->>'originally_assigned'<>'18'
    or data->'summary'->>'inactive'<>'3' or jsonb_array_length(data->'students')<>18
 then raise exception 'Incorrect 18/15/3 cohort: %',data->'summary'; end if;
 if public.homework_mastered_count(c,4,'meaning',null)<>15
    or (select count(*) from public.homework_mastered_students(c,4,'meaning',null))<>15
 then raise exception 'Inactive students included in mastery'; end if;
 update public.profiles set active=true where id='20000000-0000-4000-8000-000000000016';
 data:=public.homework_read(a)->0;
 if data->'summary'->>'assigned'<>'16' or data->'summary'->>'completed'<>'13'
 then raise exception 'Reactivation did not restore cohort'; end if;
 update public.student_class_memberships set ended_at=clock_timestamp() where student_id='20000000-0000-4000-8000-000000000016';
 data:=public.homework_read(a)->0;
 if data->'summary'->>'assigned'<>'15' or data->'summary'->>'completed'<>'12'
    or data->'summary'->>'transferred'<>'1' then raise exception 'Transfer not excluded'; end if;
 perform public.homework_manage(a,'archive');
 frozen:=public.homework_read(a)->0;
 if frozen->'summary' is distinct from data->'summary' or frozen->'students' is distinct from data->'students'
 then raise exception 'New closure failed to preserve final eligible cohort and evidence'; end if;
 update public.profiles set active=false where id::text like '20000000-%';
 if public.homework_read(a)->0 is distinct from frozen then raise exception 'New archive drifted'; end if;
 if exists(select 1 from original_archive_copy old join private.homework_archive_snapshots new using(assignment_id)
   where old.summary is distinct from new.summary or old.students is distinct from new.students)
 then raise exception 'Existing archive changed'; end if;
end $cohort$;
select 'HOMEWORK_ACTIVE_MEMBERSHIP_SYNTHETIC_PASS' as result;
