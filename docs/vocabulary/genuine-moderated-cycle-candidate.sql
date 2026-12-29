-- Local candidate only. Not authorised for hosted deployment until all release gates pass.
-- Retain administrator sandbox ownership; null owner denotes genuine class evidence.
begin;
alter table assessment_candidate.evidence_cycles alter column sandbox_owner drop not null;
create function assessment_candidate.moderated_class_allowed(p_actor uuid,p_class uuid)
returns boolean language sql stable set search_path='' as $$
 select public.assessment_candidate_sandbox_class_scope(p_actor,p_class)
 or (assessment_candidate.teacher_allowed(p_class,p_actor)
 and exists(select 1 from assessment_candidate.approved_classes a where a.class_id=p_class))
$$;
revoke all on function assessment_candidate.moderated_class_allowed(uuid,uuid) from public,anon,authenticated;
create or replace function public.assessment_candidate_create_cycle(p_actor uuid,p_class uuid,p_baseline uuid,p_followup uuid,p_delayed uuid,p_plan text,p_moderation text,p_min integer,p_max integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare ids uuid[]:=array[p_baseline,p_followup,p_delayed]; s assessment_candidate.sessions; baseline assessment_candidate.sessions;
 fingerprint text; coverage text; n integer; total integer; keys jsonb:='{}'; result uuid; i integer;
begin
 if not assessment_candidate.moderated_class_allowed(p_actor,p_class) then raise exception 'ACCESS_DENIED'; end if;
 if p_baseline is null or p_followup is null or p_delayed is null or p_baseline=p_followup or p_baseline=p_delayed or p_followup=p_delayed
 or p_plan is null or length(btrim(p_plan)) not between 1 and 1000 or p_moderation is null or length(btrim(p_moderation)) not between 1 and 1000
 or p_min is null or p_max is null or p_min<1 or p_max<p_min or p_max>365 then raise exception 'INVALID_TRANSITION'; end if;
 -- Lock selected drafts in a consistent order, including simultaneous registrations.
 perform 1 from assessment_candidate.sessions x where x.id=any(ids) order by x.id for update;
 if exists(select 1 from assessment_candidate.evidence_cycles c where c.baseline_id=any(ids) or c.followup_id=any(ids) or c.delayed_id=any(ids)) then raise exception 'INVALID_TRANSITION'; end if;
 for i in 1..3 loop
   select * into s from assessment_candidate.sessions x where x.id=ids[i];
   if not found or s.sandbox_owner is distinct from (case when public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then p_actor end) or s.class_key is distinct from p_class::text
   or s.state<>'draft' or s.makeup_of is not null or s.archived_at is not null or not assessment_candidate.can_manage_session(s.id,p_actor) then raise exception 'ACCESS_DENIED'; end if;
   select count(*) into n from assessment_candidate.items x where x.session_id=s.id;
   fingerprint:=assessment_candidate.cycle_fingerprint(s.id,false);
   if n<1 or fingerprint is null or exists(select 1 from assessment_candidate.items x where x.session_id=s.id and (x.occurrence_key is null or x.catalogue_version is null)) then raise exception 'INVALID_TRANSITION'; end if;
   if i=1 then baseline:=s; total:=n; coverage:=assessment_candidate.cycle_fingerprint(s.id,true); end if;
   if s.duration_seconds<>baseline.duration_seconds or n<>total or assessment_candidate.cycle_fingerprint(s.id,true) is distinct from coverage then raise exception 'INVALID_TRANSITION'; end if;
   keys:=keys||jsonb_build_object((array['baseline','followup','delayed'])[i],fingerprint);
   update assessment_candidate.sessions set evidence_phase=(array['baseline','followup','delayed'])[i] where id=s.id;
   insert into assessment_candidate.audit(session_id,actor_id,action) values(s.id,p_actor,'cycle-moderated');
 end loop;
 insert into assessment_candidate.evidence_cycles(sandbox_owner,class_key,baseline_id,followup_id,delayed_id,practice_plan,moderation_note,delay_min_days,delay_max_days,duration_seconds,total,coverage_fingerprint,fingerprints)
 values(case when public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then p_actor end,p_class::text,p_baseline,p_followup,p_delayed,btrim(p_plan),btrim(p_moderation),p_min,p_max,baseline.duration_seconds,total,coverage,keys) returning id into result;
 return result;
end $$;
revoke all on function public.assessment_candidate_create_cycle(uuid,uuid,uuid,uuid,uuid,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.assessment_candidate_create_cycle(uuid,uuid,uuid,uuid,uuid,text,text,integer,integer) to service_role;

create or replace function public.assessment_candidate_cycles(p_actor uuid,p_class uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not assessment_candidate.moderated_class_allowed(p_actor,p_class) then raise exception 'ACCESS_DENIED'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',s.title,'practicePlan',c.practice_plan,'moderatedAt',c.moderated_at) order by c.moderated_at desc),'[]')
 from (select * from assessment_candidate.evidence_cycles where sandbox_owner is not distinct from (case when public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then p_actor end) and class_key=p_class::text order by moderated_at desc limit 50) c
 join assessment_candidate.sessions s on s.id=c.baseline_id);
end $$;
revoke all on function public.assessment_candidate_cycles(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_cycles(uuid,uuid) to service_role;

create or replace function public.assessment_candidate_cycle_report(p_actor uuid,p_class uuid,p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c assessment_candidate.evidence_cycles; result jsonb;
begin
 if not assessment_candidate.moderated_class_allowed(p_actor,p_class) then raise exception 'ACCESS_DENIED'; end if;
 select * into c from assessment_candidate.evidence_cycles where id=p_cycle and sandbox_owner is not distinct from (case when public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then p_actor end) and class_key=p_class::text;
 if not found then raise exception 'ACCESS_DENIED'; end if;
 with selected as (
   select s.*,assessment_candidate.cycle_fingerprint(s.id,false) benchmark,assessment_candidate.cycle_fingerprint(s.id,true) coverage,
   (select count(*) from assessment_candidate.items i where i.session_id=s.id) total
   from assessment_candidate.sessions s where s.id in(c.baseline_id,c.followup_id,c.delayed_id) and s.sandbox_owner is not distinct from (case when public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then p_actor end) and s.class_key=p_class::text and s.state='released'
 ), cohort as (select distinct e.student_id from assessment_candidate.eligibility e join selected s on s.id=e.session_id),
 attempts as (
   select e.session_id,e.student_id,case when r.finalisation='manual' then 'submitted' when e.started_at is not null then 'incomplete' else 'not_started' end status,
   case when r.finalisation='manual' then r.score end score,case when r.finalisation='manual' then r.total end total,case when r.finalisation='manual' then r.item_results end items
   from assessment_candidate.eligibility e join selected s on s.id=e.session_id left join assessment_candidate.submissions r on r.session_id=e.session_id and r.student_id=e.student_id
 )
 select jsonb_build_object('synthetic',c.sandbox_owner is not null,'cycle',jsonb_build_object('id',c.id,'practicePlan',c.practice_plan,'moderatedAt',c.moderated_at,'delayMinDays',c.delay_min_days,'delayMaxDays',c.delay_max_days,'baselineId',c.baseline_id,'followupId',c.followup_id,'delayedId',c.delayed_id,
   'durationSeconds',c.duration_seconds,'total',c.total,'coverageFingerprint',c.coverage_fingerprint,'fingerprints',c.fingerprints,'condition','supervised-independent','scoringVersion','strict-correct-v1'),
 'cohort',(select coalesce(jsonb_agg(student_id),'[]') from cohort),
 'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'phase',s.evidence_phase,'cycleId',c.id,'released',true,'benchmark',s.benchmark,'coverageFingerprint',s.coverage,'durationSeconds',s.duration_seconds,'total',s.total,'condition','supervised-independent','scoringVersion','strict-correct-v1',
 'openedAt',s.opened_at,'closedAt',s.closed_at,'eligibleIds',(select coalesce(jsonb_agg(e.student_id),'[]') from assessment_candidate.eligibility e where e.session_id=s.id))),'[]') from selected s),
 'attempts',(select coalesce(jsonb_agg(jsonb_build_object('formId',session_id,'studentId',student_id,'status',status,'score',score,'total',total,'items',items,'released',true,'source','supervised')),'[]') from attempts)) into result;
 return result;
