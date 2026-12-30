\set ON_ERROR_STOP on
begin;
do $$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema private;
create table public.profiles (id uuid primary key,role text not null);
create table public.vocabulary_merit_awards (
  student_id uuid not null,merit_number integer not null,primary key(student_id,merit_number)
);
create table public.vocabulary_pathway_sets (
  student_id uuid,unit_number integer,pathway_id text,set_number integer,status text
);
create table public.vocabulary_adaptive_completions (
  student_id uuid,unit_number integer,pathway_id text,set_number integer,classification text
);
\ir ../supabase/migrations/20261205123000_merit_recalibration_ledger.sql
do $$
declare
  student uuid:='00000000-0000-0000-0000-000000000001';
  cutoff timestamptz:=clock_timestamp()-interval '1 second';
  today date:=(clock_timestamp() at time zone 'Asia/Shanghai')::date;
  proof text:=repeat('a',64);
  outcome integer;
  actor text;
begin
  insert into public.profiles values(student,'student');
  insert into public.vocabulary_merit_awards values(student,1),(student,3);
  insert into public.vocabulary_pathway_sets values(student,1,'context',1,'maintain');
  insert into public.vocabulary_adaptive_completions values(student,4,'meaning',1,'verified_accelerated');
  begin
    perform private.stage_merit_v2_opening(student,cutoff,proof,array[1],array[2],0);
    raise exception 'Stale award history was accepted';
  exception when serialization_failure then null;
  end;
  if not private.stage_merit_v2_opening(student,cutoff,proof,array[1,3],array[4,5,6],0) then
    raise exception 'Opening was not installed';
  end if;
  if private.stage_merit_v2_opening(student,cutoff,proof,array[1,3],array[4,5,6],0) then
    raise exception 'Opening replayed';
  end if;
  begin
    perform private.stage_merit_v2_opening(student,cutoff,repeat('b',64),array[1,3],array[4,5,6],0);
    raise exception 'Mismatched proof was accepted';
  exception when invalid_parameter_value then null;
  end;
  if private.record_merit_v2_set(student,1,'context',1,'standard') is not null
     or private.record_merit_v2_set(student,4,'meaning',1,'adaptive') is not null
     or (select credit_fifteenths from private.merit_v2_wallets where student_id=student) <> 0 then
    raise exception 'Historical evidence was credited again';
  end if;

  for i in 1..20 loop
    outcome:=private.record_merit_v2_set(student,2,'context',i,'standard');
    if outcome is distinct from (case i when 5 then 7 when 10 then 8 else null end) then
      raise exception 'Unexpected merit outcome at completion %',i;
    end if;
  end loop;
  if private.record_merit_v2_set(student,2,'context',5,'adaptive') is not null
     or (select credit_fifteenths from private.merit_v2_wallets where student_id=student) <> 30
     or (select count(*) from private.merit_v2_earnings where school_day=today) <> 2
     or private.merit_v2_pending_numbers(student)<>array[4,5,6,7,8] then
    raise exception 'Cap, replay, carry-forward or protected pending mismatch';
  end if;

  -- Move fixture earnings to the prior school day. Passage of time alone
  -- creates no awards. One new set can use banked credit for one merit.
  update private.merit_v2_earnings set school_day=today-1,earned_at=earned_at-interval '1 day';
  if private.merit_v2_pending_numbers(student)<>array[4,5,6,7,8]
     or private.record_merit_v2_set(student,2,'context',21,'adaptive') is distinct from 9 then
    raise exception 'Rollover did not require a new eligible completion';
  end if;
  if private.merit_v2_pending_numbers(student)<>array[4,5,6,7,8,9]
     or (select credit_fifteenths from private.merit_v2_wallets where student_id=student) <> 18 then
    raise exception 'Rollover released an unrestricted backlog';
  end if;
  insert into public.vocabulary_merit_awards values(student,4),(student,5),(student,6);
  if private.merit_v2_pending_numbers(student)<>array[7,8,9]
     or (select array_agg(merit_number order by merit_number) from public.vocabulary_merit_awards)
       <>array[1,3,4,5,6] then
    raise exception 'Historical award numbering or pending projection changed';
  end if;
  foreach actor in array array['anon','authenticated','service_role'] loop
    if has_function_privilege(actor,'private.merit_v2_pending_numbers(uuid)','execute')
       or has_function_privilege(actor,'private.record_merit_v2_set(uuid,integer,text,integer,text)','execute')
       or has_function_privilege(actor,'private.stage_merit_v2_opening(uuid,timestamptz,text,integer[],integer[],integer)','execute')
       or has_table_privilege(actor,'private.merit_v2_openings','select')
       or has_table_privilege(actor,'private.merit_v2_earnings','insert') then
      raise exception 'Private ledger exposed to an API role';
    end if;
  end loop;
end $$;
rollback;
