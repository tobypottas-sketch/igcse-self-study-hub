-- Phase 3B: one bounded, read-only class diagnostic query.
-- Same canonical first-response opportunity rules as phase3a-v1.
create or replace function public.class_learning_intelligence(
 p_class uuid,p_start timestamptz,p_end timestamptz,p_assigned_only boolean default true
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid := auth.uid(); v_result jsonb;
begin
 if p_class is null or p_start is null or p_end is null or p_assigned_only is null
   or not isfinite(p_start) or not isfinite(p_end) or p_end<=p_start
   or p_end-p_start>interval '366 days' or p_end>statement_timestamp()+interval '32 days'
 then raise exception 'Invalid class intelligence parameters' using errcode='22023'; end if;
 if not exists (
  select 1 from public.profiles a join public.classes c on c.id=p_class and c.active
  where a.id=v_actor and a.active and not a.must_change_password and a.role in ('teacher','admin')
    and ((a.role='admin' and not p_assigned_only) or exists(
      select 1 from public.teacher_classes t where t.teacher_id=v_actor and t.class_id=p_class))
 ) then raise exception 'Class intelligence unavailable' using errcode='42501'; end if;
 with roster as materialized (
  select m.student_id,m.started_at
  from public.student_class_memberships m join public.profiles s on s.id=m.student_id
  join public.classes c on c.id=m.class_id
  where m.class_id=p_class and m.ended_at is null and m.started_at<=statement_timestamp()
   and s.active and s.role='student'
   and upper(btrim(c.class_name))<>'TEST CLASS'
   and not exists(select 1 from public.admin_reward_sandbox_bindings b where b.student_id=m.student_id)
 ), standard_source as materialized (
  select e.id,e.user_id student_id,e.attempt_id,e.occurred_at,e.metadata,e.score,e.max_score
  from roster r join public.activity_events e on e.user_id=r.student_id
  where e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
   and e.occurred_at>=greatest(p_start,r.started_at) and e.occurred_at<p_end
   and e.occurred_at<=statement_timestamp() and (e.class_id is null or e.class_id=p_class)
   and coalesce(e.metadata->>'preview','false')<>'true' and coalesce(e.metadata->>'synthetic','false')<>'true'
 ), standard_ranked as materialized (
  -- Dense ranking uses the same JSONB identity equality as COUNT(DISTINCT).
  select e.*,dense_rank() over(partition by student_id,attempt_id order by jsonb_build_array(score,max_score,metadata->>'outcome',metadata->>'attempt_number',metadata->>'support_level',metadata->>'unit_number',metadata->>'pathway_id',metadata->>'occurrence_id',metadata->>'mission_id',metadata->>'question_type')) identity_rank
  from standard_source e
 ), standard_identity as materialized (
  select e.*,max(identity_rank) over(partition by student_id,attempt_id) variants
  from standard_ranked e
 ), standard_dedup as (
  select distinct on (e.student_id,coalesce(e.attempt_id,e.id)) e.*
  from standard_identity e
  where not exists(select 1 from public.vocabulary_adaptive_attempts a where a.student_id=e.student_id and a.attempt_id=e.attempt_id and a.recorded_at<p_end)
  order by e.student_id,coalesce(e.attempt_id,e.id),e.occurred_at,e.id
 ),
 attempts as (
  select e.student_id,e.attempt_id,e.occurred_at recorded_at,
   case when e.attempt_id is null or coalesce(e.variants,0)<>1 then null
    when e.score=1 and e.max_score=1 and e.metadata->>'outcome'='correct' then true
    when e.score=0 and e.max_score=1 and e.metadata->>'outcome'='try_again' then false else null end correct,
   case when e.metadata->>'unit_number' ~ '^[0-9]{1,3}$' then (e.metadata->>'unit_number')::integer end unit_number,
   e.metadata->>'pathway_id' pathway_id,e.metadata->>'occurrence_id' occurrence_id,
   e.metadata->>'mission_id' session_id,e.metadata->>'question_type' question_family
  from standard_dedup e
  where e.attempt_id is not null and e.metadata->>'support_level'='none'
   and case when e.metadata->>'attempt_number' ~ '^[0-9]{1,6}$' then (e.metadata->>'attempt_number')::integer=1 else false end
 ), candidates as materialized (
  select distinct on(student_id,unit_number,pathway_id,occurrence_id,session_id,question_family) *
  from attempts where pathway_id in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')
   and unit_number between 1 and 20 and nullif(occurrence_id,'') is not null
   and nullif(session_id,'') is not null and nullif(question_family,'') is not null
  order by student_id,unit_number,pathway_id,occurrence_id,session_id,question_family,recorded_at,attempt_id
 ), paths as materialized (
  select student_id,unit_number,pathway_id,count(*) total,count(correct) known,
   count(*) filter(where correct) correct
  from candidates group by 1,2,3
 ), sufficient as materialized (
  select *,correct::numeric/known rate from paths where known>=10 and known>=0.8*total
 ), target_evidence as materialized (
  select c.student_id,c.unit_number,c.pathway_id,c.occurrence_id,o.vocabulary_id,v.term,
   count(c.correct) known,count(*) filter(where c.correct=false) incorrect,
   count(distinct c.session_id) filter(where c.correct=false) error_sessions
  from candidates c join sufficient s using(student_id,unit_number,pathway_id)
  join public.vocabulary_unit_occurrences o on o.occurrence_id=c.occurrence_id and o.unit_number=c.unit_number
  join public.vocabulary_items v on v.vocabulary_id=o.vocabulary_id
  group by 1,2,3,4,5,6
 ), recurring as materialized (
  select * from target_evidence where known>=3 and incorrect>=2 and error_sessions>=2
 ), classified as materialized (
  select s.*,case when s.rate<0.6 or exists(select 1 from recurring r where r.student_id=s.student_id and r.unit_number=s.unit_number and r.pathway_id=s.pathway_id)
   then 'foundation' when s.rate<0.8 then 'consolidation' else 'extension' end group_name
  from sufficient s
 ), totals as (
  select p.unit_number,p.pathway_id,count(*) observed,count(c.student_id) sufficient,
   count(*) filter(where c.group_name='foundation') affected,
   sum(p.correct) pooled_correct,sum(p.known) pooled_known,
   avg(c.rate) student_weighted_accuracy,
   coalesce(jsonb_agg(c.student_id order by c.student_id) filter(where c.group_name='foundation'),'[]') foundation,
   coalesce(jsonb_agg(c.student_id order by c.student_id) filter(where c.group_name='consolidation'),'[]') consolidation,
   coalesce(jsonb_agg(c.student_id order by c.student_id) filter(where c.group_name='extension'),'[]') extension
  from paths p left join classified c using(student_id,unit_number,pathway_id)
  group by 1,2
 ), targets as (
  select e.unit_number,e.pathway_id,e.occurrence_id,e.vocabulary_id,e.term,
   count(*) filter(where e.known>=3) sufficient,
   count(r.student_id) affected,
   jsonb_agg(r.student_id order by r.student_id) filter(where r.student_id is not null) students
  from target_evidence e left join recurring r using(student_id,unit_number,pathway_id,occurrence_id,vocabulary_id,term)
  group by 1,2,3,4,5 having count(r.student_id)>0
 ), ranked_targets as (
  select *,row_number() over(partition by unit_number,pathway_id order by affected desc,term,occurrence_id) target_rank
  from targets
 )
 select jsonb_build_object('evidenceContract','phase3b-v1','classId',p_class,
  'eligibleStudents',coalesce((select jsonb_agg(student_id order by student_id) from roster),'[]'),
  'studentsWithEvidence',(select count(distinct student_id) from sufficient),
  'studentsWithOpportunities',(select count(distinct student_id) from paths),
  'paths',coalesce((select jsonb_agg(to_jsonb(t) order by affected desc,unit_number,pathway_id) from totals t),'[]'),
  'targets',coalesce((select jsonb_agg(to_jsonb(t) order by unit_number,pathway_id,target_rank) from ranked_targets t where target_rank<=20),'[]'))
 into v_result;
 return v_result;
end $$;
revoke all on function public.class_learning_intelligence(uuid,timestamptz,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.class_learning_intelligence(uuid,timestamptz,timestamptz,boolean) to authenticated;
