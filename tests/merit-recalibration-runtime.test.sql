\set ON_ERROR_STOP on
begin;
do $$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema auth;
create schema private;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.role() returns text language sql as $$select current_setting('request.jwt.claim.role',true)$$;
create table public.profiles (id uuid primary key,role text not null,active boolean default true,must_change_password boolean default false,display_name text);
create table public.classes (id uuid primary key,active boolean default true,class_name text);
create table public.student_class_memberships (student_id uuid,class_id uuid,ended_at timestamptz);
create table public.teacher_classes (teacher_id uuid,class_id uuid);
create table public.vocabulary_merit_awards (
  student_id uuid not null,merit_number integer not null check(merit_number between 1 and 1000),
  awarded_by uuid not null, primary key(student_id,merit_number)
);
create table public.vocabulary_pathway_sets (
  student_id uuid,unit_number integer,pathway_id text,set_number integer,status text
);
create table public.vocabulary_adaptive_challenges (
  challenge_id uuid primary key,student_id uuid,unit_number integer,pathway_id text,set_number integer,
  route_version integer,membership_snapshot text[]
);
create table public.vocabulary_adaptive_completions (
  challenge_id uuid,student_id uuid,unit_number integer,pathway_id text,set_number integer,
  route_version integer,classification text
);
create table public.vocabulary_unit_occurrences (occurrence_id text,unit_number integer,active boolean,status text);
create table public.vocabulary_set_members (occurrence_id text,unit_number integer,pathway_id text,set_number integer,position integer);
create function public.read_conditional_merit_inputs(boolean,text) returns jsonb language sql as $$select '{"state":"legacy fixture"}'::jsonb$$;
create function public.read_fast_merit_inputs(boolean) returns jsonb language sql as $$select '{"state":"legacy fixture"}'::jsonb$$;
\ir ../supabase/migrations/20261205123000_merit_recalibration_ledger.sql
\ir ../supabase/migrations/20261205124000_merit_recalibration_runtime.sql
do $$
declare
  s uuid:='00000000-0000-4000-8000-000000000001';
  t uuid:='00000000-0000-4000-8000-000000000002';
  outsider uuid:='00000000-0000-4000-8000-000000000003';
  c uuid:='00000000-0000-4000-8000-000000000004';
  ch uuid:='00000000-0000-4000-8000-000000000005';
  fresh uuid:='00000000-0000-4000-8000-000000000006';
  v_cutoff timestamptz:=clock_timestamp()-interval '1 second';
  awards integer[]:=array(select generate_series(1,16));
  protected integer[]:=array(select generate_series(17,23));
  entries jsonb;
  before_freeze jsonb;
begin
  insert into public.classes values(c,true,'Synthetic class');
  insert into public.profiles(id,role,display_name) values(s,'student','Synthetic learner'),(t,'teacher','Teacher'),(outsider,'teacher','Unassigned');
  insert into public.student_class_memberships values(s,c,null);
  insert into public.teacher_classes values(t,c);
  insert into public.vocabulary_merit_awards select s,n,t from unnest(awards) n;
  insert into public.vocabulary_unit_occurrences
    select 'term'||n,4,true,'live' from generate_series(1,10) n;
  insert into public.vocabulary_set_members
    select 'term'||n,4,'meaning',i,n from generate_series(1,4) i cross join generate_series(1,10) n;
  insert into public.vocabulary_pathway_sets values(s,4,'meaning',1,'active'),(s,4,'meaning',3,'active'),(s,4,'meaning',4,'active');
  perform set_config('request.jwt.claim.sub',t::text,true);
  if public.read_conditional_merit_inputs(false,null)->>'state'<>'legacy fixture' then raise exception 'Legacy compatibility'; end if;

  -- Set 1 was in progress across the boundary. Seven numbered merits predate activation.
  perform private.stage_merit_v2_opening(s,v_cutoff,repeat('a',64),awards,protected,9);
  update private.merit_v2_policy set mode='active',cutoff=v_cutoff where singleton;
  update public.vocabulary_pathway_sets set status='maintain' where student_id=s and set_number=1;
  insert into public.vocabulary_adaptive_challenges
  values(ch,s,4,'meaning',2,1,array(select 'term'||n from generate_series(1,10) n));
  insert into public.vocabulary_adaptive_completions values(ch,s,4,'meaning',2,1,'verified_accelerated');
  -- A replay via the standard writer is still the same logical set.
  insert into public.vocabulary_pathway_sets values(s,4,'meaning',2,'active');
  update public.vocabulary_pathway_sets set status='maintain' where student_id=s and set_number=2;
  if private.merit_v2_pending_numbers(s)<>protected||24
    or (select credit_fifteenths from private.merit_v2_wallets where student_id=s)<>0
    or (select count(*) from private.merit_v2_set_credits where student_id=s)<>2
  then raise exception 'Standard/adaptive earning or legacy balances differ'; end if;

  insert into public.profiles(id,role) values(fresh,'student');
  insert into public.vocabulary_pathway_sets values(fresh,4,'meaning',1,'active');
  update public.vocabulary_pathway_sets set status='maintain' where student_id=fresh;
  if (private.merit_v2_balance(fresh,'active')->>'creditFifteenths')::int<>3 then raise exception 'New learner opening'; end if;

  perform set_config('request.jwt.claim.sub',s::text,true);
  if public.read_student_numbered_merits()->'pendingNumbers'<>to_jsonb(protected||24) then raise exception 'Student view disagrees'; end if;
  begin
    perform public.read_staff_numbered_merits(false);
    raise exception 'Student gained staff access';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',t::text,true);
  if public.read_fast_merit_inputs(false)->'numbered'->'students'->0->'pendingNumbers'<>to_jsonb(protected||24)
  then raise exception 'Staff view disagrees'; end if;
  perform set_config('request.jwt.claim.role','service_role',true);
  select jsonb_agg(jsonb_build_object('studentId',s,'number',n)) into entries from unnest(protected) n;
  begin
    perform public.confirm_numbered_merits(outsider,entries);
    raise exception 'Outside scope confirmation accepted';
  exception when insufficient_privilege then null;
  end;
  if public.confirm_numbered_merits(t,entries||jsonb_build_array(jsonb_build_object('studentId',s,'number',25)))->>'changed'<>'true'
    or private.merit_v2_pending_numbers(s)<>protected||24 then raise exception 'Invalid selection partially awarded'; end if;
  if (public.confirm_numbered_merits(t,entries)->>'recordedCount')::int<>7
    or (public.confirm_numbered_merits(t,entries)->>'recordedCount')::int<>7 then raise exception 'Protected batch or its retry failed'; end if;
  begin
    insert into public.vocabulary_merit_awards values(s,25,t);
    raise exception 'Stale direct write bypassed the ledger';
  exception when invalid_parameter_value then null;
  end;

  before_freeze:=private.merit_v2_balance(s,'frozen');
  perform private.freeze_merit_v2();
  perform private.freeze_merit_v2();
  update public.vocabulary_pathway_sets set status='maintain' where student_id=s and set_number=3;
  if private.merit_v2_balance(s,'frozen')<>before_freeze or private.merit_v2_pending_numbers(s)<>array[24] then
    raise exception 'Rollback altered existing balances';
  end if;
  if public.confirm_numbered_merits(t,jsonb_build_array(jsonb_build_object('studentId',s,'number',24)))->>'ok' is distinct from 'true'
  then raise exception 'New earnings were not confirmable after rollback'; end if;
  if (select count(*) from public.vocabulary_merit_awards where student_id=s and awarded_by=t)<>24
  then raise exception 'Rollback altered award attribution'; end if;
end $$;
rollback;
