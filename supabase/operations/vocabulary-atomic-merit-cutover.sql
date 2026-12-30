-- Explicit, separately approved operation. It is intentionally outside migrations.
-- Run only after the batch Edge route and refreshed teacher browser have both been verified.
begin;
do $$
begin
  if to_regprocedure('public.vocabulary_atomic_merit_confirm_batch(uuid,jsonb)') is null then
    raise exception 'Atomic merit batch confirmation is not installed';
  end if;
end $$;
revoke insert on public.vocabulary_merit_awards from authenticated;
commit;
