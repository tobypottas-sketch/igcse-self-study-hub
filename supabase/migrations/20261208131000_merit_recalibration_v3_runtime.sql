-- Compatible V3 runtime, installed with policy STANDBY.
-- All trusted earners are gated by private.merit_v3_policy.mode='active'.
-- Do not activate except with the approved, transactionally consistent cutover.
-- No direct authenticated/service-role grants to private writing primitives.
alter table private.merit_v2_earnings
  drop constraint merit_v2_earnings_daily_slot_check;
alter table private.merit_v2_earnings
  add constraint merit_v2_earnings_daily_slot_check check (daily_slot>0);

-- Keep V2 live until the V3 snapshot has committed.
create or replace function private.merit_v2_finish() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_members text[];
  v_cutoff timestamptz;
begin
  -- Once V3 is active, V2 ledger remains immutable and readable.
  if (select mode from private.merit_v3_policy where singleton) in ('active','frozen') then return new; end if;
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

-- The trigger is downstream of the existing trusted mission-set progression
-- writer, not simply an unverified mission insert. Idempotency is enforced by
-- the canonical stage identity in merit_v3_stage_credits.
create function private.merit_v3_record_stage(
  p_student uuid,p_unit integer,p_pathway text,p_set integer,
  p_stage text,p_source text,p_evidence uuid
) returns integer
language plpgsql security definer set search_path='' as $$
declare
  v_mode text;
  v_wallet private.merit_v3_wallets%rowtype;
  v_at timestamptz;
  v_day date;
  v_slot integer;
  v_merit integer;
begin
  select mode into strict v_mode from private.merit_v3_policy
    where singleton for share;
  if v_mode <> 'active' then return null; end if;
  if p_source not in ('standard','adaptive') or p_evidence is null
     or p_set is null or p_set<1 or p_stage not in ('recognise','match','apply','recall','mastery') then
    raise exception 'Invalid trusted V3 progression evidence' using errcode='22023';
  end if;
  -- The activation snapshot contains every existing student. A genuinely new
  -- student may be opened lazily only when no earlier merits/credits exist.
  if not exists(select 1 from private.merit_v3_openings where student_id=p_student) then
    if exists(select 1 from private.merit_v2_openings where student_id=p_student)
       or exists(select 1 from public.vocabulary_merit_awards where student_id=p_student) then
      raise exception 'Existing student requires V3 reconciliation' using errcode='40001';
    end if;
    insert into private.merit_v3_openings
      (student_id,activated_at,source_digest,opening_fifteenths,
       v2_wallet_fifteenths,v2_earned_merits,eligible_new_stages,
       original_high_water,reconciled_merits,residual_units)
    select p_student,activated_at,repeat('0',64),0,0,0,0,0,0,0
      from private.merit_v3_policy where singleton
    on conflict(student_id) do nothing;
    insert into private.merit_v3_wallets(student_id,residual_units,high_water)
    values(p_student,0,0) on conflict(student_id) do nothing;
  end if;
  select * into strict v_wallet from private.merit_v3_wallets
    where student_id=p_student for update;
  v_at:=clock_timestamp();
  insert into private.merit_v3_stage_credits
    (student_id,unit_number,pathway_id,set_number,stage,verified_at,source,source_evidence_id)
  values(p_student,p_unit,p_pathway,p_set,p_stage,v_at,p_source,p_evidence)
  on conflict(student_id,unit_number,pathway_id,set_number,stage) do nothing;
  if not found then return null; end if;
  v_wallet.residual_units:=v_wallet.residual_units+15;
  if v_wallet.residual_units>=120 then
    v_wallet.residual_units:=v_wallet.residual_units-120;
    v_wallet.high_water:=v_wallet.high_water+1;
    v_merit:=v_wallet.high_water;
    v_day:=(v_at at time zone 'Asia/Shanghai')::date;
    select coalesce(max(daily_slot),0)+1 into v_slot from private.merit_v3_earnings
      where student_id=p_student and school_day=v_day;
    insert into private.merit_v3_earnings
      (student_id,merit_number,school_day,daily_slot,earned_at,source)
    values(p_student,v_merit,v_day,v_slot,v_at,'prospective');
  end if;
  update private.merit_v3_wallets set residual_units=v_wallet.residual_units,
    high_water=v_wallet.high_water where student_id=p_student;
  return v_merit;
