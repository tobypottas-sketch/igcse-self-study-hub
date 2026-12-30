-- This foundation installs a fence but starts no cutovers. Do not invoke the
-- private cutover primitive until the ledger settlement and audit are wired.
create table vocabulary_xp_private.writer_boundaries (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  started_at timestamptz
);
alter table vocabulary_xp_private.writer_boundaries enable row level security;
revoke all on vocabulary_xp_private.writer_boundaries from public, anon, authenticated, service_role;

create table vocabulary_xp_private.learning_commits (
  commit_sequence bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  source text not null check (source in ('mission', 'adaptive_completion')),
  source_id uuid not null,
  evidence jsonb not null,
  captured_at timestamptz not null default clock_timestamp(),
  unique (student_id, source, source_id)
);
create index vocabulary_xp_learning_commits_student_sequence
  on vocabulary_xp_private.learning_commits(student_id, commit_sequence);
alter table vocabulary_xp_private.learning_commits enable row level security;
revoke all on vocabulary_xp_private.learning_commits from public, anon, authenticated, service_role;

-- Learning takes only this lock. Any transaction requiring a wallet and the
-- boundary must lock the wallet first. A row lock also ensures a conflicting
-- change fails under a stale repeatable-read snapshot instead of reading it.
create function vocabulary_xp_private.lock_writer_boundary(p_student_id uuid)
returns timestamptz language plpgsql set search_path = '' as $$
declare
  started timestamptz;
begin
  insert into vocabulary_xp_private.writer_boundaries(student_id)
    values (p_student_id) on conflict (student_id) do nothing;
  select started_at into strict started
    from vocabulary_xp_private.writer_boundaries
    where student_id = p_student_id for update;
  return started;
end;
$$;

create function vocabulary_xp_private.initialize_boundary_internal(p_student_id uuid)
returns timestamptz language plpgsql set search_path = '' as $$
declare
  started timestamptz;
  earned bigint;
  spent bigint;
  baseline vocabulary_xp_private.legacy_baselines;
begin
  -- A missing wallet is not proof of an empty earning history.
  select verified_earned_xp, spent_xp into strict earned, spent
    from public.vocabulary_reward_wallets where student_id = p_student_id for update;
  started := vocabulary_xp_private.lock_writer_boundary(p_student_id);
  if started is not null then return started; end if;

  baseline := vocabulary_xp_private.capture_legacy_balance(p_student_id);
  if baseline.earned_xp <> earned or baseline.spent_xp <> spent then
    raise exception 'XP cutover requires a current opening balance';
  end if;
  update vocabulary_xp_private.writer_boundaries
    set started_at = clock_timestamp()
    where student_id = p_student_id returning started_at into strict started;
  return started;
end;
$$;

create function vocabulary_xp_private.capture_learning_commit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  event_id uuid;
  evidence jsonb;
begin
  -- Preserve original evidence from verified Unit 4 adaptive completions
  -- even before cutover. This records learning only. Credit settlement and
  -- the wallet boundary still require an explicit cutover.
  if vocabulary_xp_private.lock_writer_boundary(new.student_id) is null then
    if tg_argv[0] <> 'adaptive_completion' then return new; end if;
    if new.unit_number <> 4 or new.classification <> 'verified_accelerated' then
      return new;
    end if;
  end if;

  if tg_argv[0] = 'mission' then
    event_id := new.mission_id;
    -- The existing mission trigger sets the phase/Set on the stored row.
    select to_jsonb(m) into strict evidence from public.vocabulary_missions m
      where m.mission_id = new.mission_id and m.student_id = new.student_id;
  else
    event_id := new.challenge_id;
    select to_jsonb(new) || jsonb_build_object('membership_snapshot', c.membership_snapshot)
      into strict evidence from public.vocabulary_adaptive_challenges c
      where c.challenge_id = new.challenge_id and c.student_id = new.student_id;
  end if;

  insert into vocabulary_xp_private.learning_commits(student_id, source, source_id, evidence)
    values (new.student_id, tg_argv[0], event_id, evidence);
  return new;
end;
$$;

create trigger vocabulary_xp_capture_mission
  after insert on public.vocabulary_missions
  for each row execute function vocabulary_xp_private.capture_learning_commit('mission');
create trigger vocabulary_xp_capture_adaptive_completion
  after insert on public.vocabulary_adaptive_completions
  for each row execute function vocabulary_xp_private.capture_learning_commit('adaptive_completion');

-- Both legacy funding routes and any future settlement mutate the same earned
-- column. Purchases update spent XP independently under the wallet row lock.
create function vocabulary_xp_private.guard_wallet_earned()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  entitled bigint;
begin
  if new.verified_earned_xp = old.verified_earned_xp then return new; end if;
  if vocabulary_xp_private.lock_writer_boundary(new.student_id) is null then
    return new;
  end if;

  select b.earned_xp + coalesce(sum(c.xp), 0) into strict entitled
    from vocabulary_xp_private.legacy_baselines b
    left join vocabulary_xp_private.credits c on c.student_id = b.student_id
    where b.student_id = new.student_id
    group by b.earned_xp;
  if new.verified_earned_xp <> entitled or entitled < old.verified_earned_xp then
    raise exception 'Wallet earned XP must match the opening balance plus ledger credit';
  end if;
  return new;
end;
$$;

create trigger vocabulary_xp_enforce_earned_balance
  before update of verified_earned_xp on public.vocabulary_reward_wallets
  for each row execute function vocabulary_xp_private.guard_wallet_earned();

revoke all on function vocabulary_xp_private.lock_writer_boundary(uuid),
  vocabulary_xp_private.initialize_boundary_internal(uuid), vocabulary_xp_private.capture_learning_commit(),
  vocabulary_xp_private.guard_wallet_earned() from public, anon, authenticated, service_role;
