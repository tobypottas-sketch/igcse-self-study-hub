-- Maintains a transactionally consistent projection of the immutable ledger.
-- The existing credits do not backfill wallet balances or create new awards.
create table vocabulary_xp_private.credit_totals (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  xp bigint not null check (xp > 0)
);
alter table vocabulary_xp_private.credit_totals enable row level security;
revoke all on vocabulary_xp_private.credit_totals from public, anon, authenticated, service_role;

insert into vocabulary_xp_private.credit_totals(student_id, xp)
select student_id, sum(xp) from vocabulary_xp_private.credits group by student_id;

create function vocabulary_xp_private.add_credit_to_total()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into vocabulary_xp_private.credit_totals as totals(student_id, xp)
    values (new.student_id, new.xp)
    on conflict (student_id) do update set xp = totals.xp + excluded.xp;
  return new;
end;
$$;

create trigger vocabulary_xp_update_credit_total
  after insert on vocabulary_xp_private.credits
  for each row execute function vocabulary_xp_private.add_credit_to_total();

-- Lock before inserting any identities. In particular, a conflicting identity
-- must not be locked ahead of the boundary by a competing credits transaction.
create function vocabulary_xp_private.lock_credit_boundary()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if vocabulary_xp_private.lock_writer_boundary(new.student_id) is null then
    raise exception 'An XP earning requires an active writer boundary';
  end if;
  return new;
end;
$$;

create trigger vocabulary_xp_lock_credit_boundary
  before insert on vocabulary_xp_private.credits
  for each row execute function vocabulary_xp_private.lock_credit_boundary();

create function vocabulary_xp_private.wallet_entitlement(p_student_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'openingEarned', b.earned_xp,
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

create or replace function vocabulary_xp_private.guard_wallet_earned()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  entitled bigint;
begin
  if new.verified_earned_xp = old.verified_earned_xp then return new; end if;
  if vocabulary_xp_private.lock_writer_boundary(new.student_id) is null then
    return new;
  end if;
  select b.earned_xp + coalesce(t.xp, 0) into strict entitled
    from vocabulary_xp_private.legacy_baselines b
    left join vocabulary_xp_private.credit_totals t using (student_id)
    where b.student_id = new.student_id;
  if new.verified_earned_xp <> entitled or entitled < old.verified_earned_xp then
    raise exception 'Wallet earned XP must match the opening balance plus ledger credit';
  end if;
  return new;
end;
$$;

create function vocabulary_xp_private.settle_wallet(p_student_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  current_earned bigint;
  entitled bigint;
begin
  select verified_earned_xp into strict current_earned
    from public.vocabulary_reward_wallets where student_id = p_student_id for update;
  if vocabulary_xp_private.lock_writer_boundary(p_student_id) is null then
    raise exception 'Wallet XP cutover has not started';
  end if;
  select b.earned_xp + coalesce(t.xp, 0) into strict entitled
    from vocabulary_xp_private.legacy_baselines b
    left join vocabulary_xp_private.credit_totals t using (student_id)
    where b.student_id = p_student_id;
  if entitled < current_earned then
    raise exception 'Ledger entitlement is below already verified XP';
  end if;
  if entitled > current_earned then
    update public.vocabulary_reward_wallets set verified_earned_xp = entitled, updated_at = now()
      where student_id = p_student_id;
  end if;
  return vocabulary_xp_private.wallet_entitlement(p_student_id);
end;
$$;

revoke all on function vocabulary_xp_private.add_credit_to_total(),
  vocabulary_xp_private.lock_credit_boundary(), vocabulary_xp_private.wallet_entitlement(uuid),
  vocabulary_xp_private.settle_wallet(uuid) from public, anon, authenticated, service_role;
