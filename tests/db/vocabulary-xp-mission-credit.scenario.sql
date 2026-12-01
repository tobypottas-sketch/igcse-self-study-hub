do $$
declare
  student uuid := '00000000-0000-0000-0000-000000000101';
  mission uuid := '00000000-0000-0000-0000-000000000110';
  second uuid := '00000000-0000-0000-0000-000000000111';
  replay uuid := '00000000-0000-0000-0000-000000000112';
  row_number integer;
  entitlement jsonb;
begin
  insert into public.profiles values (student);
  insert into public.vocabulary_reward_wallets values (student, 150, 40);
  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, pathway_id, completed_at)
  values
    ('00000000-0000-0000-0000-000000000102', student, 9, 8, 'meaning', '2026-01-06T20:00Z'),
    ('00000000-0000-0000-0000-000000000103', student, 9, 8, 'meaning', '2026-01-06T21:00Z'),
    ('00000000-0000-0000-0000-000000000104', student, 9, 8, 'meaning', '2026-01-06T22:00Z'),
    ('00000000-0000-0000-0000-000000000105', student, 10, 9, 'context', '2026-01-06T23:00Z');
  perform vocabulary_xp_private.initialize_boundary_internal(student);
  -- Fixed synthetic wall clock for the China day/week boundary.
  update vocabulary_xp_private.writer_boundaries set started_at = '2026-01-07T00:00Z'
    where student_id = student;

  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
    values (mission, student, 10, 9, '2026-01-07T01:00Z');
  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
    values (mission, student, 10, 9, '2026-01-07T01:00Z') on conflict do nothing;
  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
    values (second, student, 10, 10, '2026-01-07T02:00Z');
  insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
    values (replay, student, 10, 10, '2026-01-06T23:30Z');

  if (select xp from vocabulary_xp_private.credits where student_id = student
      and category = 'mission' and earning_key = mission::text) is distinct from 10
    or (select sum(xp) from vocabulary_xp_private.credits where student_id = student
      and category = 'personal_best') is distinct from 10::bigint
    or exists (select from vocabulary_xp_private.credits where student_id = student
      and (earning_key = replay::text or earning_key = second::text and category = 'mission'
        or category = 'weekly_goal')) then
    raise exception 'Historical taper, cap, personal best or pre-boundary evidence was mishandled';
  end if;

  for row_number in 1..5 loop
    insert into public.vocabulary_missions(mission_id, student_id, score, best_streak, completed_at)
      values (gen_random_uuid(), student, 10, 10, '2026-01-12T00:00Z'::timestamptz + make_interval(hours => row_number));
  end loop;
  if (select count(*) from vocabulary_xp_private.credits where student_id = student
    and category = 'weekly_goal' and earning_key = '2026-01-12' and xp = 15) <> 1 then
    raise exception 'Full post-cutover week was not credited exactly once';
  end if;
  entitlement := vocabulary_xp_private.settle_wallet(student);
  if entitlement->>'verifiedEarned' is distinct from '255' or entitlement->>'spent' is distinct from '40'
    or entitlement->>'pending' is distinct from '0' then
    raise exception 'Earned awards failed to reconcile: %', entitlement;
  end if;
end;
$$;
