do $$
declare
  student uuid := '00000000-0000-0000-0000-000000000301';
  challenge uuid := '00000000-0000-0000-0000-000000000302';
  ids text[] := array(select 'u4_test_'||i from generate_series(1,10) i);
  cleared jsonb := '{"completedStages":["recognise","match","apply","recall","mastery"]}';
  pathway text;
  target text;
begin
  insert into auth.users values(student, clock_timestamp(), null);
  insert into public.profiles values(student);
  perform vocabulary_xp_private.set_pilot_account(student,true,'Disposable fixture');
  perform vocabulary_xp_private.start_empty_cutover(student);
  insert into public.vocabulary_unit_occurrences(occurrence_id,unit_number)
    select id,4 from unnest(ids||array['u4_replacement']) as words(id);
  foreach pathway in array array['meaning','context','word_families','paraphrasing','precision_use','spelling_recall'] loop
    insert into public.vocabulary_set_members
      select 4,pathway,1,n::integer,id from unnest(ids) with ordinality as words(id,n);
  end loop;
  foreach target in array ids loop
    insert into public.vocabulary_unit_mastery(student_id,occurrence_id,contextual_evidence)
      values(student,target,jsonb_build_object('pathwayProgress',jsonb_build_object('meaning',cleared)));
  end loop;
  if (select xp from vocabulary_xp_private.credit_totals where student_id=student) is distinct from 350::bigint then
    raise exception 'Standard mastery did not award five stages, pathway and achievements';
  end if;

  -- Replace a target. A committed adaptive Set now clears the revised Meaning
  -- coverage, but uses the same pathway identity and never credits skipped stages.
  update public.vocabulary_set_members set occurrence_id='u4_replacement'
    where unit_number=4 and pathway_id='meaning' and position=10;
  insert into public.vocabulary_adaptive_challenges values(challenge,student,ids[1:9]||array['u4_replacement']);
  insert into public.vocabulary_adaptive_completions(challenge_id,student_id)
    values(challenge,student) on conflict do nothing;
  insert into public.vocabulary_adaptive_completions(challenge_id,student_id)
    values(challenge,student) on conflict do nothing;
  if (select xp from vocabulary_xp_private.credit_totals where student_id=student) is distinct from 350::bigint then
    raise exception 'Revised adaptive route duplicated a standard pathway award';
  end if;

  -- A new adaptive pathway does earn XP. Its later standard completion must
  -- reuse the pathway key while recording its explicit standard stages.
  challenge := gen_random_uuid();
  insert into public.vocabulary_adaptive_challenges values(challenge,student,ids);
  insert into public.vocabulary_adaptive_completions(challenge_id,student_id,pathway_id)
    values(challenge,student,'context');
  challenge := gen_random_uuid();
  insert into public.vocabulary_adaptive_challenges values(challenge,student,ids[1:9]||array['u4_replacement']);
  insert into public.vocabulary_adaptive_completions(challenge_id,student_id,pathway_id)
    values(challenge,student,'word_families');
  if (select xp from vocabulary_xp_private.credit_totals where student_id=student) is distinct from 475::bigint
    or exists(select 1 from vocabulary_xp_private.credits where student_id=student and category='stage_clear'
      and earning_key like '4:context:%') then
    raise exception 'Adaptive award or stale membership handling failed';
  end if;

  -- Switch back to standard evidence for the remaining eligible awards.
  foreach target in array ids loop
    update public.vocabulary_unit_mastery
      set contextual_evidence=jsonb_build_object('pathwayProgress',
        jsonb_build_object('meaning',cleared,'context',cleared,'word_families',cleared,
          'paraphrasing',cleared,'precision_use',cleared,'spelling_recall',cleared))
      where student_id=student and occurrence_id=target;
  end loop;
  if (select count(*) from vocabulary_xp_private.credits where student_id=student and category='pathway_mastery')<>6
    or (select count(*) from vocabulary_xp_private.credits where student_id=student and category='unit_mastery')<>1
    or (select xp from vocabulary_xp_private.credit_totals where student_id=student) is distinct from 2200::bigint then
    raise exception 'Revised mixed route did not preserve old and award new eligible identities';
  end if;
  if (select entitlement->>'pending' from public.vocabulary_xp_cohort_entitlements(array[student]))
      is distinct from '2200' then
    raise exception 'Cohort read did not match entitlement';
  end if;
  begin
    perform public.vocabulary_xp_cohort_settle(student,2100);
    raise exception 'Stale settlement accepted';
  exception when raise_exception then
    if sqlerrm <> 'Ledger entitlement changed since the cohort audit' then raise; end if;
  end;
  if public.vocabulary_xp_cohort_settle(student,2200)->>'available' is distinct from '2200'
    or public.vocabulary_xp_cohort_settle(student,2200)->>'pending' is distinct from '0'
    or has_function_privilege('authenticated','public.vocabulary_xp_cohort_entitlements(uuid[])','execute')
    or has_function_privilege('authenticated','public.vocabulary_xp_cohort_settle(uuid,bigint)','execute') then
    raise exception 'Cohort settlement or permission failed';
  end if;
