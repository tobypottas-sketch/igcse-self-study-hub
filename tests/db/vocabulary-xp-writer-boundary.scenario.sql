do $$
declare
  student uuid := '00000000-0000-0000-0000-000000000091';
  other_student uuid := '00000000-0000-0000-0000-000000000092';
  before_mission uuid := '00000000-0000-0000-0000-000000000093';
  after_mission uuid := '00000000-0000-0000-0000-000000000094';
  challenge uuid := '00000000-0000-0000-0000-000000000095';
  boundary timestamptz;
  entitlement jsonb;
begin
  insert into public.profiles values (student), (other_student);
  insert into public.vocabulary_reward_wallets values (student, 200, 35), (other_student, 5, 0);
  insert into public.vocabulary_missions values (before_mission, student, 9);
  perform public.sync_verified_vocabulary_reward_wallet(student, 225);
  update public.vocabulary_reward_wallets set spent_xp = 45 where student_id = student;

  boundary := vocabulary_xp_private.initialize_boundary_internal(student);
  if (select row(earned_xp, spent_xp) from vocabulary_xp_private.legacy_baselines
      where student_id = student) is distinct from row(225::bigint, 45::bigint) then
    raise exception 'Cutover failed to preserve wallet';
  end if;

  insert into public.vocabulary_missions values (after_mission, student, 10);
  insert into public.vocabulary_missions values (after_mission, student, 10) on conflict do nothing;
  insert into public.vocabulary_adaptive_challenges values (challenge, student, array['word-a', 'word-b']);
  insert into public.vocabulary_adaptive_completions values (challenge, student);
  update public.vocabulary_adaptive_challenges set membership_snapshot = array['revised'] where challenge_id = challenge;
  if (select array_agg(source_id order by commit_sequence)
      from vocabulary_xp_private.learning_commits where student_id = student)
      is distinct from array[after_mission, challenge] then
    raise exception 'Journal contains historical or duplicate entries, or lost a commit';
  end if;
  if (select evidence->'membership_snapshot' from vocabulary_xp_private.learning_commits
      where source_id = challenge) is distinct from '["word-a","word-b"]'::jsonb then
    raise exception 'Adaptive evidence changed after revision';
  end if;

  begin
    perform public.sync_verified_vocabulary_reward_wallet(student, 300);
    raise exception 'Unsafe legacy update succeeded';
  exception when raise_exception then
    if sqlerrm <> 'Wallet earned XP must match the opening balance plus ledger credit' then raise; end if;
  end;
  perform public.sync_verified_vocabulary_reward_wallet(other_student, 10);
  update public.vocabulary_reward_wallets set spent_xp = 55 where student_id = student;
  perform vocabulary_xp_private.record_credits(student,
    jsonb_build_array(jsonb_build_object('category', 'mission', 'earning_key', after_mission, 'xp', 20)));
  if vocabulary_xp_private.record_credits(student,
    jsonb_build_array(jsonb_build_object('category', 'mission', 'earning_key', after_mission, 'xp', 20))) <> 0 then
    raise exception 'Duplicate credit was inserted';
  end if;
  begin
    perform vocabulary_xp_private.record_credits(student,
      '[{"category":"mission","earning_key":"new-credit","xp":10},
        {"category":"mission","earning_key":"00000000-0000-0000-0000-000000000094","xp":30}]'::jsonb);
    raise exception 'Conflicting credit was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Conflicting XP amount for existing earning identity' then raise; end if;
  end;
  entitlement := vocabulary_xp_private.wallet_entitlement(student);
  if entitlement->>'pending' is distinct from '20'
     or entitlement->>'available' is distinct from '170' then
    raise exception 'Unsettled credit appeared in the available balance';
  end if;
  entitlement := vocabulary_xp_private.settle_wallet(student);
  if entitlement->>'pending' is distinct from '0'
     or entitlement->>'available' is distinct from '190'
     or entitlement is distinct from vocabulary_xp_private.settle_wallet(student) then
    raise exception 'Settlement did not reconcile or changed on retry';
  end if;
  if (select row(verified_earned_xp, spent_xp) from public.vocabulary_reward_wallets
      where student_id = student) is distinct from row(245::bigint, 55::bigint) then
    raise exception 'Ledger reconciliation or subsequent spending failed';
  end if;
  if boundary is distinct from vocabulary_xp_private.initialize_boundary_internal(student) then
    raise exception 'Cutover retry changed its boundary';
  end if;

  begin
    insert into public.vocabulary_missions
      values ('00000000-0000-0000-0000-000000000096', student, 10);
    raise exception 'Simulated failed learning transaction';
  exception when raise_exception then
    if sqlerrm <> 'Simulated failed learning transaction' then raise; end if;
  end;
  if (select count(*) from vocabulary_xp_private.learning_commits where student_id = student) <> 2 then
    raise exception 'Rolled-back evidence survived';
  end if;
end;
$$;

do $$
begin
  if has_function_privilege('service_role', 'vocabulary_xp_private.initialize_boundary_internal(uuid)', 'execute')
     or has_function_privilege('authenticated', 'vocabulary_xp_private.wallet_entitlement(uuid)', 'execute')
     or has_function_privilege('service_role', 'vocabulary_xp_private.settle_wallet(uuid)', 'execute')
     or has_table_privilege('authenticated', 'vocabulary_xp_private.learning_commits', 'select')
     or has_table_privilege('service_role', 'vocabulary_xp_private.writer_boundaries', 'update') then
    raise exception 'XP boundary or evidence journal exposed to an application role';
  end if;
end;
$$;
