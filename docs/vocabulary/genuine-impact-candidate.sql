CREATE OR REPLACE FUNCTION public.assessment_candidate_impact(p_actor uuid, p_class uuid, p_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; v_sandbox boolean:=public.assessment_candidate_sandbox_class_scope(p_actor,p_class);
begin
 if not v_sandbox and not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 with selected as (
  select s.id,s.title,s.evidence_phase,s.released_at,s.opened_at,s.closed_at,s.duration_seconds,
   (select count(*) from assessment_candidate.items i where i.session_id=s.id) total,
   (select md5(jsonb_agg(jsonb_build_array(i.family,i.occurrence_key,i.catalogue_version,i.public_prompt,i.accepted_answers) order by i.ordinal)::text)
    from assessment_candidate.items i where i.session_id=s.id) benchmark
  from assessment_candidate.sessions s where s.class_key=p_class::text and ((v_sandbox and s.sandbox_owner=p_actor) or (not v_sandbox and s.sandbox_owner is null)) and s.state='released' and s.evidence_phase is not null and s.makeup_of is null
  and (p_start is null or s.opened_at>=p_start) and (p_end is null or s.opened_at<p_end)
 ), cohort as (
  select distinct e.student_id from assessment_candidate.eligibility e join selected s on s.id=e.session_id
 ), exposure_window as (
  select min(opened_at) filter(where evidence_phase='baseline') start_at,max(opened_at) end_at from selected
 ), usage as (
  select c.student_id,count(distinct (e.occurred_at at time zone 'Asia/Shanghai')::date) practice_days
  from cohort c cross join exposure_window w left join public.activity_events e
   on not v_sandbox and e.user_id=c.student_id and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
    and e.attempt_id is not null and e.occurred_at>=w.start_at and e.occurred_at<w.end_at
  group by c.student_id
 ), retention as (
  select s.id form_id, e.student_id,i.occurrence_key,o.unit_number,
   (item->>'correct')::boolean correct,
   case when exposure.last_at is null then 'unknown'
    when s.opened_at-exposure.last_at<interval '1 day' then 'under_1d'
    when s.opened_at-exposure.last_at<interval '7 days' then '1_6d'
    when s.opened_at-exposure.last_at<interval '14 days' then '7_13d'
    when s.opened_at-exposure.last_at<interval '28 days' then '14_27d' else '28d_plus' end as gap
  from selected s join assessment_candidate.eligibility e on e.session_id=s.id
  join assessment_candidate.submissions r on r.session_id=s.id and r.student_id=e.student_id and r.finalisation='manual'
  cross join lateral jsonb_array_elements(r.item_results) item
  join assessment_candidate.items i on i.session_id=s.id and i.item_id::text=item->>'id'
  left join public.vocabulary_unit_occurrences o on o.occurrence_id=i.occurrence_key
  left join lateral (select max(a.occurred_at) last_at from public.activity_events a
   where not v_sandbox and a.user_id=e.student_id and a.app_key='vocabulary_paraphrase' and a.event_type='question_attempt'
   and a.attempt_id is not null and a.metadata->>'occurrence_id'=i.occurrence_key and a.occurred_at<s.opened_at) exposure on true
  where s.evidence_phase='delayed'
 ), attempts as (
  select e.session_id,e.student_id,case when r.finalisation='manual' then 'submitted' when e.started_at is not null then 'incomplete' else 'not_started' end status,
   case when r.finalisation='manual' then r.score end score,
   case when r.finalisation='manual' then r.total end total,
   case when r.finalisation='manual' then r.item_results end items
  from assessment_candidate.eligibility e join selected s on s.id=e.session_id
  left join assessment_candidate.submissions r on r.session_id=e.session_id and r.student_id=e.student_id
 )
 select jsonb_build_object(
  'cohort',(select coalesce(jsonb_agg(student_id),'[]') from cohort),
  'studentLabels',(select coalesce(jsonb_agg(jsonb_build_object('id',c.student_id,'name',case when v_sandbox then coalesce((select l.label from assessment_candidate.sandbox_learners l where l.id=c.student_id),'Synthetic learner') else p.display_name end)),'[]') from cohort c left join public.profiles p on not v_sandbox and p.id=c.student_id),
  'usage',case when v_sandbox then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('studentId',student_id,'practiceDays',practice_days)),'[]') from usage) end,
  'retention',(select coalesce(jsonb_agg(jsonb_build_object('formId',form_id,'unit',unit_number,'gap',gap,'correct',correct)),'[]') from retention),
  'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'openedAt',opened_at,'phase',evidence_phase,'total',total,'benchmark',benchmark,'closedAt',closed_at,'durationSeconds',duration_seconds,'coverageFingerprint',case when not v_sandbox then assessment_candidate.cycle_fingerprint(id,true) end,'released',true,'eligibleIds',(select coalesce(jsonb_agg(e.student_id),'[]') from assessment_candidate.eligibility e where e.session_id=selected.id)) order by released_at,id),'[]') from selected),
  'moderation',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'practicePlan',c.practice_plan,'moderatedAt',c.moderated_at,'delayMinDays',c.delay_min_days,'delayMaxDays',c.delay_max_days,'baselineId',c.baseline_id,'followupId',c.followup_id,'delayedId',c.delayed_id,'durationSeconds',c.duration_seconds,'total',c.total,'coverageFingerprint',c.coverage_fingerprint,'fingerprints',c.fingerprints,'condition','supervised-independent','scoringVersion','strict-correct-v1')),'[]') from assessment_candidate.evidence_cycles c where not v_sandbox and c.sandbox_owner is null and c.class_key=p_class::text and c.baseline_id in(select id from selected) and c.followup_id in(select id from selected) and c.delayed_id in(select id from selected)),
  'attempts',(select coalesce(jsonb_agg(jsonb_build_object('formId',session_id,'studentId',student_id,'status',status,'score',score,'total',total,'items',items,'released',true,'source','supervised')),'[]') from attempts)
 ) into result;
 return result;
end $function$
;
