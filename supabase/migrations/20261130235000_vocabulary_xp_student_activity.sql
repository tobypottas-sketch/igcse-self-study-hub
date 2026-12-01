-- Award history includes only a category, XP and time. Internal earning keys,
-- reconciliation candidates and any other learner are excluded.
create function public.vocabulary_xp_student_activity()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'earned',(e.wallet->>'entitledEarned')::bigint,
    'spent',(e.wallet->>'spent')::bigint,
    'available',(e.wallet->>'available')::bigint,
    'pending',(e.wallet->>'pending')::bigint,
    'recentAwards',coalesce((
      select jsonb_agg(jsonb_build_object('category',a.category,'xp',a.xp,'awardedAt',a.recorded_at)
        order by a.recorded_at desc,a.category,a.earning_key)
      from (select c.category,c.xp,c.recorded_at,c.earning_key
            from vocabulary_xp_private.credits c where c.student_id=p.id
            order by c.recorded_at desc,c.category,c.earning_key limit 10) a
    ),'[]'::jsonb)
  )
  from public.profiles p
  cross join lateral (select vocabulary_xp_private.wallet_entitlement(p.id) as wallet) e
  where p.id=(select auth.uid()) and p.active and p.role='student' and e.wallet is not null;
$$;
revoke all on function public.vocabulary_xp_student_activity() from public,anon,service_role;
grant execute on function public.vocabulary_xp_student_activity() to authenticated;
