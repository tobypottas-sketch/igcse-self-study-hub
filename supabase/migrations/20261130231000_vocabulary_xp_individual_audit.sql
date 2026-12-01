-- Read-only and self-scoped. A caller cannot supply an identity or settle XP.
create function public.vocabulary_xp_self_audit()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  student uuid := (select auth.uid());
begin
  if not exists (
    select 1 from public.profiles where id = student and role = 'student' and active
  ) then
    raise exception 'Active student session required';
  end if;
  return vocabulary_xp_private.wallet_entitlement(student);
end;
$$;

revoke all on function public.vocabulary_xp_self_audit() from public, anon, service_role;
grant execute on function public.vocabulary_xp_self_audit() to authenticated;
