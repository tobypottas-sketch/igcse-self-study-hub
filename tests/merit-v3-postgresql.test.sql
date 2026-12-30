\set ON_ERROR_STOP on
begin;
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
\ir ../supabase/migrations/20261211140000_staff_merit_earning_times.sql

do $$
declare
 s uuid:='00000000-0000-4000-8000-000000000001';
 t uuid:='00000000-0000-4000-8000-000000000002';
 x uuid:='00000000-0000-4000-8000-000000000003';
 c uuid:='00000000-0000-4000-8000-000000000004';
 v_mission uuid; v_set int; v_stage text; v_challenge uuid; v_count int;
 v_before timestamptz; v_award_by uuid; v_status jsonb;
 v_counting integer;
begin
 insert into public.profiles(id,role,display_name) values
  (s,'student','Learner'),(t,'teacher','Teacher'),(x,'student','New learner');
 insert into public.classes values(c,true,'Synthetic Class');
 insert into public.student_class_memberships values(s,c,null),(x,c,null);
 insert into public.teacher_classes values(t,c);
 insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
  values(s,1,t),(s,2,t);
 select awarded_at,awarded_by into v_before,v_award_by
  from public.vocabulary_merit_awards where student_id=s and merit_number=1;
 perform private.stage_merit_v2_opening(s,clock_timestamp()-interval '1 hour',
  repeat('a',64),array[1,2],array[3],9);
 update private.merit_v2_policy
  set mode='active',cutoff=clock_timestamp()-interval '1 hour' where singleton;
 -- Synthetic compatible activation fixture, without executing the operator's
 -- production activation routine or changing any real student rows.
 insert into private.merit_v3_openings
  (student_id,activated_at,source_digest,opening_fifteenths,v2_wallet_fifteenths,
   v2_earned_merits,eligible_new_stages,original_high_water,reconciled_merits,residual_units)
  values(s,clock_timestamp(),repeat('b',64),9,9,0,0,3,0,0);
 insert into private.merit_v3_wallets values(s,0,3);
 update private.merit_v3_policy set mode='active',activated_at=clock_timestamp(),
  source_v2_cutoff=(select cutoff from private.merit_v2_policy where singleton)
  where singleton;
 if (select daily_slot from private.merit_v2_earnings limit 1) is not null then
  raise exception 'Synthetic setup produced unexpected V2 earnings';
 end if;
 -- Published ten-member set identity for every synthetic logical set.
 insert into public.vocabulary_unit_occurrences
  select 'term'||n,4,true,'live' from generate_series(1,10) n;
 insert into public.vocabulary_set_members
  select 'term'||n,4,'meaning',i,n from generate_series(1,11) i
  cross join generate_series(1,10) n;
 insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number,status)
  select s,4,'meaning',i,'active' from generate_series(1,11) i;
 for i in 1..48 loop
  v_set:=1+(i-1)/5;
  v_stage:=(array['recognise','match','apply','recall','mastery'])[1+mod(i-1,5)];
  v_mission:=gen_random_uuid();
  insert into public.vocabulary_missions
   (mission_id,student_id,unit_number,pathway_id,set_number,pathway_stage,mission_kind,outcome,score)
  values(v_mission,s,4,'meaning',v_set,v_stage,'pathway','pass',10);
  update public.vocabulary_pathway_sets
   set completed_stages=completed_stages||v_stage,
    history=history||jsonb_build_array(jsonb_build_object(
     'missionId',v_mission,'stage',v_stage,'outcome','pass','score',10))
   where student_id=s and set_number=v_set;
  if i=40 then
   v_counting:=(private.merit_v2_balance(s,'active')->>'earnedToday')::integer;
   if v_counting<>5 then raise exception 'Five merits should be review-only'; end if;
  end if;
 end loop;
 if (select count(*) from private.merit_v3_stage_credits where student_id=s)<>48
  or (select count(*) from private.merit_v3_earnings where student_id=s)<>6
  or (select residual_units from private.merit_v3_wallets where student_id=s)<>0
  or (select high_water from private.merit_v3_wallets where student_id=s)<>9
 then raise exception 'Uncapped 48-stage earning failed'; end if;
 if not (private.merit_v2_balance(s,'active')->>'exceptionalActivity')::boolean
 then raise exception 'Exceptional activity must be flagged'; end if;
 -- No V2 fallback earnings were created after V3 activation.
 if (select count(*) from private.merit_v2_earnings)<>0 then
  raise exception 'V2 earned alongside V3'; end if;
 -- Replaying an already completed logical stage yields no new credit.
 update public.vocabulary_pathway_sets
  set completed_stages=completed_stages,history=history
  where student_id=s and set_number=1;
 if (select count(*) from private.merit_v3_stage_credits where student_id=s)<>48
 then raise exception 'Stage replay duplicated credit'; end if;
 -- Complete verified accelerated challenge on previously standard-credited
 -- Set 1. Both adaptive stages must remain covered by the canonical PK.
 v_challenge:=gen_random_uuid();
 insert into public.vocabulary_adaptive_challenges
  (challenge_id,student_id,unit_number,pathway_id,set_number,route_version,membership_snapshot)
  values(v_challenge,s,4,'meaning',1,1,
   array(select 'term'||n from generate_series(1,10) n));
 insert into public.vocabulary_adaptive_completions
  (challenge_id,student_id,unit_number,pathway_id,set_number,route_version,classification)
 values(v_challenge,s,4,'meaning',1,1,'verified_accelerated');
 insert into public.vocabulary_adaptive_assignments(question_id,challenge_id,stage)
 select gen_random_uuid(),v_challenge,st.stage
 from (values('recall'),('mastery')) st(stage) cross join generate_series(1,10);
 insert into public.vocabulary_adaptive_attempts
  select question_id,challenge_id,s,true,true,false
  from public.vocabulary_adaptive_assignments where challenge_id=v_challenge;
 update public.vocabulary_adaptive_challenges
 set status='completed_verified' where challenge_id=v_challenge;
 if (select count(*) from private.merit_v3_stage_credits where student_id=s)<>48
 then raise exception 'Adaptive and standard duplicate credit'; end if;
 -- New student gains first-ever V3 opening and one trusted stage.
 v_mission:=gen_random_uuid();
 insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number,status)
 values(x,4,'meaning',1,'active');
 insert into public.vocabulary_missions(mission_id,student_id,unit_number,pathway_id,
  set_number,pathway_stage,mission_kind,outcome,score)
 values(v_mission,x,4,'meaning',1,'recognise','pathway','pass',10);
 update public.vocabulary_pathway_sets
 set completed_stages=array['recognise'],
  history=jsonb_build_array(jsonb_build_object(
    'missionId',v_mission,'stage','recognise','outcome','pass'))
 where student_id=x;
 if not exists(select 1 from private.merit_v3_openings where student_id=x)
  or (select residual_units from private.merit_v3_wallets where student_id=x)<>15
 then raise exception 'New student V3 enrolment failed'; end if;
 -- Original award timestamps and approving teacher are unchanged.
 if (select awarded_at from public.vocabulary_merit_awards
     where student_id=s and merit_number=1)<>v_before
  or (select awarded_by from public.vocabulary_merit_awards
     where student_id=s and merit_number=1)<>v_award_by
 then raise exception 'Historical award attribution changed'; end if;
 perform set_config('request.jwt.claim.sub',s::text,true);
 if (public.read_student_numbered_merits()->>'policyVersion')::int<>3
 then raise exception 'Authenticated V3 student read'; end if;
 perform set_config('request.jwt.claim.role','authenticated',true);
 if not public.acknowledge_vocabulary_merit_v3() then
   raise exception 'Versioned acknowledgement write'; end if;
 if not exists(select 1 from public.vocabulary_merit_v3_acknowledgements
   where student_id=s and version='school-merit-v3-2026-12') then
   raise exception 'Versioned acknowledgement persistence'; end if;
 if not (public.read_student_numbered_merits()->>'meritIntroAcknowledged')::boolean
 then raise exception 'Versioned student acknowledgement read'; end if;
 perform set_config('request.jwt.claim.sub',t::text,true);
 if public.read_staff_numbered_merits(false)->'students'->0->>'studentId' is null
 then raise exception 'Teacher class-scoped merit read'; end if;
 if not exists(select 1 from jsonb_array_elements(public.read_staff_numbered_merits(false)->'students') r
 cross join lateral jsonb_array_elements(r->'pendingEarnings') e
 where r->>'studentId'=s::text and e->>'source'='earned' and (e->>'earnedAt')::timestamptz=(select earned_at from private.merit_v3_earnings where student_id=s and merit_number=(e->>'number')::int))
 then raise exception 'Pending merit timestamp missing or mismatched'; end if;
 if exists(select 1 from jsonb_array_elements(public.read_staff_numbered_merits(false)->'students') r
 cross join lateral jsonb_array_elements(r->'pendingEarnings') e where not (r->'pendingNumbers' @> jsonb_build_array((e->>'number')::int)))
 then raise exception 'Nonpending merit timestamps exposed'; end if;
 if (select count(*) from public.vocabulary_merit_awards where student_id=s)<>2
 then raise exception 'Pending V3 merits were accidentally confirmed'; end if;
 if (select residual_units from private.merit_v3_reconcile_units(9,9,0,0))<>72
 then raise exception 'Invalid SQL exact-reconciliation function'; end if;
end $$;
rollback;
