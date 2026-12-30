-- Derive repeatable mission awards inside the authoritative mission transaction.
-- Historical rows supply eligibility only. This function does not mint their XP.
create function vocabulary_xp_private.credit_mission(p_student_id uuid, p_mission_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  boundary timestamptz;
  mission public.vocabulary_missions;
  day_start timestamptz;
  day_end timestamptz;
  week_start timestamptz;
  week_end timestamptz;
  used integer;
  repeats integer;
  base_xp integer;
  previous_score integer;
  previous_streak integer;
  awards jsonb := '[]'::jsonb;
begin
  boundary := vocabulary_xp_private.lock_writer_boundary(p_student_id);
  if boundary is null then return; end if;
  select * into strict mission from public.vocabulary_missions
    where student_id = p_student_id and mission_id = p_mission_id;
  if mission.completed_at < boundary then return; end if;

  day_start := date_trunc('day', mission.completed_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
  day_end := (date_trunc('day', mission.completed_at at time zone 'Asia/Shanghai') + interval '1 day')
    at time zone 'Asia/Shanghai';
  week_start := date_trunc('week', mission.completed_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
  week_end := (date_trunc('week', mission.completed_at at time zone 'Asia/Shanghai') + interval '1 week')
    at time zone 'Asia/Shanghai';

  -- A capped day keeps its pre-cutover usage. New awards consume the remaining
  -- allowance in commit order. A delayed submission cannot change a paid row.
  with previous_day as (
    select m.mission_id, m.mission_kind, m.pathway_id, m.pathway_stage, m.score, m.completed_at,
           l.source_id is not null as after_boundary, coalesce(c.xp, 0) as credited
      from public.vocabulary_missions m
      left join vocabulary_xp_private.learning_commits l
        on l.student_id = m.student_id and l.source = 'mission' and l.source_id = m.mission_id
      left join vocabulary_xp_private.credits c
        on c.student_id = m.student_id and c.category = 'mission' and c.earning_key = m.mission_id::text
      where m.student_id = p_student_id and m.mission_id <> p_mission_id
        and m.completed_at >= day_start and m.completed_at < day_end
  ), ranked as (
    select *, row_number() over (
      partition by mission_kind, pathway_id, pathway_stage, after_boundary
      order by completed_at, mission_id) as bucket_position
      from previous_day
  )
  select coalesce(sum(case when after_boundary then credited else
    (case when score >= 9 then 20 when score >= 7 then 15 else 10 end) /
    (case when bucket_position >= 3 then 2 else 1 end) end), 0),
    count(*) filter (where mission_kind = mission.mission_kind
      and pathway_id is not distinct from mission.pathway_id
      and pathway_stage is not distinct from mission.pathway_stage)
  into used, repeats from ranked;

  base_xp := (case when mission.score >= 9 then 20 when mission.score >= 7 then 15 else 10 end)
    / (case when repeats >= 2 then 2 else 1 end);
  base_xp := greatest(0, least(base_xp, 80 - used));
  if base_xp > 0 then
    awards := awards || jsonb_build_array(jsonb_build_object(
      'category', 'mission', 'earning_key', p_mission_id, 'xp', base_xp));
  end if;

  select m.score, m.best_streak into previous_score, previous_streak
    from public.vocabulary_missions m
    where m.student_id = p_student_id and m.mission_id <> p_mission_id
      and m.unit_number = mission.unit_number and m.mission_kind = mission.mission_kind
      and m.mission_size = mission.mission_size
      and (m.mission_kind = 'mixed' or (
        m.pathway_id = mission.pathway_id and m.pathway_stage = mission.pathway_stage
        and m.practice_family = mission.practice_family))
    order by m.score desc, m.best_streak desc limit 1;
  if found and row(mission.score, mission.best_streak) > row(previous_score, previous_streak) then
    awards := awards || jsonb_build_array(jsonb_build_object(
      'category', 'personal_best', 'earning_key', p_mission_id, 'xp', 5));
  end if;

  if week_start >= boundary and (
    select count(*) from public.vocabulary_missions m
    where m.student_id = p_student_id and m.completed_at >= week_start and m.completed_at < week_end
  ) >= 4 then
    awards := awards || jsonb_build_array(jsonb_build_object(
      'category', 'weekly_goal', 'earning_key', to_char(week_start at time zone 'Asia/Shanghai', 'YYYY-MM-DD'), 'xp', 15));
  end if;
  if jsonb_array_length(awards) > 0 then
    perform vocabulary_xp_private.record_credits(p_student_id, awards);
  end if;
end;
$$;

create function vocabulary_xp_private.credit_journalled_mission()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform vocabulary_xp_private.credit_mission(new.student_id, new.source_id);
  return new;
end;
$$;

create trigger vocabulary_xp_credit_journalled_mission
  after insert on vocabulary_xp_private.learning_commits
  for each row when (new.source = 'mission')
  execute function vocabulary_xp_private.credit_journalled_mission();

revoke all on function vocabulary_xp_private.credit_mission(uuid, uuid),
  vocabulary_xp_private.credit_journalled_mission() from public, anon, authenticated, service_role;
