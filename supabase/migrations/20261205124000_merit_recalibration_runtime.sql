-- Prepare compatible writers and readers without activating the policy.
create table private.merit_v2_policy (
  singleton boolean primary key default true check (singleton),
  mode text not null check (mode in ('legacy','active','frozen')),
  cutoff timestamptz,
  frozen_at timestamptz
);
insert into private.merit_v2_policy(mode) values ('legacy');
revoke all on private.merit_v2_policy from public,anon,authenticated,service_role;

create function private.merit_v2_mode() returns text
language sql stable set search_path='' as $$
  select mode from private.merit_v2_policy where singleton
$$;

create function private.merit_v2_finish() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_members text[];
  v_cutoff timestamptz;
begin
  select cutoff into v_cutoff from private.merit_v2_policy where singleton and mode='active';
  if v_cutoff is null then return new; end if;
  if tg_table_name='vocabulary_adaptive_completions' then
    if new.classification <> 'verified_accelerated' then return new; end if;
  elsif new.status <> 'maintain' then
    return new;
  end if;

  -- Writers already verify attempts. Recheck this specific published set,
  -- including the adaptive snapshot, at the earning boundary.
  select array_agg(m.occurrence_id order by m.position)
  into v_members
  from public.vocabulary_set_members m
  join public.vocabulary_unit_occurrences o using (occurrence_id,unit_number)
  where m.unit_number=new.unit_number and m.pathway_id=new.pathway_id
    and m.set_number=new.set_number and o.active and o.status='live';
  if cardinality(v_members) is distinct from 10 then return new; end if;

  if tg_table_name='vocabulary_adaptive_completions' then
    if not exists (
      select 1 from public.vocabulary_adaptive_challenges c
      where c.challenge_id=new.challenge_id and c.student_id=new.student_id
        and c.unit_number=new.unit_number and c.pathway_id=new.pathway_id
        and c.set_number=new.set_number and c.route_version=new.route_version
        and c.membership_snapshot=v_members
    ) then return new; end if;
  end if;

  -- Only post-cutover learners lack an opening. The cutover locks and
  -- verifies the complete profile roster before switching the policy.
  insert into private.merit_v2_openings
    (student_id,cutoff,source_digest,awarded_numbers,protected_numbers,high_water,progress_fifteenths)
  values (new.student_id,v_cutoff,repeat('0',64),'{}','{}',0,0)
  on conflict (student_id) do nothing;
  insert into private.merit_v2_wallets values(new.student_id,0,0)
  on conflict (student_id) do nothing;
  perform private.record_merit_v2_set(new.student_id,new.unit_number,new.pathway_id,new.set_number,
    case when tg_table_name='vocabulary_pathway_sets' then 'standard' else 'adaptive' end);
  return new;
end $$;
create trigger merit_v2_standard_completion after update of status on public.vocabulary_pathway_sets
for each row when (new.status='maintain' and old.status is distinct from new.status)
execute function private.merit_v2_finish();
create trigger merit_v2_adaptive_completion after insert on public.vocabulary_adaptive_completions
for each row when (new.classification='verified_accelerated') execute function private.merit_v2_finish();

create function private.merit_v2_allowed(p_actor uuid,p_student uuid) returns boolean
language sql stable set search_path='' as $$
  select exists (
    select 1 from public.profiles a
    join public.student_class_memberships m on m.student_id=p_student and m.ended_at is null
    join public.profiles s on s.id=m.student_id and s.active and s.role='student'
    join public.classes c on c.id=m.class_id and c.active
    where a.id=p_actor and a.active and not a.must_change_password and
      (a.role='admin' or (a.role='teacher' and exists (
        select 1 from public.teacher_classes t where t.teacher_id=a.id and t.class_id=c.id
      )))
  )
$$;

create function private.merit_v2_guard_award() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if private.merit_v2_mode()='legacy' then return new; end if;
  if not private.merit_v2_allowed(new.awarded_by,new.student_id) then
    raise exception 'Merit approval access denied' using errcode='42501';
  end if;
  if not (new.merit_number=any(private.merit_v2_pending_numbers(new.student_id)))
    and not exists(select 1 from public.vocabulary_merit_awards a
      where (a.student_id,a.merit_number)=(new.student_id,new.merit_number)) then
    raise exception 'Merit selection changed' using errcode='22023';
  end if;
  return new;
end $$;
create trigger merit_v2_guard_award before insert on public.vocabulary_merit_awards
for each row execute function private.merit_v2_guard_award();
alter table public.vocabulary_merit_awards drop constraint vocabulary_merit_awards_merit_number_check,
  add constraint vocabulary_merit_awards_merit_number_check check (merit_number>0);

-- Both confirmation forms submit this same selection. Validate all entries
-- before inserting any, and preserve existing attribution on a retry.
create function public.confirm_numbered_merits(p_actor uuid,p_entries jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_mode text;
  v_entry record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Merit approval access denied' using errcode='42501';
  end if;
  lock table public.profiles,public.classes,public.student_class_memberships,public.teacher_classes in share mode nowait;
  -- Acquire the award writer lock before reading the policy. An activation
  -- already holding its SHARE lock must finish before this transaction enters.
  lock table public.vocabulary_merit_awards in row exclusive mode nowait;
  v_mode:=private.merit_v2_mode();
  if v_mode='legacy' then return null; end if;
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) not between 1 and 1024 then
    raise exception 'Invalid merit selection' using errcode='22023';
  end if;

  for v_entry in select distinct "studentId" student from
    jsonb_to_recordset(p_entries) as x("studentId" uuid,number integer) order by 1 loop
    if not private.merit_v2_allowed(p_actor,v_entry.student) then
      raise exception 'Merit approval access denied' using errcode='42501';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('vocabulary_merit:'||v_entry.student::text,0));
  end loop;
  if exists (
    select 1 from jsonb_to_recordset(p_entries) as x("studentId" uuid,number integer)
    where x.number is null or x.number<1 or not (
      x.number=any(private.merit_v2_pending_numbers(x."studentId")) or exists(
        select 1 from public.vocabulary_merit_awards a where (a.student_id,a.merit_number)=(x."studentId",x.number)
      )
    )
  ) then return jsonb_build_object('changed',true); end if;

  insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
    select distinct x."studentId",x.number,p_actor
    from jsonb_to_recordset(p_entries) as x("studentId" uuid,number integer)
    order by 1,2 on conflict (student_id,merit_number) do nothing;
  return jsonb_build_object('ok',true,'recordedCount',(
    select count(*) from (select distinct value from jsonb_array_elements(p_entries)) n));