end $$;

create function private.merit_v3_standard_progress() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_stage text;
  v_mission uuid;
  v_members integer;
begin
  if (select mode from private.merit_v3_policy where singleton)<>'active' then return new; end if;
  if new.completed_stages is not distinct from old.completed_stages then return new; end if;
  if new.set_number is null or new.set_number<1
    or new.completed_stages is null or old.completed_stages is null then return new; end if;
  -- A legitimate progression commits precisely one new stage, and the
  -- mission writer records the successful outcome in the same transaction.
  if cardinality(new.completed_stages)<>cardinality(old.completed_stages)+1
     or new.completed_stages[1:cardinality(old.completed_stages)]
        is distinct from old.completed_stages then return new; end if;
  v_stage:=new.completed_stages[cardinality(new.completed_stages)];
  if v_stage not in ('recognise','match','apply','recall','mastery')
     or coalesce(new.history->-1->>'outcome','')<>'pass'
     or coalesce(new.history->-1->>'stage','')<>v_stage then return new; end if;
  if coalesce(new.history->-1->>'missionId','') !~
     '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     then return new; end if;
  v_mission:=(new.history->-1->>'missionId')::uuid;
  if not exists(select 1 from public.vocabulary_missions m
    where m.mission_id=v_mission and m.student_id=new.student_id
      and m.unit_number=new.unit_number and m.pathway_id=new.pathway_id
      and m.set_number=new.set_number and m.pathway_stage=v_stage
      and m.mission_kind='pathway' and m.outcome='pass' and m.score>=8)
    then return new; end if;
  select count(distinct m.occurrence_id) into v_members
    from public.vocabulary_set_members m
    join public.vocabulary_unit_occurrences o
      on o.occurrence_id=m.occurrence_id and o.unit_number=m.unit_number
    where m.unit_number=new.unit_number and m.pathway_id=new.pathway_id
      and m.set_number=new.set_number and o.active and o.status='live';
  if v_members<>10 then return new; end if;
  perform private.merit_v3_record_stage(new.student_id,new.unit_number,
    new.pathway_id,new.set_number,v_stage,'standard',v_mission);
  return new;
end $$;
create trigger merit_v3_standard_progress
  after update of completed_stages on public.vocabulary_pathway_sets
  for each row when (old.completed_stages is distinct from new.completed_stages)
  execute function private.merit_v3_standard_progress();

-- Verified accelerated completion proves Recall and Mastery only:
-- ten distinct correct, typed, unassisted attempts in EACH stage, against
-- immutable challenge assignments and the current published set.
create function private.merit_v3_adaptive_progress() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_members text[];
  v_stage text;
begin
  if (select mode from private.merit_v3_policy where singleton)<>'active'
     or new.status<>'completed_verified'
     or old.status=new.status then return new; end if;
  if new.unit_number<>4 or new.pathway_id not in ('meaning','context')
     or new.route_version<>1 or new.assistance_used
     or new.set_number is null or new.set_number<1 then return new; end if;
  if not exists(select 1 from public.vocabulary_adaptive_completions a
    where a.challenge_id=new.challenge_id and a.student_id=new.student_id
      and a.unit_number=new.unit_number and a.pathway_id=new.pathway_id
      and a.set_number=new.set_number and a.route_version=new.route_version
      and a.classification='verified_accelerated') then return new; end if;
  select array_agg(m.occurrence_id order by m.position) into v_members
    from public.vocabulary_set_members m
    join public.vocabulary_unit_occurrences o
      on o.occurrence_id=m.occurrence_id and o.unit_number=m.unit_number
    where m.unit_number=new.unit_number and m.pathway_id=new.pathway_id
      and m.set_number=new.set_number and o.active and o.status='live';
  if cardinality(v_members) is distinct from 10
     or v_members is distinct from new.membership_snapshot then return new; end if;
  for v_stage in select unnest(array['recall','mastery']::text[]) loop
    if (select count(*) from public.vocabulary_adaptive_assignments q
      join public.vocabulary_adaptive_attempts a
        on a.question_id=q.question_id and a.challenge_id=q.challenge_id
      where q.challenge_id=new.challenge_id and q.stage=v_stage
        and a.student_id=new.student_id and a.correct and a.typed
        and not a.assisted)=10
       and (select count(*) from public.vocabulary_adaptive_assignments
         where challenge_id=new.challenge_id and stage=v_stage)=10 then
      perform private.merit_v3_record_stage(new.student_id,new.unit_number,
        new.pathway_id,new.set_number,v_stage,'adaptive',new.challenge_id);
    else
      raise exception 'Verified adaptive completion lacks stage evidence'
        using errcode='23514';
    end if;
  end loop;
  return new;
