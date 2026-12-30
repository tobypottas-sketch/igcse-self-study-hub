-- Dormant ledger. This migration installs no learning/award triggers, changes
-- no legacy readers, and grants no roles permission to seed or earn merits.
create table private.merit_v2_openings (
  student_id uuid primary key,
  cutoff timestamptz not null,
  source_digest text not null check (source_digest ~ '^[0-9a-f]{64}$'),
  awarded_numbers integer[] not null,
  protected_numbers integer[] not null,
  high_water integer not null check (high_water between 0 and 1000),
  progress_fifteenths integer not null check (progress_fifteenths between 0 and 14)
);

create table private.merit_v2_wallets (
  student_id uuid primary key references private.merit_v2_openings(student_id),
  credit_fifteenths integer not null check (credit_fifteenths >= 0),
  high_water integer not null check (high_water >= 0)
);

-- The logical set is shared by the standard and adaptive routes. A replay,
-- route change or later maintenance of that set cannot earn credit twice.
create table private.merit_v2_set_credits (
  student_id uuid not null references private.merit_v2_openings(student_id),
  unit_number integer not null check (unit_number > 0),
  pathway_id text not null check (pathway_id in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')),
  set_number integer not null check (set_number > 0),
  recorded_at timestamptz not null,
  source text not null check (source in ('legacy','standard','adaptive')),
  primary key (student_id,unit_number,pathway_id,set_number)
);

create table private.merit_v2_earnings (
  student_id uuid not null references private.merit_v2_openings(student_id),
  merit_number integer not null check (merit_number > 0),
  school_day date not null,
  daily_slot integer not null check (daily_slot in (1,2)),
  earned_at timestamptz not null,
  primary key (student_id,merit_number),
  unique (student_id,school_day,daily_slot)
);

revoke all on private.merit_v2_openings,private.merit_v2_wallets,
  private.merit_v2_set_credits,private.merit_v2_earnings from public,anon,authenticated,service_role;

-- A trusted completion adapter must establish eligibility and lock the source
-- transaction before calling this function. There is deliberately no API grant.
-- Award at most one merit per new eligible set, including on later days.
-- Bank excess credit without awarding at midnight or releasing a backlog.
create function private.record_merit_v2_set(
  p_student uuid,p_unit integer,p_pathway text,p_set integer,p_source text
) returns integer language plpgsql set search_path='' as $$
declare
  v_cutoff timestamptz;
  v_at timestamptz;
  v_day date;
  v_wallet private.merit_v2_wallets%rowtype;
  v_today integer;
  v_merit integer;
begin
  if p_source is null or p_source not in ('standard','adaptive') then
    raise exception 'Invalid prospective merit source' using errcode='22023';
  end if;
  select * into strict v_wallet from private.merit_v2_wallets
    where student_id=p_student for update;
  select cutoff into strict v_cutoff from private.merit_v2_openings where student_id=p_student;
  -- Use the serialized earning time, with no caller-controlled backdating.
  v_at:=clock_timestamp();
  if v_at <= v_cutoff then
    raise exception 'Merit completion predates opening' using errcode='22023';
  end if;
  v_day:=(v_at at time zone 'Asia/Shanghai')::date;

  insert into private.merit_v2_set_credits(student_id,unit_number,pathway_id,set_number,recorded_at,source)
  values(p_student,p_unit,p_pathway,p_set,v_at,p_source)
  on conflict (student_id,unit_number,pathway_id,set_number) do nothing;
  if not found then return null; end if;

  select count(*) into v_today from private.merit_v2_earnings
    where student_id=p_student and school_day=v_day;
  v_wallet.credit_fifteenths:=v_wallet.credit_fifteenths+3;
  if v_wallet.credit_fifteenths>=15 and v_today<2 then
    v_wallet.high_water:=v_wallet.high_water+1;
    v_merit:=v_wallet.high_water;
    insert into private.merit_v2_earnings values(p_student,v_merit,v_day,v_today+1,v_at);
    v_wallet.credit_fifteenths:=v_wallet.credit_fifteenths-15;
  end if;
  update private.merit_v2_wallets set credit_fifteenths=v_wallet.credit_fifteenths,
    high_water=v_wallet.high_water where student_id=p_student;
  return v_merit;
end $$;
revoke all on function private.record_merit_v2_set(uuid,integer,text,integer,text)
  from public,anon,authenticated,service_role;

-- Database-owner-only staging primitive. The cutover runner must hold the
-- legacy evidence locks, evaluate the current evidence, and stage in the
-- same transaction. Never trust browser input to this function.
create function private.stage_merit_v2_opening(
  p_student uuid,p_cutoff timestamptz,p_digest text,p_awarded integer[],
  p_protected integer[],p_progress integer
) returns boolean language plpgsql set search_path='' as $$
declare
  v_existing private.merit_v2_openings%rowtype;
  v_awarded integer[];
  v_last_award integer;
  v_high_water integer;
begin
  if p_awarded is null or p_protected is null or array_position(p_awarded,null) is not null
     or array_position(p_protected,null) is not null or not exists(
       select 1 from public.profiles where id=p_student and role='student'
     ) then
    raise exception 'Invalid merit opening' using errcode='22023';
  end if;

  select * into v_existing from private.merit_v2_openings
    where student_id=p_student for update;
  if found then
    if row(v_existing.cutoff,v_existing.source_digest,v_existing.awarded_numbers,
           v_existing.protected_numbers,v_existing.progress_fifteenths)
       is distinct from row(p_cutoff,p_digest,p_awarded,p_protected,p_progress) then
      raise exception 'Merit opening already exists with different evidence' using errcode='22023';
    end if;
    return false;
  end if;

  select coalesce(array_agg(merit_number order by merit_number),'{}') into v_awarded
    from public.vocabulary_merit_awards where student_id=p_student;
  if v_awarded is distinct from p_awarded then
    raise exception 'Award history changed during merit opening' using errcode='40001';
  end if;

  v_last_award:=coalesce(p_awarded[array_length(p_awarded,1)],0);
  v_high_water:=v_last_award+cardinality(p_protected);
  if p_protected is distinct from array(
    select n from generate_series(v_last_award+1,v_high_water) n
  ) then
    raise exception 'Protected merit numbers are not contiguous' using errcode='22023';
  end if;

  insert into private.merit_v2_openings
  values(p_student,p_cutoff,p_digest,p_awarded,p_protected,v_high_water,p_progress);
  insert into private.merit_v2_wallets values(p_student,p_progress,v_high_water);
  insert into private.merit_v2_set_credits
  select p_student,unit_number,pathway_id,set_number,p_cutoff,'legacy'
  from (
    select unit_number,pathway_id,set_number
    from public.vocabulary_pathway_sets
    where student_id=p_student and status='maintain'
    union
    select unit_number,pathway_id,set_number
    from public.vocabulary_adaptive_completions
    where student_id=p_student and classification='verified_accelerated'
  ) consumed;
  return true;
end $$;
revoke all on function private.stage_merit_v2_opening(uuid,timestamptz,text,integer[],integer[],integer)
  from public,anon,authenticated,service_role;

-- The earning cap never limits the amount awaiting teacher confirmation.
-- Scope checks belong at the authorised boundary calling this private read.
create function private.merit_v2_pending_numbers(p_student uuid)
returns integer[] language sql stable set search_path='' as $$
  select coalesce(array_agg(n.merit_number order by n.merit_number),'{}')
  from (
    select unnest(o.protected_numbers) merit_number
    from private.merit_v2_openings o where o.student_id=p_student
    union all
    select e.merit_number from private.merit_v2_earnings e where e.student_id=p_student
  ) n
  where not exists (
    select 1 from public.vocabulary_merit_awards a
    where a.student_id=p_student and a.merit_number=n.merit_number
  )
$$;
revoke all on function private.merit_v2_pending_numbers(uuid) from public,anon,authenticated,service_role;
