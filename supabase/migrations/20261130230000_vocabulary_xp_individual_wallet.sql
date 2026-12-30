-- Called only by the server after it has verified the active student session.
-- An inactive boundary returns null so unchanged wallets keep the legacy path.
create function public.vocabulary_xp_individual_wallet(p_student_id uuid, p_settle boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.profiles where id = p_student_id and role = 'student' and active
  ) then
    raise exception 'Invalid student';
  end if;
  if not exists (
    select 1 from vocabulary_xp_private.writer_boundaries
    where student_id = p_student_id and started_at is not null
  ) then
    return null;
  end if;
  if p_settle is true then
    return vocabulary_xp_private.settle_wallet(p_student_id);
  end if;
  return vocabulary_xp_private.wallet_entitlement(p_student_id);
end;
$$;

revoke all on function public.vocabulary_xp_individual_wallet(uuid, boolean) from public, anon, authenticated;
grant execute on function public.vocabulary_xp_individual_wallet(uuid, boolean) to service_role;
