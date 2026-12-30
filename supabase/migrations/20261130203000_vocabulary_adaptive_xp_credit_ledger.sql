create schema if not exists vocabulary_xp_private;
revoke all on schema vocabulary_xp_private from public, anon, authenticated, service_role;

-- An award identifies the learning milestone, never the route or Set revision.
-- No application role receives a writer until evidence settlement is wired in.
create table vocabulary_xp_private.credits (
  student_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  earning_key text not null,
  xp integer not null check (xp > 0),
  recorded_at timestamptz not null default transaction_timestamp(),
  primary key (student_id, category, earning_key),
  check (category in (
    'mission', 'personal_best', 'weekly_goal', 'achievement',
    'stage_clear', 'pathway_mastery', 'unit_mastery'
  )),
  check (earning_key ~ '^[a-z0-9][a-z0-9_:/-]{0,159}$')
);

alter table vocabulary_xp_private.credits enable row level security;
revoke all on vocabulary_xp_private.credits from public, anon, authenticated, service_role;

-- For use inside a future authoritative learning transaction. An untrusted
-- request must never supply these keys or XP amounts.
create function vocabulary_xp_private.record_credits(p_student_id uuid, p_awards jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  inserted integer;
begin
  if p_student_id is null or p_awards is null
     or jsonb_typeof(p_awards) is distinct from 'array' then
    raise exception 'Invalid XP award batch';
  end if;
  if jsonb_array_length(p_awards) > 256 then
    raise exception 'XP award batch exceeds limit';
  end if;

  insert into vocabulary_xp_private.credits(student_id, category, earning_key, xp)
  select p_student_id, award.category, award.earning_key, award.xp
  from jsonb_to_recordset(p_awards) as award(category text, earning_key text, xp integer)
  order by award.category, award.earning_key
  on conflict (student_id, category, earning_key) do nothing;
  get diagnostics inserted = row_count;

  -- Detect inconsistent retries and conflicting amounts within one batch.
  -- Raising rolls back all inserts from this call.
  if exists (
    select 1
    from jsonb_to_recordset(p_awards) as award(category text, earning_key text, xp integer)
    join vocabulary_xp_private.credits as credit
      on credit.student_id = p_student_id and credit.category = award.category
      and credit.earning_key = award.earning_key
    where credit.xp is distinct from award.xp
  ) then
    raise exception 'Conflicting XP amount for existing earning identity';
  end if;
  return inserted;
end;
$$;

revoke all on function vocabulary_xp_private.record_credits(uuid,jsonb)
  from public, anon, authenticated, service_role;