end $$;
revoke all on function public.assessment_candidate_cycle_report(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_cycle_report(uuid,uuid,uuid) to service_role;
create or replace function public.assessment_candidate_intervention_review(p_actor uuid,p_class uuid,p_cycle uuid,p_proposal jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c assessment_candidate.evidence_cycles; r assessment_candidate.intervention_reviews; evidence jsonb;
begin
 if not assessment_candidate.moderated_class_allowed(p_actor,p_class) then raise exception 'ACCESS_DENIED'; end if;
 select * into c from assessment_candidate.evidence_cycles where id=p_cycle and sandbox_owner is not distinct from (case when public.assessment_candidate_sandbox_class_scope(p_actor,p_class) then p_actor end) and class_key=p_class::text for update;
 if not found then raise exception 'ACCESS_DENIED'; end if;
 select * into r from assessment_candidate.intervention_reviews where cycle_id=p_cycle;
 if found then return jsonb_build_object('reviewedAt',r.reviewed_at,'proposal',r.proposal); end if;
 if p_proposal is null then return null; end if;
 if p_proposal->>'status' is distinct from 'teacher_review_required'
  or jsonb_typeof(p_proposal->'rows') is distinct from 'array'
  or jsonb_array_length(p_proposal->'rows')<1
 then raise exception 'INVALID_TRANSITION'; end if;
 evidence:=public.assessment_candidate_cycle_report(p_actor,p_class,p_cycle);
 -- Independently enforce distinct released baseline/follow-up and prospective
 -- coverage. The Edge also validates score rows and computes the thresholds.
 if c.total<5 or c.fingerprints->>'baseline'=c.fingerprints->>'followup' or
  (select count(*) from jsonb_array_elements(evidence->'forms') f where f->>'phase' in ('baseline','followup')
    and f->>'released'='true' and f->>'coverageFingerprint'=c.coverage_fingerprint
    and f->>'benchmark'=c.fingerprints->>(f->>'phase') and (f->>'openedAt')::timestamptz>c.moderated_at)<>2
 or exists(select 1 from jsonb_array_elements(p_proposal->'rows') x
    where not (evidence->'cohort' ? (x->>'studentId'))
    or x->>'proposal' not in ('improved','persistent_weakness','inconclusive','insufficient_evidence'))
 then raise exception 'INVALID_TRANSITION'; end if;
 -- Store the reviewed synthetic pair only, not raw responses, delayed results
 -- or unrelated genuine student evidence.
 insert into assessment_candidate.intervention_reviews(cycle_id,reviewed_by,proposal,evidence_digest)
 values(p_cycle,p_actor,p_proposal,md5((jsonb_build_object('cycle',evidence->'cycle',
  'forms',(select jsonb_agg(f order by f->>'id') from jsonb_array_elements(evidence->'forms') f where f->>'phase' in ('baseline','followup')),
  'attempts',(select jsonb_agg(a order by a->>'formId',a->>'studentId') from jsonb_array_elements(evidence->'attempts') a where a->>'formId' in (c.baseline_id::text,c.followup_id::text))))::text))
 returning * into r;
 return jsonb_build_object('reviewedAt',r.reviewed_at,'proposal',r.proposal);
end $$;
revoke all on function public.assessment_candidate_intervention_review(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.assessment_candidate_intervention_review(uuid,uuid,uuid,jsonb) to service_role;
create function public.assessment_candidate_approved_classes(p_actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'className',c.class_name) order by c.class_name,c.id),'[]'::jsonb)
 from assessment_candidate.approved_classes a join public.classes c on c.id=a.class_id
 where assessment_candidate.teacher_allowed(c.id,p_actor)
$$;
revoke all on function public.assessment_candidate_approved_classes(uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_approved_classes(uuid) to service_role;
commit;
