do $$
declare
  id constant uuid := '00000000-0000-4000-8000-000000000786';
  first_snapshot vocabulary_xp_private.legacy_baselines;
  retry_snapshot vocabulary_xp_private.legacy_baselines;
begin
  insert into public.profiles values (id);
  insert into public.vocabulary_reward_wallets values (id, 225, 35);
  first_snapshot := vocabulary_xp_private.capture_legacy_balance(id);
  if first_snapshot.earned_xp <> 225 or first_snapshot.spent_xp <> 35 then
    raise exception 'Baseline differs from wallet';
  end if;
  update public.vocabulary_reward_wallets set spent_xp = 55 where student_id = id;
  retry_snapshot := vocabulary_xp_private.capture_legacy_balance(id);
  if retry_snapshot is distinct from first_snapshot then
    raise exception 'Retry modified the legacy boundary';
  end if;
  if (select spent_xp from public.vocabulary_reward_wallets where student_id = id) <> 55 then
    raise exception 'Capture modified live spending';
  end if;
end;
$$;
