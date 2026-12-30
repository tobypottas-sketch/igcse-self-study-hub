-- One scan of authorised events computes each reporting period in the same
-- group. Preserve rolling windows and China calendar dates, including partial
-- boundary days. No change to the existing RPC grant or authorisation.
create or replace function public.vocabulary_usage_summary(p_assigned_only boolean, p_as_of timestamptz)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $function$
declare
  actor uuid := (select auth.uid());
  school_wide boolean;
  snapshot jsonb;
begin
  select p.role = 'admin' and p_assigned_only is false into school_wide
  from public.profiles p
  where p.id = actor and p.active and not p.must_change_password
    and p.role in ('teacher', 'admin');
  if not found then
    raise exception 'Staff authorisation required' using errcode = '42501';
  end if;

  if p_as_of is null or not isfinite(p_as_of) then
    raise exception 'A finite reporting timestamp is required' using errcode = '22023';
  end if;

  with classes as materialized (
    select c.id, c.class_name from public.classes c
    where c.active and (school_wide or exists (
      select 1 from public.teacher_classes tc where tc.teacher_id = actor and tc.class_id = c.id
    ))
  ), memberships as materialized (
    select distinct m.student_id, m.class_id from public.student_class_memberships m
    join classes c on c.id = m.class_id where m.ended_at is null
  ), students as materialized (
    select p.id, p.display_name from public.profiles p
    where p.role = 'student' and p.active and (school_wide or exists (
      select 1 from memberships m where m.student_id = p.id
    ))
  ), student_memberships as materialized (
    select m.* from memberships m join students s on s.id = m.student_id
  ), mastery as (
    select v.student_id, count(*) as learning, count(*) filter (where v.status = 'secure') as secure
    from students s join public.vocabulary_global_mastery v on v.student_id = s.id
    where v.status in ('building', 'secure')
    group by v.student_id
  ), event_days as materialized (
    select e.user_id, (e.occurred_at at time zone 'Asia/Shanghai')::date as day,
      count(*) filter (where e.event_type='question_attempt') as all_attempts,
      coalesce(sum(e.active_seconds) filter (where e.event_type='active_time'),0) as all_seconds,
      max(e.occurred_at)  as all_last,
      count(*) filter (where e.event_type='question_attempt' and e.occurred_at>=p_as_of - interval '168 hours') as week_attempts,
      coalesce(sum(e.active_seconds) filter (where e.event_type='active_time' and e.occurred_at>=p_as_of - interval '168 hours'),0) as week_seconds,
      max(e.occurred_at) filter (where e.occurred_at>=p_as_of - interval '168 hours') as week_last,
      count(*) filter (where e.event_type='question_attempt' and e.occurred_at>=p_as_of - interval '720 hours') as month_attempts,
      coalesce(sum(e.active_seconds) filter (where e.event_type='active_time' and e.occurred_at>=p_as_of - interval '720 hours'),0) as month_seconds,
      max(e.occurred_at) filter (where e.occurred_at>=p_as_of - interval '720 hours') as month_last
    from students s join public.activity_events e on e.user_id=s.id
    where e.app_key='vocabulary_paraphrase' and e.occurred_at<=p_as_of
      and (e.event_type='question_attempt' or (e.event_type='active_time' and e.active_seconds>0))
    group by e.user_id,(e.occurred_at at time zone 'Asia/Shanghai')::date
  ), student_days as materialized (
    select w.days,d.user_id,d.day,w.attempts,w.seconds,w.last_active
    from event_days d cross join lateral (values
      (0,d.all_attempts,d.all_seconds,d.all_last),
      (7,d.week_attempts,d.week_seconds,d.week_last),
      (30,d.month_attempts,d.month_seconds,d.month_last)
    ) w(days,attempts,seconds,last_active)
    where w.last_active is not null
  ), student_totals as (
    select days, user_id, sum(attempts) as attempts, sum(seconds) as seconds,
      count(*) as active_days, max(last_active) as last_active
    from student_days group by days, user_id
  ), daily as (
    select days, null::uuid as class_id, day, sum(attempts) as attempts,
           sum(seconds) as seconds, count(*) as active_students
    from student_days group by days, day
    union all
    select d.days, m.class_id, d.day, sum(d.attempts), sum(d.seconds), count(*)
    from student_days d join student_memberships m on m.student_id = d.user_id
    group by d.days, m.class_id, d.day
  )
  select jsonb_build_object(
    'role', case when school_wide then 'admin' else 'teacher' end,
    'asOf', p_as_of,
    'dateTimeZone', 'Asia/Shanghai',
    'windowDays', 0,
    'classes', coalesce((select jsonb_agg(c order by c.id) from classes c), '[]'),
    'memberships', coalesce((select jsonb_agg(m) from student_memberships m), '[]'),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'display_name', s.display_name,
        'wordsLearning', coalesce(m.learning, 0), 'wordsSecure', coalesce(m.secure, 0)))
      from students s left join mastery m on m.student_id = s.id
    ), '[]'),
    'totals', coalesce((
      select jsonb_agg(jsonb_build_array(t.days,t.user_id,t.attempts,t.seconds,t.active_days,t.last_active))
      from student_totals t
    ), '[]'),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_array(d.days,d.class_id,d.day,d.attempts,d.seconds,d.active_students) order by d.day)
      from daily d
    ), '[]')
  ) into snapshot;
  return snapshot;
end;
$function$;

revoke all on function public.vocabulary_usage_summary(boolean,timestamptz) from public, anon;
grant execute on function public.vocabulary_usage_summary(boolean,timestamptz) to authenticated;