end;
$$;

do $$
declare
  legacy uuid := '00000000-0000-0000-0000-000000000091';
  student uuid := '00000000-0000-0000-0000-000000000301';
  target text;
  audit jsonb;
begin
  -- This account already had a spent opening balance and partial ledger
  -- history. Newly observed milestone identities are kept for reconciliation.
  foreach target in array array(select occurrence_id from public.vocabulary_set_members
    where unit_number=4 and pathway_id='meaning') loop
    insert into public.vocabulary_unit_mastery(student_id,occurrence_id,contextual_evidence)
      values(legacy,target,'{"pathwayProgress":{"meaning":{"completedStages":["recognise","match","apply","recall","mastery"]}}}');
  end loop;
  if (select count(*) from vocabulary_xp_private.unresolved_mastery_candidates where student_id=legacy) <> 8
    or vocabulary_xp_private.wallet_entitlement(legacy)->>'openingEarned' is distinct from '225'
    or vocabulary_xp_private.wallet_entitlement(legacy)->>'spent' is distinct from '55'
    or vocabulary_xp_private.wallet_entitlement(legacy)->>'ledgerEarned' is distinct from '20' then
    raise exception 'Ambiguous legacy mastery was lost, paid or altered a pre-existing balance';
  end if;
  perform set_config('request.jwt.claim.sub',student::text,true);
  audit := public.vocabulary_xp_student_activity();
  if audit->>'earned' is distinct from '2200' or jsonb_array_length(audit->'recentAwards')<>10
    or exists(select from jsonb_array_elements(audit->'recentAwards') a where a ? 'earning_key' or a ? 'student_id')
    or audit ? 'historicalMilestones' then
    raise exception 'Student award history does not reconcile or exposes internal details';
  end if;
end;
$$;

do $$
declare
  learner uuid := '00000000-0000-0000-0000-000000000351';
  challenge uuid := gen_random_uuid();
  members text[];
  settled jsonb;
begin
  insert into public.profiles values(learner);
  insert into public.vocabulary_reward_wallets values(learner,825,24);
  perform vocabulary_xp_private.initialize_boundary_internal(learner);
  insert into vocabulary_xp_private.legacy_unpaid_unit4_identities(student_id,category,earning_key,evidence_reference)
    values(learner,'pathway_mastery','4:context','Controlled fixture payment history'),
          (learner,'achievement','context_expert','Controlled fixture payment history');
  select array_agg(occurrence_id order by position) into members from public.vocabulary_set_members
    where unit_number=4 and pathway_id='context';
  insert into public.vocabulary_adaptive_challenges values(challenge,learner,members);
  insert into public.vocabulary_adaptive_completions(challenge_id,student_id,pathway_id)
    values(challenge,learner,'context') on conflict do nothing;
  insert into public.vocabulary_adaptive_completions(challenge_id,student_id,pathway_id)
    values(challenge,learner,'context') on conflict do nothing;
  update public.vocabulary_set_members set occurrence_id='u4_replacement'
    where unit_number=4 and pathway_id='context' and position=10;
  settled := vocabulary_xp_private.settle_wallet(learner);
  if settled->>'openingEarned' is distinct from '825'
    or settled->>'openingSpent' is distinct from '24'
    or settled->>'ledgerEarned' is distinct from '125'
    or settled->>'available' is distinct from '926'
    or public.vocabulary_xp_cohort_settle(learner,950) is distinct from settled then
    raise exception 'Proven legacy pathway settlement did not survive catalogue revision or reconcile';
  end if;
end;
$$;
