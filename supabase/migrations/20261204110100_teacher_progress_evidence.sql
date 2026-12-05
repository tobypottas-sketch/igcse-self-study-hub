-- Bound the scalar response. Large scopes can continue through the paged reader.
create or replace function public.teacher_progress_evidence(
  p_assigned_only boolean, p_start timestamptz, p_end timestamptz, p_as_of timestamptz
)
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
    and p.role in ('teacher','admin');
  if not found then
    raise exception 'Staff authorisation required' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_as_of is null or not isfinite(p_start)
     or not isfinite(p_end) or not isfinite(p_as_of) or p_end <= p_start
     or p_end - p_start > interval '32 days' then
    raise exception 'Invalid reporting period' using errcode = '22023';
  end if;

  with memberships as materialized (
    select m.id, m.student_id, m.class_id, m.started_at
    from public.student_class_memberships m
    join public.classes c on c.id = m.class_id and c.active
    join public.profiles p on p.id = m.student_id and p.role = 'student' and p.active
    where m.ended_at is null and (school_wide or exists (
      select 1 from public.teacher_classes tc where tc.teacher_id = actor and tc.class_id = m.class_id
    ))
  ), students as materialized (
    select distinct student_id from memberships
  ), events as materialized (
    select e.id, e.attempt_id, e.user_id, e.class_id, e.app_key, e.event_type, e.occurred_at,
      e.active_seconds, e.mode, e.metadata->>'result_type' as result_type,
      e.metadata->>'preview' as preview, e.metadata->>'synthetic' as synthetic
    from students s join public.activity_events e on e.user_id = s.student_id
    where e.occurred_at >= p_start and e.occurred_at < p_end and e.occurred_at <= p_as_of
      and exists (
        select 1 from memberships m where m.student_id = e.user_id
          and (e.class_id is null or e.class_id = m.class_id)
          and e.occurred_at >= m.started_at
      )
    limit 20001
  ), missions as materialized (
    select m.mission_id, m.student_id, m.completed_at
    from students s join public.vocabulary_missions m on m.student_id = s.student_id
    where m.completed_at >= p_start and m.completed_at < p_end and m.completed_at <= p_as_of
    limit 20001
  ), submissions as materialized (
    select w.id, w.student_id, w.app_key, w.submitted_at
    from students s join public.student_writing_submissions w on w.student_id = s.student_id
    where w.submitted_at >= p_start and w.submitted_at < p_end and w.submitted_at <= p_as_of
    limit 20001
  )
  select case
    when (select count(*) from events)+(select count(*) from missions)+(select count(*) from submissions)>20000
      then jsonb_build_object('requiresPaging',true)
    else jsonb_build_object(
      'memberships', coalesce((select jsonb_agg(m order by m.id) from memberships m),'[]'),
      'events',coalesce((select jsonb_agg(e order by e.occurred_at,e.id) from events e),'[]'),
      'missions',coalesce((select jsonb_agg(m order by m.completed_at,m.mission_id) from missions m),'[]'),
      'submissions',coalesce((select jsonb_agg(w order by w.submitted_at,w.id) from submissions w),'[]')
    )
  end into snapshot;
  return snapshot;
end;
$function$;

revoke all on function public.teacher_progress_evidence(boolean,timestamptz,timestamptz,timestamptz) from public, anon;
grant execute on function public.teacher_progress_evidence(boolean,timestamptz,timestamptz,timestamptz) to authenticated;
