-- Keep ordinary reporting semantics, but use the assignment-linked evidence
-- for targeted rounds in Student Progress and the existing notification feed.
create function private.homework_intervention_report_progress(
 p_assignment uuid,p_student uuid,p_unit integer,p_pathway text,p_target integer,p_start timestamptz,p_end timestamptz)
returns table(mission_count integer,completed_at timestamptz)
language plpgsql stable set search_path='' as $$
begin
 if exists(select 1 from public.learning_interventions where homework_assignment_id=p_assignment and context->>'targetScope'='exact-targets') then
  return query select * from private.homework_vocabulary_progress(p_assignment,p_student,p_unit,p_pathway,p_target,p_start,p_end);
 else
  return query select * from private.homework_vocabulary_progress(p_student,p_unit,p_pathway,p_target,p_start,p_end);
 end if;
end $$;
revoke all on function private.homework_intervention_report_progress(uuid,uuid,integer,text,integer,timestamptz,timestamptz) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.student_notifications_read()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with actor as (select auth.uid() id where private.current_role()='student'),
 hw as (
 select a.*, r.added_at, e.completed_at, m.ended_at
 from actor x join public.homework_recipients r on r.student_id=x.id
 join public.homework_assignments a on a.id=r.assignment_id
 join public.student_class_memberships m on m.id=r.membership_id
 cross join lateral (
   select v.mission_count,v.completed_at from private.homework_intervention_report_progress(a.id,r.student_id,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,least(statement_timestamp(),a.archived_at,a.cancelled_at,m.ended_at)) v where a.module='vocabulary'
   union all
   select w.mission_count,w.completed_at from private.homework_assignment_progress(a.module,a.id,r.student_id,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,least(statement_timestamp(),a.archived_at,a.cancelled_at,m.ended_at-interval '1 microsecond')) w where a.module='writing'
 ) e
 where a.cancelled_at is null
 ), events as (
 select 'assigned:'||id::text key,'assigned' kind,id assignment_id,title,due_at,greatest(assigned_at,added_at) created_at
 from hw where archived_at is null and ended_at is null and completed_at is null and due_at>=statement_timestamp()
 union all
 select 'due:'||id::text||':'||extract(epoch from due_at)::text,'due',id,title,due_at,due_at-interval '24 hours'
 from hw where archived_at is null and ended_at is null and completed_at is null and due_at between statement_timestamp() and statement_timestamp()+interval '24 hours'
 union all
 select 'overdue:'||id::text||':'||extract(epoch from due_at)::text,'overdue',id,title,due_at,due_at
 from hw where archived_at is null and ended_at is null and completed_at is null and due_at<statement_timestamp()
 union all
 select 'completed:'||id::text,'completed',id,title,due_at,completed_at
 from hw where completed_at is not null
 ), visible as (
 select e.*,r.read_at from events e cross join actor x
 left join private.student_notification_receipts r on r.student_id=x.id and r.notification_key=e.key
 order by (r.read_at is null) desc,e.created_at desc,e.key limit 100
 )
 select coalesce(jsonb_agg(to_jsonb(visible) order by (read_at is null) desc,created_at desc,key),'[]'::jsonb) from visible
$function$
;
revoke all on function public.student_notifications_read() from public,anon;
grant execute on function public.student_notifications_read() to authenticated,service_role;
-- This existing endpoint is vocabulary-specific. Writing remains in Homework Centre / Writing Activity.

