-- Mission-derived achievements use the same one-time IDs as the engagement
-- model. Legacy opening XP may already contain these awards, so only proven
-- empty openings can earn them automatically.
create function vocabulary_xp_private.credit_mission_achievements()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  mission public.vocabulary_missions;
  week_start timestamptz;
  week_end timestamptz;
  awards jsonb;
  steady_week boolean;
begin
  select m.* into strict mission from public.vocabulary_missions m
    where m.student_id = new.student_id and m.mission_id = new.source_id;
  if not exists (
    select 1 from vocabulary_xp_private.writer_boundaries f
    where f.student_id = new.student_id and f.opening_kind = 'prospective_empty'
      and mission.completed_at >= f.started_at
  ) then
    return new;
  end if;

  week_start := date_trunc('week', mission.completed_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai';
  week_end := (date_trunc('week', mission.completed_at at time zone 'Asia/Shanghai') + interval '1 week')
    at time zone 'Asia/Shanghai';

  select count(*) >= 4 into steady_week from public.vocabulary_missions m
    where m.student_id = new.student_id and m.completed_at >= week_start and m.completed_at < week_end;

  select jsonb_agg(jsonb_build_object('category', 'achievement', 'earning_key', achievement, 'xp', 25))
  into awards
  from (values
    ('first_steps', true),
    ('hot_streak', mission.best_streak >= 5),
    ('perfect_ten', mission.best_streak >= 10),
    ('comeback', mission.score >= 10 and mission.best_streak < 10),
    ('all_rounder', (
      select count(distinct m.pathway_id) = 6 from public.vocabulary_missions m
        where m.student_id = new.student_id and m.mission_kind = 'pathway'
          and m.pathway_id in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')
    )),
    ('steady_week', steady_week)
  ) as rules(achievement, earned)
  where earned;

  -- A proven empty account has no legacy overlap in its partial first week.
  if steady_week then
    awards := awards || jsonb_build_array(jsonb_build_object(
      'category', 'weekly_goal', 'earning_key', to_char(week_start at time zone 'Asia/Shanghai', 'YYYY-MM-DD'), 'xp', 15));
  end if;
  perform vocabulary_xp_private.record_credits(new.student_id, awards);
  return new;
end;
$$;
revoke all on function vocabulary_xp_private.credit_mission_achievements()
  from public, anon, authenticated, service_role;

create trigger vocabulary_xp_mark_journalled_mission_achievements
  after insert on vocabulary_xp_private.learning_commits
  for each row when (new.source = 'mission')
  execute function vocabulary_xp_private.credit_mission_achievements();
