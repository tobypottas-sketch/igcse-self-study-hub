-- Phase 3C candidate. Atomic link to existing homework, not a second assignment system.
-- Existing recommendations and homework remain untouched. No student pilot activation.
alter table public.learning_interventions
 add column homework_assignment_id uuid references public.homework_assignments(id) on delete restrict;
create unique index learning_interventions_homework_link
 on public.learning_interventions(homework_assignment_id) where homework_assignment_id is not null;

create function public.homework_publish_intervention(
 p_request uuid,p_class uuid,p_title text,p_instructions text,p_unit integer,p_pathway text,
 p_target integer,p_due timestamptz,p_students uuid[],p_source text,p_start timestamptz,p_end timestamptz,
 p_as_of timestamptz,p_assigned_only boolean,p_occurrences text[] default '{}'
) returns uuid language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid();
 v_id uuid;
 v_intervention uuid;
 v_existing public.homework_assignments;
 v_evidence jsonb;
 v_path jsonb;
 v_targets jsonb;
 v_students uuid[];
 v_scope text;
 v_context jsonb;
 v_cutoff timestamptz;
begin
 if not exists(select 1 from public.profiles a where a.id=v_actor and a.active
  and not a.must_change_password and a.role in ('teacher','admin'))
 or not coalesce(private.homework_can_manage(p_class,v_actor),false)
 then raise exception 'Class is unavailable' using errcode='42501'; end if;
 if p_request is null or p_class is null or p_students is null or cardinality(p_students) not between 1 and 100
 or array_position(p_students,null) is not null or p_source is null or p_source not in ('class','individual')
 or (p_source='individual' and cardinality(p_students)<>1)
 or p_unit is null or p_unit not between 1 and 20 or p_pathway is null
 or p_pathway not in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')
 or p_start is null or p_end is null or p_as_of is null or not isfinite(p_start)
 or not isfinite(p_end) or not isfinite(p_as_of) or p_as_of>statement_timestamp()
 or p_end<=p_start or p_end-p_start>interval '366 days' or p_as_of<p_start
 or p_assigned_only is null or p_occurrences is null or cardinality(p_occurrences)>20
 or array_position(p_occurrences,null) is not null
 or cardinality(p_occurrences)<>(select count(distinct id) from unnest(p_occurrences) id)
 then raise exception 'Invalid intervention request' using errcode='22023'; end if;
 select array_agg(distinct student order by student) into v_students from unnest(p_students) student;
 if cardinality(v_students)<>cardinality(p_students) then
  raise exception 'Duplicate recipients' using errcode='22023'; end if;
 v_cutoff:=least(p_end,p_as_of+interval '1 millisecond');
 if v_cutoff<=p_start then raise exception 'Invalid evidence window' using errcode='22023'; end if;
 -- Same lock and request namespace as homework_publish. Retry must resolve the exact existing link.
 perform pg_advisory_xact_lock(hashtextextended('homework:'||v_actor::text||':'||p_request::text,0));
 select * into v_existing from public.homework_assignments where owner_id=v_actor and request_id=p_request;
 if found then
  select id into v_intervention from public.learning_interventions
   where homework_assignment_id=v_existing.id and created_by=v_actor
    and context->>'source'='phase3c'
    and context->>'evidenceSource'=p_source
    and (context->>'evidenceStart')::timestamptz=p_start
    and (context->>'evidenceEnd')::timestamptz=v_cutoff
    and (context->>'evidenceAsOf')::timestamptz=p_as_of
    and (context->>'assignedOnly')::boolean=p_assigned_only
    and context->'requestedOccurrences'=(select coalesce(jsonb_agg(x order by x),'[]') from (select distinct unnest(p_occurrences) x) t);
  if v_intervention is null or v_existing.class_id<>p_class or v_existing.unit_number<>p_unit
   or v_existing.pathway_id<>p_pathway or v_existing.mission_target<>p_target or v_existing.due_at<>p_due
   or v_existing.title<>btrim(p_title) or v_existing.instructions<>coalesce(p_instructions,'')
   or v_students is distinct from (select array_agg(student_id order by student_id) from public.homework_recipients where assignment_id=v_existing.id)
  then raise exception 'Request already used for different homework' using errcode='22023'; end if;
  return v_existing.id;
 end if;
 if exists(select 1 from unnest(p_occurrences) id where not exists(
  select 1 from public.vocabulary_set_members m join public.vocabulary_unit_occurrences o on o.occurrence_id=m.occurrence_id and o.unit_number=m.unit_number
  where m.occurrence_id=id and m.unit_number=p_unit and m.pathway_id=p_pathway and o.active and o.status='live'
 )) then raise exception 'Vocabulary target unavailable' using errcode='22023'; end if;
 -- Server regenerates the original scoped practice evidence. Never trust a rendered name or client counts.
 v_evidence:=public.class_learning_intelligence(p_class,p_start,v_cutoff,p_assigned_only);
 if v_evidence->>'evidenceContract' is distinct from 'phase3b-v1' or exists(
  select 1 from unnest(v_students) id where not (coalesce(v_evidence->'eligibleStudents','[]') ? id::text)
 ) then raise exception 'Class membership changed; review evidence again' using errcode='22023'; end if;
 if p_source='class' then
  select x into v_path from jsonb_array_elements(v_evidence->'paths') x
   where (x->>'unit_number')::integer=p_unit and x->>'pathway_id'=p_pathway;
  if v_path is null then raise exception 'Practice evidence unavailable' using errcode='22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('occurrenceId',x->>'occurrence_id','vocabularyId',x->>'vocabulary_id') order by x->>'occurrence_id'),'[]') into v_targets
   from jsonb_array_elements(v_evidence->'targets') x
   where (x->>'unit_number')::integer=p_unit and x->>'pathway_id'=p_pathway
     and x->>'occurrence_id'=any(p_occurrences) and exists(select 1 from unnest(v_students) id where x->'students' ? id::text);
 else
  v_evidence:=public.student_learning_intelligence(v_students[1],p_start,v_cutoff,p_unit,p_pathway,1,0,false,p_assigned_only);
  if v_evidence->>'evidenceContract' is distinct from 'phase3a-v1' then raise exception 'Practice evidence unavailable' using errcode='22023'; end if;
  select x into v_path from jsonb_array_elements(v_evidence->'pathways') x
   where (x->>'unit_number')::integer=p_unit and x->>'pathway_id'=p_pathway and (x->>'diagnostic_known')::integer>=10
    and (x->>'diagnostic_known')::numeric>=0.8*(x->>'diagnostic_total')::numeric;
  select coalesce(jsonb_agg(jsonb_build_object('occurrenceId',x->>'occurrence_id','vocabularyId',x->>'vocabulary_id') order by x->>'occurrence_id'),'[]') into v_targets
   from jsonb_array_elements(v_evidence->'troubleSpots') x
   where (x->>'unit_number')::integer=p_unit and x->>'pathway_id'=p_pathway
    and x->>'occurrence_id'=any(p_occurrences) and (x->>'known')::integer>=3 and (x->>'error_sessions')::integer>=2;
  if v_path is null and jsonb_array_length(v_targets)=0 then raise exception 'Practice evidence unavailable' using errcode='22023'; end if;
 end if;
 if jsonb_array_length(v_targets)<>cardinality(p_occurrences) then raise exception 'Selected target evidence changed; review the targets again' using errcode='22023'; end if;
 -- Only actual evidence identities are retained, no other students' scores or names.
 v_context:=jsonb_build_object('source','phase3c','evidenceSource',p_source,'evidenceStart',p_start,
   'evidenceEnd',v_cutoff,'evidenceAsOf',p_as_of,'assignedOnly',p_assigned_only,
   'evidenceCondition','first-response-no-presented-support','unitNumber',p_unit,'pathwayId',p_pathway,
   'targetScope',case when jsonb_array_length(v_targets)>0 then 'exact-targets' else 'unit-pathway' end,'targets',v_targets,
   'requestedOccurrences',(select coalesce(jsonb_agg(x order by x),'[]') from (select distinct unnest(p_occurrences) x) t));
 v_scope:=case when cardinality(v_students)=1 then 'student' else 'group' end;
 -- Existing Homework Centre creates and freezes eligible recipients with all existing safeguards.
 v_id:=public.homework_publish(p_request,p_class,p_title,p_instructions,p_unit,p_pathway,p_target,p_due,v_students);
 insert into public.learning_interventions(created_by,intervention_type,target_scope,learning_area,skill,
  context,session,status,reason_code,due_at,homework_assignment_id)
 values(v_actor,'assignment',v_scope,'vocabulary_paraphrase',p_pathway,v_context,
  jsonb_build_object('mode','homework','missionTarget',p_target),'assigned','teacher_confirmed_targeted_practice',p_due,v_id)
 returning id into v_intervention;
 insert into public.learning_intervention_targets(intervention_id,student_id)
 select v_intervention,student_id from public.homework_recipients where assignment_id=v_id;
 return v_id;