end $$;

create function private.merit_v2_balance(p_student uuid,p_mode text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('mode',p_mode,
    'pendingNumbers',private.merit_v2_pending_numbers(p_student),
    'awarded',(select count(*) from public.vocabulary_merit_awards where student_id=p_student),
    'creditFifteenths',coalesce((select credit_fifteenths from private.merit_v2_wallets where student_id=p_student),0),
    'earnedToday',(select count(*) from private.merit_v2_earnings where student_id=p_student
      and school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date))
$$;

create function public.read_student_numbered_merits() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_mode text:=private.merit_v2_mode();
begin
  if not exists(select 1 from public.profiles where id=auth.uid()
    and role='student' and active and not must_change_password) then
    raise exception 'Merit balance access denied' using errcode='42501';
  end if;
  if v_mode='legacy' then return null; end if;
  return private.merit_v2_balance(auth.uid(),v_mode);
end $$;

create function public.read_staff_numbered_merits(p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_role text;
  v_mode text:=private.merit_v2_mode();
begin
  select role::text into v_role from public.profiles where id=v_actor and active
    and not must_change_password and role in ('teacher','admin');
  if v_role is null or p_all is null or (p_all and v_role<>'admin') then
    raise exception 'Merit review access denied' using errcode='42501';
  end if;
  if v_mode='legacy' then return null; end if;
  return (
    with assigned as materialized (
      select c.id from public.teacher_classes t join public.classes c on c.id=t.class_id
      where t.teacher_id=v_actor and c.active
    ), roster as (
      select distinct on (p.id) p.id,p.display_name,c.class_name
      from public.student_class_memberships m
      join public.profiles p on p.id=m.student_id and p.active and p.role='student'
      join public.classes c on c.id=m.class_id and c.active
      where m.ended_at is null and (p_all or c.id in (select id from assigned))
      order by p.id,c.id
    )
    select jsonb_build_object('mode',v_mode,'assignedClassCount',(select count(*) from assigned),
      'students',coalesce(jsonb_agg(jsonb_build_object(
        'studentId',r.id,'displayName',r.display_name,'className',r.class_name)||
        private.merit_v2_balance(r.id,v_mode) order by r.id),'[]'))
    from roster r
  );
end $$;

-- Keep the existing endpoints so cached clients cannot show legacy
-- entitlements as current. Old clients fail closed on the new response shape.
alter function public.read_conditional_merit_inputs(boolean,text) rename to read_conditional_merit_inputs_legacy;
alter function public.read_fast_merit_inputs(boolean) rename to read_fast_merit_inputs_legacy;
create function public.read_conditional_merit_inputs(p_all boolean default false,p_revision text default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_data jsonb:=public.read_staff_numbered_merits(p_all);
begin
  if v_data is not null then return jsonb_build_object('state','numbered','numbered',v_data); end if;
  return public.read_conditional_merit_inputs_legacy(p_all,p_revision);
end $$;
create function public.read_fast_merit_inputs(p_all boolean default false) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v_data jsonb:=public.read_staff_numbered_merits(p_all);
begin
  if v_data is not null then return jsonb_build_object('state','numbered','numbered',v_data); end if;
  return public.read_fast_merit_inputs_legacy(p_all);
end $$;

-- Rollback freezes new earning and keeps all numbered balances confirmable.
-- It is intentionally terminal for this cutover: a restart needs its own
-- reconciliation for learning completed during the freeze.
create function private.freeze_merit_v2() returns void
language plpgsql set search_path='' as $$
begin
  lock table public.vocabulary_pathway_sets,public.vocabulary_adaptive_completions in share mode nowait;
  update private.merit_v2_policy set mode='frozen',frozen_at=clock_timestamp()
    where singleton and mode='active';
  if not found and private.merit_v2_mode()<>'frozen' then
    raise exception 'Merit policy is not active';
  end if;
end $$;

revoke all on function private.merit_v2_mode(),private.merit_v2_finish(),
  private.merit_v2_allowed(uuid,uuid),private.merit_v2_guard_award(),
  private.merit_v2_balance(uuid,text),private.freeze_merit_v2()
  from public,anon,authenticated,service_role;
revoke all on function public.confirm_numbered_merits(uuid,jsonb),
  public.read_student_numbered_merits(),public.read_staff_numbered_merits(boolean),
  public.read_conditional_merit_inputs(boolean,text),public.read_fast_merit_inputs(boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.confirm_numbered_merits(uuid,jsonb) to service_role;
grant execute on function public.read_student_numbered_merits(),public.read_staff_numbered_merits(boolean),
  public.read_conditional_merit_inputs(boolean,text),public.read_fast_merit_inputs(boolean) to authenticated;
