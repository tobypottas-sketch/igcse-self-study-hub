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


-- Explicit owner-only legacy pilot transition. No migration invokes this.
-- The expected balance is an approval precondition, not a credit instruction.
create function vocabulary_xp_private.start_legacy_cutover(
  p_student uuid,p_expected_earned bigint,p_expected_spent bigint,p_reason text
) returns timestamptz language plpgsql set search_path = '' as $$
declare
  earned bigint;
  spent bigint;
  started timestamptz;
  kind text;
begin
  if coalesce(btrim(p_reason),'')='' or p_expected_earned is null or p_expected_spent is null then
    raise exception 'Explicit legacy cutover approval required';
  end if;
  if not exists(select 1 from public.profiles where id=p_student and active and role='student') then
    raise exception 'Active student required';
  end if;
  select verified_earned_xp,spent_xp into strict earned,spent
    from public.vocabulary_reward_wallets where student_id=p_student for update;
  started := vocabulary_xp_private.lock_writer_boundary(p_student);
  if started is not null then
    select opening_kind into strict kind from vocabulary_xp_private.writer_boundaries where student_id=p_student;
    if kind <> 'legacy_unattributed' then raise exception 'Not a legacy opening'; end if;
    if not exists(select 1 from vocabulary_xp_private.legacy_baselines
      where student_id=p_student and earned_xp=p_expected_earned and spent_xp=p_expected_spent) then
      raise exception 'Legacy opening approval differs from existing snapshot';
    end if;
    return started;
  end if;
  if earned <> p_expected_earned or spent <> p_expected_spent then
    raise exception 'Wallet changed since legacy cutover approval';
  end if;
  started := vocabulary_xp_private.initialize_boundary_internal(p_student);
  insert into vocabulary_xp_private.pilot_changes(action,student_id,reason)
    values('legacy_cutover',p_student,p_reason);
  return started;
end;
$$;
revoke all on function vocabulary_xp_private.start_legacy_cutover(uuid,bigint,bigint,text)
  from public,anon,authenticated,service_role;


-- Release gate: no new accelerated challenge may be issued without a
-- durable opening wallet. Existing standard learning is unaffected.
create function vocabulary_xp_private.require_adaptive_wallet_boundary()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from vocabulary_xp_private.writer_boundaries b
    join vocabulary_xp_private.legacy_baselines l on l.student_id=b.student_id
    where b.student_id=new.student_id and b.started_at is not null
  ) then
    raise exception 'Adaptive XP wallet transition required' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function vocabulary_xp_private.require_adaptive_wallet_boundary()
  from public,anon,authenticated,service_role;
create trigger require_adaptive_wallet_boundary
before insert on public.vocabulary_adaptive_challenges
for each row execute function vocabulary_xp_private.require_adaptive_wallet_boundary();
