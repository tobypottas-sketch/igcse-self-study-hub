-- The existing cohort Edge Functions enforce administrator authentication.
-- Only the server can look up a batch of wallet entitlements.
create function public.vocabulary_xp_cohort_entitlements(p_students uuid[])
returns table(student_id uuid, entitlement jsonb, components jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,e.value,coalesce(parts.amounts,'{}'::jsonb)
  from public.profiles p
  cross join lateral (select vocabulary_xp_private.wallet_entitlement(p.id) as value) e
  left join lateral (
    select jsonb_object_agg(t.category,t.xp) as amounts
    from (select c.category,sum(c.xp) xp from vocabulary_xp_private.credits c
          where c.student_id=p.id group by c.category) t
  ) parts on true
  where p.id=any(p_students) and cardinality(p_students)<=20
    and p.active and p.role='student' and e.value is not null;
$$;

create function public.vocabulary_xp_cohort_settle(p_student uuid,p_expected bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current jsonb;
begin
  perform 1 from public.vocabulary_reward_wallets where student_id=p_student for update;
  perform vocabulary_xp_private.lock_writer_boundary(p_student);
  current := public.vocabulary_xp_individual_wallet(p_student,false);
  if current is null or (current->>'entitledEarned')::bigint is distinct from p_expected then
    raise exception 'Ledger entitlement changed since the cohort audit';
  end if;
  return public.vocabulary_xp_individual_wallet(p_student,true);
end;
$$;

revoke all on function public.vocabulary_xp_cohort_entitlements(uuid[]),
  public.vocabulary_xp_cohort_settle(uuid,bigint) from public,anon,authenticated;
grant execute on function public.vocabulary_xp_cohort_entitlements(uuid[]),
  public.vocabulary_xp_cohort_settle(uuid,bigint) to service_role;
