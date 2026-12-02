-- Snapshot only. The switchover must stop legacy wallet writers before
-- invoking capture_legacy_balance, under the same transaction boundary.
create table vocabulary_xp_private.legacy_baselines (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  earned_xp bigint not null check (earned_xp >= 0),
  spent_xp bigint not null check (spent_xp between 0 and earned_xp),
  captured_at timestamptz not null default clock_timestamp()
);
alter table vocabulary_xp_private.legacy_baselines enable row level security;
revoke all on vocabulary_xp_private.legacy_baselines from public, anon, authenticated, service_role;

create function vocabulary_xp_private.capture_legacy_balance(p_student_id uuid)
returns vocabulary_xp_private.legacy_baselines
language plpgsql
set search_path = ''
as $$
declare
  baseline vocabulary_xp_private.legacy_baselines;
begin
  -- Share the lock already used by wallet sync and purchases. An absent wallet
  -- must be initialized by the eventual cutover transaction before capture.
  perform 1 from public.vocabulary_reward_wallets
    where student_id = p_student_id for update;
  if not found then raise exception 'Wallet must exist before XP cutover'; end if;

  insert into vocabulary_xp_private.legacy_baselines(student_id, earned_xp, spent_xp)
  select student_id, verified_earned_xp, spent_xp
  from public.vocabulary_reward_wallets where student_id = p_student_id
  on conflict (student_id) do nothing;

  select * into strict baseline
  from vocabulary_xp_private.legacy_baselines where student_id = p_student_id;
  return baseline;
end;
$$;
revoke all on function vocabulary_xp_private.capture_legacy_balance(uuid)
  from public, anon, authenticated, service_role;