end $$;
create trigger merit_v3_adaptive_progress
  after update of status on public.vocabulary_adaptive_challenges
  for each row when (new.status='completed_verified' and old.status is distinct from new.status)
  execute function private.merit_v3_adaptive_progress();

-- Readers and teacher confirmations keep their existing secure entrypoints.
-- V3 earnings are unioned into pending numbers, never auto-confirmed.
create or replace function private.merit_v2_pending_numbers(p_student uuid)
returns integer[] language sql stable set search_path='' as $$
 select coalesce(array_agg(n.merit_number order by n.merit_number),'{}')
 from (
   select unnest(o.protected_numbers) merit_number
     from private.merit_v2_openings o where o.student_id=p_student
   union
   select e.merit_number from private.merit_v2_earnings e where e.student_id=p_student
   union
   select e.merit_number from private.merit_v3_earnings e where e.student_id=p_student
     and exists(select 1 from private.merit_v3_policy where singleton and mode in ('active','frozen'))
 ) n
 where not exists(select 1 from public.vocabulary_merit_awards a
   where a.student_id=p_student and a.merit_number=n.merit_number)
$$;

create or replace function private.merit_v2_balance(p_student uuid,p_mode text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  v_policy text;
  v_credit integer;
  v_today integer;
  v_stages integer;
  v_pending integer[];
  v_awarded integer;
begin
  select mode into v_policy from private.merit_v3_policy where singleton;
  v_pending:=private.merit_v2_pending_numbers(p_student);
  select count(*) into v_awarded from public.vocabulary_merit_awards
    where student_id=p_student;
  if v_policy in ('active','frozen') then
    select residual_units into v_credit from private.merit_v3_wallets
      where student_id=p_student;
    select count(*) into v_today from private.merit_v3_earnings
      where student_id=p_student and source='prospective'
        and school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
    select count(*) into v_stages from private.merit_v3_stage_credits
      where student_id=p_student and source<>'reconciliation'
        and (verified_at at time zone 'Asia/Shanghai')::date=
            (statement_timestamp() at time zone 'Asia/Shanghai')::date;
    return jsonb_build_object(
      'mode',case when v_policy='active' then 'active' else 'frozen' end,
      'policyVersion',3,
      'pendingNumbers',v_pending,'awarded',v_awarded,
      'creditUnits',coalesce(v_credit,0),'meritUnits',120,
      'stageUnits',15,'earnedToday',v_today,
      'newStagesToday',v_stages,
      'exceptionalActivity',v_today>=5);
  end if;
  return jsonb_build_object('mode',p_mode,
    'pendingNumbers',v_pending,'awarded',v_awarded,
    'creditFifteenths',coalesce((select credit_fifteenths
      from private.merit_v2_wallets where student_id=p_student),0),
    'earnedToday',(select count(*) from private.merit_v2_earnings
      where student_id=p_student
        and school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date));
end $$;

revoke all on function private.merit_v3_record_stage(uuid,integer,text,integer,text,text,uuid),
 private.merit_v3_standard_progress(),private.merit_v3_adaptive_progress()
 from public,anon,authenticated,service_role;