-- Phase 3A: evidence quality additions to existing read-only scoped RPC.
-- Preserve signature, grants, existing consumers and homework scope.
-- SECURITY DEFINER is deliberately narrowed to one authorised student and bounded dates.
create or replace function public.student_learning_intelligence(
  p_student uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_unit integer default null,
  p_pathway text default null,
  p_limit integer default 12,
  p_offset integer default 0,
  p_include_history boolean default false,
  p_assigned_only boolean default true
) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_result jsonb;
begin
  if p_student is null or p_start is null or p_end is null
    or not isfinite(p_start) or not isfinite(p_end)
    or p_end <= p_start or p_end - p_start > interval '366 days'
    or p_start > statement_timestamp() + interval '32 days'
    or p_end > statement_timestamp() + interval '32 days'
    or p_include_history is null or p_assigned_only is null
    or p_limit is null or p_offset is null
    or p_limit not between 1 and 50 or p_offset not between 0 and 5000
    or (p_unit is not null and p_unit not between 1 and 100)
    or (p_pathway is not null and p_pathway not in
      ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall'))
  then
    raise exception 'Invalid analytics parameters' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.profiles actor
    join public.profiles student on student.id=p_student
    where actor.id=v_actor and actor.active and not actor.must_change_password
      and actor.role in ('admin','teacher') and student.role='student' and student.active
      and exists (
        select 1 from public.student_class_memberships m
        join public.classes c on c.id=m.class_id and c.active
        where m.student_id=p_student and m.ended_at is null
          and ((actor.role='admin' and not p_assigned_only) or exists (
            select 1 from public.teacher_classes tc
            where tc.teacher_id=v_actor and tc.class_id=m.class_id
          ))
      )
  ) then
    raise exception 'Student analytics unavailable' using errcode='42501';
  end if;

  with memberships as materialized (
    select m.class_id,m.started_at
    from public.student_class_memberships m
    join public.classes c on c.id=m.class_id and c.active
    join public.profiles actor on actor.id=v_actor
    where m.student_id=p_student and m.ended_at is null
      and ((actor.role='admin' and not p_assigned_only) or exists (
        select 1 from public.teacher_classes tc
        where tc.teacher_id=v_actor and tc.class_id=m.class_id))
  ),
  standard_source as materialized (
    select e.id,e.attempt_id,e.occurred_at,e.metadata,e.score,e.max_score,
      e.class_id
    from public.activity_events e
    where e.user_id=p_student and e.app_key='vocabulary_paraphrase'
      and e.event_type='question_attempt'
      and e.occurred_at>=p_start and e.occurred_at<p_end
      and e.occurred_at<=statement_timestamp()
      and coalesce(e.metadata->>'preview','false')<>'true'
      and coalesce(e.metadata->>'synthetic','false')<>'true'
      and exists (select 1 from memberships m where
        (e.class_id is null or e.class_id=m.class_id)
        and e.occurred_at>=m.started_at)
  ),
  adaptive_ranked as materialized (
    select a.*, row_number() over (partition by a.challenge_id,a.question_id order by a.sequence,a.recorded_at,a.attempt_id) as question_attempt_number
    from public.vocabulary_adaptive_attempts a
    where a.student_id=p_student and a.recorded_at<p_end
  ),
  standard_identity as (
    select attempt_id, count(distinct jsonb_build_array(score,max_score,metadata->>'outcome',metadata->>'attempt_number',metadata->>'support_level',metadata->>'unit_number',metadata->>'pathway_id',metadata->>'occurrence_id',metadata->>'mission_id',metadata->>'question_type')) as variants
    from standard_source where attempt_id is not null group by attempt_id
  ),
  standard_dedup as (
    select distinct on (coalesce(attempt_id,id))
      id,attempt_id,occurred_at,metadata,score,max_score
    from standard_source e
    where not exists (select 1 from adaptive_ranked a where a.attempt_id=e.attempt_id)
    order by coalesce(attempt_id,id),occurred_at asc,id asc
  ),
  attempts as materialized (
    select e.attempt_id,e.occurred_at as recorded_at,
      case when e.attempt_id is null or coalesce(i.variants,0)<>1 then null
           when e.score=1 and e.max_score=1 and e.metadata->>'outcome'='correct' then true
           when e.score=0 and e.max_score=1 and e.metadata->>'outcome'='try_again' then false
           else null end as correct,
      null::boolean as assisted,
      case when e.metadata->>'support_level' in ('none','light') then e.metadata->>'support_level' else 'unknown' end as presented_support,
      case when e.metadata->>'attempt_number' ~ '^[0-9]{1,6}$' then (e.metadata->>'attempt_number')::integer else null end as attempt_number,
      case when e.metadata->>'unit_number' ~ '^[0-9]{1,3}$' then (e.metadata->>'unit_number')::integer else null end as unit_number,
      e.metadata->>'pathway_id' as pathway_id,
      e.metadata->>'occurrence_id' as occurrence_id,
      e.metadata->>'mission_id' as session_id,
      e.metadata->>'question_type' as question_family,
      'standard'::text as source
    from standard_dedup e left join standard_identity i on i.attempt_id=e.attempt_id
    union all
    select a.attempt_id,a.recorded_at,a.correct,a.assisted,
      'unknown'::text as presented_support,
      case when a.question_attempt_number=1 then 1 else null end,
      c.unit_number,c.pathway_id,q.occurrence_id,
      a.challenge_id::text,q.question_family,'adaptive'::text
    from adaptive_ranked a
    join public.vocabulary_adaptive_challenges c
      on c.challenge_id=a.challenge_id and c.student_id=a.student_id
    join public.vocabulary_adaptive_assignments q
      on q.challenge_id=a.challenge_id and q.question_id=a.question_id
    where a.student_id=p_student
      and a.recorded_at>=p_start and a.recorded_at<p_end
      and a.recorded_at<=statement_timestamp()
      and exists (select 1 from memberships m where a.recorded_at>=m.started_at)
      and not exists (select 1 from public.activity_events e where e.user_id=p_student and e.attempt_id=a.attempt_id and (coalesce(e.metadata->>'preview','false')='true' or coalesce(e.metadata->>'synthetic','false')='true'))
  ),
  filtered as materialized (
    select * from attempts
    where (p_unit is null or unit_number=p_unit)
      and (p_pathway is null or pathway_id=p_pathway)
  ),
  diagnostic_candidates as materialized (
    select distinct on (unit_number,pathway_id,occurrence_id,session_id,question_family) *
    from filtered where attempt_id is not null and attempt_number=1
      and source='standard' and presented_support='none'
      and pathway_id in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')
      and unit_number is not null and nullif(session_id,'') is not null and nullif(occurrence_id,'') is not null and nullif(question_family,'') is not null
    order by unit_number,pathway_id,occurrence_id,session_id,question_family,recorded_at,attempt_id
  ),
  diagnostic as materialized (select * from diagnostic_candidates where correct is not null),
  summary as (
    select count(*) attempts,count(*) filter(where correct=true) correct,
      count(*) filter(where correct=false) incorrect,
      count(*) filter(where correct is not null) known,
      count(*) filter(where correct=true and assisted=false) independent_correct,
      count(*) filter(where assisted=true) assisted,
      count(*) filter(where assisted is not null) assistance_known,
      count(*) filter(where source='standard' and presented_support='none' and correct is not null) no_support_known,
      count(*) filter(where source='standard' and presented_support='none' and correct=true) no_support_correct,
      count(*) filter(where source='standard' and presented_support='unknown') unknown_presented_support,
      count(*) filter(where attempt_number=1 and correct is not null) first_known,
      count(*) filter(where attempt_number=1 and correct=true) first_correct,
      count(distinct (recorded_at at time zone 'Asia/Shanghai')::date) active_days
    from filtered
  ),
  current_comparable as (
    select count(*) attempts,
      count(*) filter(where correct is not null) known,
      count(*) filter(where correct=true) correct,
      count(distinct (recorded_at at time zone 'Asia/Shanghai')::date) active_days
    from filtered where source='standard'
  ),
  previous_raw as materialized (
    select
      e.id,e.attempt_id,e.occurred_at,e.score,e.max_score,e.metadata
    from public.activity_events e
    where e.user_id=p_student and e.app_key='vocabulary_paraphrase'
      and e.event_type='question_attempt'
      and e.occurred_at>=p_start-(p_end-p_start) and e.occurred_at<p_start
      and coalesce(e.metadata->>'preview','false')<>'true'
      and coalesce(e.metadata->>'synthetic','false')<>'true'
      and exists (select 1 from memberships m where
        (e.class_id is null or e.class_id=m.class_id)
        and e.occurred_at>=m.started_at)
      and not exists (select 1 from public.vocabulary_adaptive_attempts a where a.student_id=p_student and a.attempt_id=e.attempt_id)
      and (p_unit is null or e.metadata->>'unit_number'=p_unit::text)
      and (p_pathway is null or e.metadata->>'pathway_id'=p_pathway)
  ),
  previous_identity as (
    select attempt_id,count(distinct jsonb_build_array(score,max_score,metadata->>'outcome',metadata->>'attempt_number',metadata->>'support_level',metadata->>'unit_number',metadata->>'pathway_id',metadata->>'occurrence_id',metadata->>'mission_id',metadata->>'question_type')) variants
    from previous_raw where attempt_id is not null group by attempt_id
  ),
  previous_source as (
    select distinct on (coalesce(e.attempt_id,e.id)) e.*, coalesce(i.variants,0)=1 and e.attempt_id is not null valid_identity
    from previous_raw e left join previous_identity i on i.attempt_id=e.attempt_id
    order by coalesce(e.attempt_id,e.id),e.occurred_at asc,e.id asc
  ),
  previous_comparable as (
    select count(*) attempts,
      count(*) filter(where valid_identity and ((score=1 and max_score=1 and metadata->>'outcome'='correct')
        or (score=0 and max_score=1 and metadata->>'outcome'='try_again'))) known,
      count(*) filter(where valid_identity and score=1 and max_score=1 and metadata->>'outcome'='correct') correct,
      count(distinct (occurred_at at time zone 'Asia/Shanghai')::date) active_days
    from previous_source
  ),
  mission_counts as (
    select m.unit_number,m.pathway_id,count(distinct m.mission_id) as missions_passed
    from public.vocabulary_missions m
    where m.student_id=p_student and m.mission_kind='pathway' and m.outcome='pass'
      and m.completed_at>=p_start and m.completed_at<p_end
      and m.completed_at<=statement_timestamp()
      and exists (select 1 from memberships x where m.completed_at>=x.started_at)
    group by m.unit_number,m.pathway_id
  ),
  pathway_attempts as (
    select unit_number,pathway_id,count(*) attempts,
      count(*) filter(where correct=true) correct,
      count(*) filter(where correct=false) incorrect,
      count(*) filter(where correct is not null) known,
      count(*) filter(where correct=true and assisted=false) independent_correct,
      count(*) filter(where correct is not null and assisted=false) independent_known,
      count(*) filter(where source='standard' and presented_support='none' and correct is not null) no_support_known,
      count(*) filter(where source='standard' and presented_support='none' and correct=true) no_support_correct
    from filtered where pathway_id is not null group by unit_number,pathway_id
  ),
  diagnostic_pathways as (
    select unit_number,pathway_id,count(*) diagnostic_total,count(*) filter(where correct is not null) diagnostic_known,count(*) filter(where correct=true) diagnostic_correct
    from diagnostic_candidates group by 1,2
  ),
  pathways as (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.unit_number,t.pathway_id),'[]'::jsonb) data
    from (
      select coalesce(a.unit_number,m.unit_number) as unit_number,
        coalesce(a.pathway_id,m.pathway_id) as pathway_id,
        coalesce(a.attempts,0) attempts,coalesce(a.correct,0) correct,
        coalesce(a.incorrect,0) incorrect,coalesce(a.known,0) known,
        coalesce(a.independent_correct,0) independent_correct,
        coalesce(a.independent_known,0) independent_known,
        coalesce(m.missions_passed,0) missions_passed,
        coalesce(a.no_support_known,0) no_support_known,coalesce(a.no_support_correct,0) no_support_correct,
        coalesce(d.diagnostic_total,0) diagnostic_total,coalesce(d.diagnostic_known,0) diagnostic_known,coalesce(d.diagnostic_correct,0) diagnostic_correct
      from pathway_attempts a full outer join mission_counts m
        on m.unit_number=a.unit_number and m.pathway_id=a.pathway_id
      left join diagnostic_pathways d on d.unit_number=a.unit_number and d.pathway_id=a.pathway_id
      where (p_unit is null or coalesce(a.unit_number,m.unit_number)=p_unit)
        and (p_pathway is null or coalesce(a.pathway_id,m.pathway_id)=p_pathway)
    ) t
  ),
  time_daily as (
    select (e.occurred_at at time zone 'Asia/Shanghai')::date as day,
      sum(greatest(0,least(e.active_seconds,3600)))::integer estimated_seconds
    from public.activity_events e
    where e.user_id=p_student and e.app_key='vocabulary_paraphrase'
      and e.event_type='active_time' and e.active_seconds between 1 and 3600
      and e.occurred_at>=p_start and e.occurred_at<p_end
      and e.occurred_at<=statement_timestamp()
      and coalesce(e.metadata->>'preview','false')<>'true'
      and coalesce(e.metadata->>'synthetic','false')<>'true'
      and exists (select 1 from memberships m where
        (e.class_id is null or e.class_id=m.class_id)
        and e.occurred_at>=m.started_at)
      and p_unit is null and p_pathway is null
    group by 1
  ),
  daily_attempts as (
    select (recorded_at at time zone 'Asia/Shanghai')::date as day,
      count(*) attempts,count(*) filter(where correct=true) correct,
      count(*) filter(where correct=false) incorrect,
      count(*) filter(where correct is not null) known
    from filtered group by 1
  ),
  daily as (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.day),'[]'::jsonb) data
    from (select coalesce(a.day,t.day) as day,coalesce(a.attempts,0) attempts,
      coalesce(a.correct,0) correct,coalesce(a.incorrect,0) incorrect,
      coalesce(a.known,0) known,t.estimated_seconds
      from daily_attempts a full outer join time_daily t on t.day=a.day) t
  ),
  words as (
    select f.unit_number,f.pathway_id,f.occurrence_id,o.vocabulary_id,v.term,
      count(*) known,count(*) filter(where f.correct=false) incorrect,
      count(*) filter(where f.correct=true) correct,
      count(distinct f.session_id) opportunities,
      count(distinct f.session_id) filter(where f.correct=false) error_sessions,
      max(f.recorded_at) filter(where f.correct=false) last_incorrect, max(f.recorded_at) last_evidence
    from diagnostic f
    join public.vocabulary_unit_occurrences o
      on o.occurrence_id=f.occurrence_id and o.unit_number=f.unit_number
    join public.vocabulary_items v on v.vocabulary_id=o.vocabulary_id
    group by f.unit_number,f.pathway_id,f.occurrence_id,o.vocabulary_id,v.term
  ),
  trouble as (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.incorrect desc,t.last_incorrect desc,t.unit_number,t.pathway_id,t.occurrence_id),'[]'::jsonb) data
    from (select * from words
      where known>=3 and incorrect>=2 and error_sessions>=2
      order by incorrect desc,last_incorrect desc,unit_number,pathway_id,occurrence_id
      limit 50) t
  ),
  homework as (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.due_at desc),'[]'::jsonb) data
    from (
      select a.id,a.title,a.assigned_at,a.due_at,a.unit_number,a.pathway_id,
        a.mission_target,e.mission_count as progress,e.completed_at,
        coalesce((select jsonb_array_length(i.context->'targets') from public.learning_interventions i where i.homework_assignment_id=a.id and i.context->>'targetScope'='exact-targets'),0) as target_count,
        (select i.reviewed_at from public.learning_interventions i where i.homework_assignment_id=a.id) as intervention_reviewed_at,
        case when a.cancelled_at is not null then 'cancelled'
             when e.completed_at<=a.due_at then 'completed'
             when e.completed_at>a.due_at then 'completed_late'
             when statement_timestamp()>a.due_at then 'overdue'
             when e.mission_count>0 or exists(select 1 from private.homework_target_rounds tr where tr.assignment_id=a.id and tr.student_id=p_student and tr.started_at<=least(statement_timestamp(),a.archived_at,a.cancelled_at,m.ended_at)) then 'in_progress'
             else 'not_started' end as status
      from public.homework_assignments a
      join public.homework_recipients r on r.assignment_id=a.id and r.student_id=p_student
      left join public.student_class_memberships m on m.id=r.membership_id
      cross join lateral private.homework_intervention_report_progress(
        a.id,p_student,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,
        least(statement_timestamp(),a.cancelled_at,a.archived_at,
          case when m.id is null then a.assigned_at-interval '1 microsecond'
               else m.ended_at-interval '1 microsecond' end)
      ) e
      where a.module='vocabulary' and private.homework_can_manage(a.class_id,a.owner_id)
      order by a.due_at desc,a.id desc
      limit 250
    ) t
  ),
  history_total as (select count(*) total from filtered),
  history as (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.recorded_at desc),'[]'::jsonb) data
    from (select f.recorded_at,f.unit_number,f.pathway_id,f.occurrence_id,
      v.term as vocabulary_target,f.question_family,f.correct,f.assisted,f.presented_support,
      m.outcome as mission_outcome,
      f.attempt_number,f.source,f.session_id
      from filtered f
      left join public.vocabulary_unit_occurrences o
        on o.occurrence_id=f.occurrence_id and o.unit_number=f.unit_number
      left join public.vocabulary_items v on v.vocabulary_id=o.vocabulary_id
      left join public.vocabulary_missions m on m.mission_id::text=f.session_id and m.student_id=p_student
      where p_include_history
      order by f.recorded_at desc,f.attempt_id desc nulls last
      limit p_limit offset p_offset) t
  )
  select jsonb_build_object(
    'summary',(select to_jsonb(s) from summary s),
    'currentComparable',(select to_jsonb(c) from current_comparable c),
    'previousComparable',case when p_end<=statement_timestamp()
      then (select to_jsonb(p) from previous_comparable p) else null end,
    'pathways',(select data from pathways),
    'daily',(select data from daily),
    'troubleSpots',(select data from trouble),
    'homework',(select data from homework),
    'history',(select data from history),
    'historyTotal',(select total from history_total),
    'evidenceContract', 'phase3a-v1',
    'comparisonCondition', 'descriptive_only',
    'coverage','Recorded Vocabulary Builder and adaptive attempts only; first-response and presented support evidence may be partial. Content version comparability is not established.'
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.student_learning_intelligence(uuid,timestamptz,timestamptz,integer,text,integer,integer,boolean,boolean) from public,anon;
grant execute on function public.student_learning_intelligence(uuid,timestamptz,timestamptz,integer,text,integer,integer,boolean,boolean) to authenticated;
