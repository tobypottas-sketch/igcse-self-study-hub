\set ON_ERROR_STOP on
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema auth;
create schema private;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
create table public.profiles(id uuid primary key,role text not null,active boolean default true,
 must_change_password boolean default false,display_name text);
create table public.classes(id uuid primary key,active boolean default true,class_name text);
create table public.student_class_memberships(student_id uuid,class_id uuid,ended_at timestamptz);
create table public.teacher_classes(teacher_id uuid,class_id uuid);
create table public.vocabulary_merit_awards(
 student_id uuid not null,merit_number integer not null check(merit_number between 1 and 1000),
 awarded_by uuid not null,awarded_at timestamptz default clock_timestamp(),
 primary key(student_id,merit_number));
create table public.vocabulary_pathway_sets(student_id uuid,unit_number integer,pathway_id text,
 set_number integer,status text,completed_stages text[] not null default '{}',
 history jsonb not null default '[]'::jsonb);
create table public.vocabulary_missions(mission_id uuid primary key,student_id uuid,
 unit_number int,pathway_id text,set_number int,pathway_stage text,mission_kind text,
 outcome text,score int,recorded_at timestamptz default clock_timestamp());
create table public.vocabulary_adaptive_challenges(
 challenge_id uuid primary key,student_id uuid,unit_number integer,pathway_id text,
 set_number integer,route_version integer,membership_snapshot text[],
 status text default 'open',assistance_used boolean default false);
create table public.vocabulary_adaptive_completions(
 challenge_id uuid,student_id uuid,unit_number integer,pathway_id text,
 set_number integer,route_version integer,classification text,
 verified_at timestamptz not null default clock_timestamp());
create table public.vocabulary_adaptive_assignments(
 question_id uuid primary key,challenge_id uuid,stage text);
create table public.vocabulary_adaptive_attempts(
 question_id uuid,challenge_id uuid,student_id uuid,correct boolean,typed boolean,assisted boolean);
create table public.vocabulary_unit_occurrences(
 occurrence_id text,unit_number int,active boolean,status text);
create table public.vocabulary_set_members(
 occurrence_id text,unit_number int,pathway_id text,set_number int,position int);
create function private.vocabulary_adaptive_membership_is_current(p_challenge uuid)
returns boolean language sql stable set search_path='' as $merit_test$
 select coalesce((
  select c.membership_snapshot=(select array_agg(m.occurrence_id order by m.position)
    from public.vocabulary_set_members m
    join public.vocabulary_unit_occurrences o
      on o.occurrence_id=m.occurrence_id and o.unit_number=m.unit_number
    where m.unit_number=c.unit_number and m.pathway_id=c.pathway_id
      and m.set_number=c.set_number and o.active and o.status='live')
  from public.vocabulary_adaptive_challenges c where c.challenge_id=p_challenge),false)
$merit_test$;

create function public.read_conditional_merit_inputs(boolean,text)
 returns jsonb language sql as $$ select null::jsonb $$;
create function public.read_fast_merit_inputs(boolean)
 returns jsonb language sql as $$ select null::jsonb $$;
\ir ../supabase/migrations/20261205123000_merit_recalibration_ledger.sql
\ir ../supabase/migrations/20261205124000_merit_recalibration_runtime.sql
\ir ../supabase/migrations/20261208130000_merit_recalibration_v3_ledger.sql
\ir ../supabase/migrations/20261208131000_merit_recalibration_v3_runtime.sql
\ir ../supabase/migrations/20261208132000_merit_recalibration_v3_acknowledgement.sql

-- Persistent fixture for a full operator activation/rollback rehearsal.
do $$
declare
 s uuid:='00000000-0000-4000-8000-000000000001';
 t uuid:='00000000-0000-4000-8000-000000000002';
 c uuid:='00000000-0000-4000-8000-000000000003';
 m uuid;
 stage_name text;
 set_n integer;
begin
 insert into public.profiles(id,role,display_name) values
 (s,'student','Synthetic student'),(t,'teacher','Synthetic teacher');
 insert into public.classes values(c,true,'Synthetic class');
 insert into public.teacher_classes values(t,c);
 insert into public.student_class_memberships values(s,c,null);
 insert into public.vocabulary_unit_occurrences select 'term'||n,4,true,'live'
   from generate_series(1,10) n;
 insert into public.vocabulary_set_members
   select 'term'||n,4,'meaning',j,n from generate_series(1,4) j
   cross join generate_series(1,10) n;
 insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number,status)
   select s,4,'meaning',j,'active' from generate_series(1,4) j;
 perform private.stage_merit_v2_opening(s,clock_timestamp()-interval '1 day',
  repeat('a',64),'{}','{}',0);
 update private.merit_v2_policy set mode='active',cutoff=clock_timestamp()-interval '1 day'
  where singleton;
 for i in 1..8 loop
  set_n:=1+(i-1)/5;
  stage_name:=(array['recognise','match','apply','recall','mastery'])[1+mod(i-1,5)];
  m:=gen_random_uuid();
  insert into public.vocabulary_missions
    (mission_id,student_id,unit_number,pathway_id,set_number,
    pathway_stage,mission_kind,outcome,score)
  values(m,s,4,'meaning',set_n,stage_name,'pathway','pass',10);
  update public.vocabulary_pathway_sets
    set completed_stages=completed_stages||stage_name,
    history=history||jsonb_build_array(jsonb_build_object(
     'missionId',m,'stage',stage_name,'outcome','pass','score',10))
    where student_id=s and set_number=set_n;
 end loop;
end $$;
