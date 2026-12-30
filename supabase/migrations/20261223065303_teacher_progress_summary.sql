-- Candidate: compact reporting summaries, retaining old RPC for rollback.
create or replace function public.teacher_progress_summary(p_assigned_only boolean, p_start timestamptz, p_end timestamptz, p_as_of timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := (select auth.uid()); school_wide boolean; actor_admin boolean; result jsonb;
begin
  select p.role = 'admin' and p_assigned_only is false,p.role='admin' into school_wide,actor_admin
  from public.profiles p where p.id=actor and p.active and not p.must_change_password and p.role in ('teacher','admin');
  if not found then raise exception 'Staff authorisation required' using errcode='42501'; end if;
  if p_start is null or p_end is null or p_as_of is null or not isfinite(p_start) or not isfinite(p_end) or not isfinite(p_as_of)
    or p_end <= p_start or p_end-p_start > interval '32 days' then raise exception 'Invalid reporting period' using errcode='22023'; end if;
  with scoped_classes as materialized (
    select c.id,c.class_name from public.classes c where c.active and (school_wide or exists(
      select 1 from public.teacher_classes t where t.teacher_id=actor and t.class_id=c.id))
  ), memberships as materialized (
    select m.id,m.student_id,m.class_id,m.started_at
    from public.student_class_memberships m join scoped_classes c on c.id=m.class_id
    join public.profiles p on p.id=m.student_id and p.role='student' and p.active
    where m.ended_at is null
  ), current_memberships as materialized (
    -- Preserve the existing client's deterministic last-membership-by-ID rule.
    select distinct on (student_id) * from memberships order by student_id,id desc
  ), classified as (
    select m.student_id,m.class_id,e.app_key,e.occurred_at as at,e.id::text as tie,
      coalesce(e.attempt_id::text,e.id::text) as identity,'event'::text as source,0 as source_order,
      e.event_type::text as label,e.active_seconds as seconds,
      case
        when e.event_type='app_open' then 'access'
        when e.event_type='active_time' then case when e.active_seconds>0 then 'time' else 'interaction' end
        when e.event_type in ('question_attempt','question_answered') then case
          when e.metadata->>'result_type'='exam_reconciliation' then 'assessment-result'
          when e.app_key='essay_writing' then null
          when e.mode='exam' then 'assessment-answer' else 'answer-attempt' end
        when e.event_type='exercise_result' then case when e.app_key in ('vocabulary_paraphrase','essay_writing') then 'interaction'
          when e.mode='exam' then 'assessment-result' else 'activity-completion' end
        when e.event_type in ('section_use','support_use') then 'interaction' end as kind
    from current_memberships m join public.activity_events e on e.user_id=m.student_id
    where (e.class_id is null or e.class_id=m.class_id) and e.occurred_at>=greatest(p_start,m.started_at) and e.occurred_at<p_end and e.occurred_at<=p_as_of
      and coalesce(e.metadata->>'preview','false')<>'true' and coalesce(e.metadata->>'synthetic','false')<>'true'
      and e.app_key in ('vocabulary_paraphrase','reading','listening','paraphrasing','essay_writing')
      and m.started_at is not null
    union all
    select m.student_id,m.class_id,'vocabulary_paraphrase',v.completed_at,v.mission_id::text,v.mission_id::text,'mission',1,'mission',null,'activity-completion'
    from current_memberships m join public.vocabulary_missions v on v.student_id=m.student_id
    where m.started_at is not null and v.completed_at>=greatest(p_start,m.started_at) and v.completed_at<p_end and v.completed_at<=p_as_of
    union all
    select m.student_id,m.class_id,w.app_key,w.submitted_at,w.id::text,w.id::text,'submission',2,'submission',null,'writing-submission'
    from current_memberships m join public.student_writing_submissions w on w.student_id=m.student_id
    where m.started_at is not null and w.submitted_at>=greatest(p_start,m.started_at) and w.submitted_at<p_end and w.submitted_at<=p_as_of
      and w.app_key in ('email_writing','essay_writing','review_writing')
  ), checks as (
    -- JS retains the latest valid attempt before applying the period/membership window.
    select distinct on (u.student_id,u.unit_number,u.attempt_number) u.*
    from current_memberships m join public.vocabulary_unit_check_attempts u on u.student_id=m.student_id
    where u.unit_number>=1 and u.attempt_number in (1,2,3) and u.max_score=10 and u.score between 0 and 10 and u.completed_at<=p_as_of
    order by u.student_id,u.unit_number,u.attempt_number,u.completed_at desc,u.id
  ), all_evidence as (
    select * from classified where kind is not null
    union all
    select m.student_id,m.class_id,'vocabulary_paraphrase',u.completed_at,u.unit_number::text||':'||u.attempt_number::text,u.unit_number::text||':'||u.attempt_number::text,'unit-check',3,'unit-check',null,'assessment-completion'
    from current_memberships m join checks u on u.student_id=m.student_id
    where m.started_at is not null and u.completed_at>=greatest(p_start,m.started_at) and u.completed_at<p_end
  ), dedup as materialized (
    select distinct on (student_id,app_key,source,kind,identity) *,
      (at at time zone 'Asia/Shanghai')::date as day,
      kind not in ('access','interaction','time') as practice,
      kind in ('answer-attempt','assessment-answer') as answer,
      kind in ('activity-completion','assessment-completion','writing-submission') as completion
    from all_evidence order by student_id,app_key,source,kind,identity,at,tie
  ), ranked as materialized (
    select *,row_number() over(partition by student_id order by at desc,source_order,tie) as recent_rank
    from dedup
  ), stats as (
    select student_id,count(distinct day) filter(where practice) as active_days,
      sum(seconds) filter(where kind='time') as seconds,count(*) filter(where completion) as completed,
      max(at) as last_interaction,max(at) filter(where practice) as last_practice,
      (array_agg(app_key order by at desc,source_order,tie) filter(where practice))[1] as recent_module,
      array_agg(distinct day order by day) filter(where practice) as active_dates,
      array_agg(distinct app_key order by app_key) filter(where practice) as learning_areas,
      count(*) filter(where answer) as attempts,
      jsonb_agg(jsonb_build_object('occurredAt',at,'appKey',app_key,'label',replace(label,'_',' ')) order by recent_rank) filter(where recent_rank<=12) as recent
    from ranked group by student_id
  ), daily as (
    select student_id,day,count(*) filter(where answer) as attempts,count(*) filter(where completion) as completed,sum(seconds) filter(where kind='time') as seconds
    from dedup where answer or completion or kind='time' group by student_id,day
  ), daily_json as (
    select student_id,jsonb_agg(jsonb_build_object('day',day,'attempts',attempts,'completed',completed,'seconds',seconds) order by day) as payload from daily group by student_id
  ), areas as (
    select student_id,app_key,count(*) filter(where answer) as attempts,count(*) filter(where completion) as completed
    from dedup where answer or completion group by student_id,app_key
  ), area_json as (
    select student_id,jsonb_agg(jsonb_build_object('appKey',app_key,'attempts',attempts,'completed',completed) order by attempts desc,completed desc,app_key) as payload from areas group by student_id
  )
  select jsonb_build_object('version',1,
    'lifetimePractice',public.teacher_progress_last_practice(p_assigned_only),
    'classes',coalesce((select jsonb_agg(jsonb_build_object('classId',c.id,'className',c.class_name,'teacherNames',coalesce((
      select jsonb_agg(n.display_name order by n.display_name) from (select distinct trim(p.display_name) as display_name
        from public.teacher_classes t join public.profiles p on p.id=t.teacher_id
        where t.class_id=c.id and (actor_admin or t.teacher_id=actor) and p.active and p.role in ('teacher','admin') and trim(p.display_name)<>'') n),'[]')) order by c.id) from scoped_classes c),'[]'),
    'roster',coalesce((select jsonb_agg(jsonb_build_object('id',m.student_id,'classId',m.class_id,'className',c.class_name,'displayName',p.display_name,
      'studentNumber',case when trim(p.school_email) ~ '^[0-9]+@[^@[:space:]]+$' then regexp_replace(split_part(trim(p.school_email),'@',1),'^0+(?=[0-9])','') end) order by m.student_id,m.class_id)
      from memberships m join scoped_classes c on c.id=m.class_id join public.profiles p on p.id=m.student_id),'[]'),
    'vocabUnits',coalesce((select jsonb_agg(jsonb_build_object('unitNumber',u.unit_number,'unitTitle',u.unit_title) order by u.unit_number) from (
      select distinct on (unit_number) unit_number,unit_title from public.vocabulary_unit_occurrences where active and status='live' order by unit_number,occurrence_id) u),'[]'),
    'students',coalesce(jsonb_agg(jsonb_build_object(
      'studentId',m.student_id,'classId',m.class_id,'sufficient',m.started_at is not null,
      'lastPractice',s.last_practice,'lastInteraction',s.last_interaction,'activeDays',coalesce(s.active_days,0),
      'estimatedSeconds',s.seconds,'completedActivities',coalesce(s.completed,0),'recentModule',s.recent_module,
      'learningAreas',coalesce(to_jsonb(s.learning_areas),'[]'),'activeDateKeys',coalesce(to_jsonb(s.active_dates),'[]'),
      'recentActivity',coalesce(s.recent,'[]'),'individualUsage',jsonb_build_object('attempts',coalesce(s.attempts,0),
        'daily',coalesce(dj.payload,'[]'),
        'areas',coalesce(aj.payload,'[]'))
    ) order by m.student_id),'[]')) into result
  from current_memberships m left join stats s on s.student_id=m.student_id
  left join daily_json dj on dj.student_id=m.student_id left join area_json aj on aj.student_id=m.student_id;
  return result;
end $$;
revoke all on function public.teacher_progress_summary(boolean,timestamptz,timestamptz,timestamptz) from public,anon,service_role;
grant execute on function public.teacher_progress_summary(boolean,timestamptz,timestamptz,timestamptz) to authenticated;
