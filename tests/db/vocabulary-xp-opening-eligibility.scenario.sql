do $$
declare
  fresh uuid := '00000000-0000-0000-0000-000000000201';
  old_account uuid := '00000000-0000-0000-0000-000000000202';
  used_account uuid := '00000000-0000-0000-0000-000000000203';
  active_session uuid := '00000000-0000-0000-0000-000000000204';
  with_evidence uuid := '00000000-0000-0000-0000-000000000205';
  legacy uuid := '00000000-0000-0000-0000-000000000091';
  boundary timestamptz;
begin
  insert into auth.users values
    (fresh, clock_timestamp(), null),
    (old_account, '2000-01-01', null),
    (used_account, clock_timestamp(), clock_timestamp()),
    (active_session, clock_timestamp(), null),
    (with_evidence, clock_timestamp(), null);
  insert into public.profiles values (fresh), (old_account), (used_account), (active_session), (with_evidence);
  insert into auth.sessions values (active_session);
  insert into public.vocabulary_unit_mastery values (with_evidence);

  begin
    perform vocabulary_xp_private.start_empty_cutover(fresh);
    raise exception 'Disabled pilot admitted an account';
  exception when raise_exception then
    if sqlerrm <> 'Fresh XP pilot is paused' then raise; end if;
  end;
  perform vocabulary_xp_private.set_pilot_enabled(true,'Disposable fixture');
  begin
    perform vocabulary_xp_private.start_empty_cutover(fresh);
    raise exception 'Unapproved account cut over';
  exception when raise_exception then
    if sqlerrm <> 'Student is not authorised for the fresh XP pilot' then raise; end if;
  end;
  perform vocabulary_xp_private.set_pilot_account(id,true,'Disposable fixture')
    from public.profiles where id in (fresh,old_account,used_account,active_session,with_evidence);
  boundary := vocabulary_xp_private.start_empty_cutover(fresh);
  if boundary is null or boundary is distinct from vocabulary_xp_private.start_empty_cutover(fresh)
     or vocabulary_xp_private.wallet_entitlement(fresh)->>'openingKind' is distinct from 'prospective_empty'
     or vocabulary_xp_private.wallet_entitlement(fresh)->>'available' is distinct from '0' then
    raise exception 'Qualified account did not get an idempotent empty opening balance';
  end if;
  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
    values (gen_random_uuid(), fresh, 10, 10, clock_timestamp());
  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
    values (gen_random_uuid(), fresh, 10, 8, clock_timestamp());
  if (select array_agg(earning_key order by earning_key) from vocabulary_xp_private.credits
      where student_id = fresh and category = 'achievement')
    is distinct from array['comeback','first_steps','hot_streak','perfect_ten'] then
    raise exception 'Mission achievement identities were missing or duplicated';
  end if;
  if public.vocabulary_xp_individual_wallet(fresh, false)->>'pending' is distinct from '140'
    or public.vocabulary_xp_individual_wallet(fresh, true)->>'pending' is distinct from '0'
    or public.vocabulary_xp_individual_wallet(fresh, false)->>'available' is distinct from '140'
    or public.vocabulary_xp_individual_wallet(old_account, false) is not null
    or has_function_privilege('authenticated', 'public.vocabulary_xp_individual_wallet(uuid,boolean)', 'execute')
    or has_function_privilege('anon', 'public.vocabulary_xp_individual_wallet(uuid,boolean)', 'execute') then
    raise exception 'Individual wallet preview, settlement or access failed';
  end if;
  if vocabulary_xp_private.wallet_entitlement(legacy)->>'historicalMilestones'
      is distinct from 'potential_credit_withheld_unresolved'
    or vocabulary_xp_private.wallet_entitlement(legacy)->>'openingEarned' is distinct from '225' then
    raise exception 'Legacy ambiguity or the exact opening amount was lost';
  end if;
  begin
    perform vocabulary_xp_private.start_empty_cutover(old_account);
    raise exception 'Old account was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Student does not qualify for an empty XP opening balance' then raise; end if;
  end;
  begin
    perform vocabulary_xp_private.start_empty_cutover(used_account);
    raise exception 'Signed-in account was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Student does not qualify for an empty XP opening balance' then raise; end if;
  end;
  begin
    perform vocabulary_xp_private.start_empty_cutover(active_session);
    raise exception 'Account with sign-in session was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Student does not qualify for an empty XP opening balance' then raise; end if;
  end;
  begin
    perform vocabulary_xp_private.start_empty_cutover(with_evidence);
    raise exception 'Account with historical evidence was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Student has prior XP or activity evidence' then raise; end if;
  end;
  perform vocabulary_xp_private.set_pilot_account(legacy,true,'Demonstrate legacy exclusion');
  begin
    perform vocabulary_xp_private.start_empty_cutover(legacy);
    raise exception 'Existing wallet was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Student does not qualify for an empty XP opening balance' then raise; end if;
  end;
  perform vocabulary_xp_private.set_pilot_enabled(false,'Disposable pause test');
  if vocabulary_xp_private.start_empty_cutover(fresh) is distinct from boundary
    or (select count(*) from vocabulary_xp_private.pilot_changes where student_id=fresh and action='cutover')<>1
    or has_function_privilege('service_role','vocabulary_xp_private.set_pilot_enabled(boolean,text)','execute')
    or has_function_privilege('authenticated','vocabulary_xp_private.set_pilot_account(uuid,boolean,text)','execute') then
    raise exception 'Pilot pause changed transitioned status, duplicated audit or exposed control';
  end if;
  perform vocabulary_xp_private.set_pilot_enabled(true,'Continue disposable fixtures');

  if exists (select 1 from public.vocabulary_reward_wallets
      where student_id in (old_account, used_account, active_session, with_evidence))
    or has_function_privilege('service_role', 'vocabulary_xp_private.start_empty_cutover(uuid)', 'execute') then
    raise exception 'Rejected accounts received wallets or an application role can cut students over';
  end if;
end;
$$;