end
$$;
revoke all on function public.homework_publish_intervention(uuid,uuid,text,text,integer,text,integer,timestamptz,uuid[],text,timestamptz,timestamptz,timestamptz,boolean,text[]) from public,anon,authenticated;
grant execute on function public.homework_publish_intervention(uuid,uuid,text,text,integer,text,integer,timestamptz,uuid[],text,timestamptz,timestamptz,timestamptz,boolean,text[]) to authenticated;

-- Do not silently broaden confirmed intervention recipients through the normal
-- "add students" route. Existing non-intervention homework is unchanged.
create function private.homework_intervention_recipient_guard() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.learning_interventions where homework_assignment_id=new.assignment_id)
 and not exists(select 1 from public.homework_recipients where assignment_id=new.assignment_id and student_id=new.student_id)
 then raise exception 'Prepare a new targeted intervention for additional students' using errcode='22023'; end if;
 return new;
end
$$;
revoke all on function private.homework_intervention_recipient_guard() from public,anon,authenticated;
create trigger homework_intervention_recipient_guard before insert on public.homework_recipients
 for each row execute function private.homework_intervention_recipient_guard();

-- Small metadata read for the selected assignment; actual completion continues to
-- come from the existing Homework Centre read/archival eligibility calculation.
create function public.homework_intervention_read(p_assignment uuid) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active
  and not p.must_change_password and p.role in ('teacher','admin'))
 or not exists(select 1 from public.homework_assignments a where a.id=p_assignment
  and private.homework_can_manage(a.class_id,a.owner_id))
 then raise exception 'Assignment unavailable' using errcode='42501'; end if;
 select jsonb_build_object('id',i.id,'context',i.context,'outcomeStatus',i.outcome_status,'reviewedAt',i.reviewed_at)
 into v_result from public.learning_interventions i where i.homework_assignment_id=p_assignment;
 return v_result;
end
$$;
revoke all on function public.homework_intervention_read(uuid) from public,anon,authenticated;
grant execute on function public.homework_intervention_read(uuid) to authenticated;
