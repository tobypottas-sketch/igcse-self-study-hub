-- Records when prospective empty-wallet eligibility became available. No
-- existing account can qualify based on missing historical records alone.
create table vocabulary_xp_private.opening_policy (
  singleton boolean primary key default true check (singleton),
  installed_at timestamptz not null default clock_timestamp()
);
insert into vocabulary_xp_private.opening_policy default values;
alter table vocabulary_xp_private.opening_policy enable row level security;
revoke all on vocabulary_xp_private.opening_policy from public, anon, authenticated, service_role;

alter table vocabulary_xp_private.writer_boundaries
  add column opening_kind text not null default 'legacy_unattributed'
    check (opening_kind in ('legacy_unattributed', 'prospective_empty'));

-- The owner may provision a genuinely new learner before their first sign-in.
-- Old accounts, missing Auth rows, pre-existing wallets, and any observed
-- activity require the legacy path. This function is never called on install.
create function vocabulary_xp_private.start_empty_cutover(p_student_id uuid)
returns timestamptz language plpgsql set search_path = '' as $$
declare
  created timestamptz;
  signed_in timestamptz;
  installed timestamptz;
  started timestamptz;
begin
  select started_at into started from vocabulary_xp_private.writer_boundaries
    where student_id = p_student_id and opening_kind = 'prospective_empty';
  if started is not null then return started; end if;

  select created_at, last_sign_in_at into created, signed_in
    from auth.users where id = p_student_id for update;
  select installed_at into strict installed from vocabulary_xp_private.opening_policy;
  if created is null or created < installed or signed_in is not null
    or not exists (select 1 from public.profiles where id = p_student_id and role = 'student' and active)
    or exists (select 1 from auth.sessions where user_id = p_student_id) then
    raise exception 'Student does not qualify for an empty XP opening balance';
  end if;

  insert into public.vocabulary_reward_wallets(student_id, verified_earned_xp, spent_xp)
    values (p_student_id, 0, 0) on conflict (student_id) do nothing;
  if not found then
    select started_at into started from vocabulary_xp_private.writer_boundaries
      where student_id = p_student_id and opening_kind = 'prospective_empty';
    if started is not null then return started; end if;
    raise exception 'Student already has a wallet; use legacy reconciliation';
  end if;

  -- Preserve the wallet → boundary lock order. A failed eligibility check
  -- rolls back the wallet insert as part of this transaction.
  perform vocabulary_xp_private.lock_writer_boundary(p_student_id);
  if exists (select 1 from public.activity_events where user_id = p_student_id)
    or exists (select 1 from public.vocabulary_mission_starts where student_id = p_student_id)
    or exists (select 1 from public.vocabulary_missions where student_id = p_student_id)
    or exists (select 1 from public.vocabulary_global_mastery where student_id = p_student_id)
    or exists (select 1 from public.vocabulary_unit_mastery where student_id = p_student_id)
    or exists (select 1 from public.vocabulary_adaptive_challenges where student_id = p_student_id)
    or exists (select 1 from vocabulary_xp_private.legacy_baselines where student_id = p_student_id)
    or exists (select 1 from vocabulary_xp_private.credits where student_id = p_student_id) then
    raise exception 'Student has prior XP or activity evidence';
  end if;

  started := vocabulary_xp_private.start_cutover(p_student_id);
  update vocabulary_xp_private.writer_boundaries set opening_kind = 'prospective_empty'
    where student_id = p_student_id;
  return started;
end;
$$;
revoke all on function vocabulary_xp_private.start_empty_cutover(uuid)
  from public, anon, authenticated, service_role;

create or replace function vocabulary_xp_private.wallet_entitlement(p_student_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'openingEarned', b.earned_xp,
    'openingKind', f.opening_kind,
    'historicalMilestones', case when f.opening_kind = 'legacy_unattributed'
      then 'potential_credit_withheld_unresolved' else 'no_legacy_overlap' end,
    'openingSpent', b.spent_xp,
    'cutoverAt', f.started_at,
    'ledgerEarned', coalesce(t.xp, 0),
    'entitledEarned', b.earned_xp + coalesce(t.xp, 0),
    'verifiedEarned', w.verified_earned_xp,
    'pending', b.earned_xp + coalesce(t.xp, 0) - w.verified_earned_xp,
    'spent', w.spent_xp,
    'available', w.verified_earned_xp - w.spent_xp
  )
  from vocabulary_xp_private.writer_boundaries f
  join vocabulary_xp_private.legacy_baselines b using (student_id)
  join public.vocabulary_reward_wallets w using (student_id)
  left join vocabulary_xp_private.credit_totals t using (student_id)
  where f.student_id = p_student_id and f.started_at is not null;
$$;
