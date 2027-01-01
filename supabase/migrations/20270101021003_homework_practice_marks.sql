
-- Read-only practice-mark calculation; no changes to completion, attempt recording, XP or merits.
-- Standard, adaptive and exact-target eligibility mirrors private.homework_vocabulary_progress.
create or replace function private.homework_mark_evidence(p_assignment uuid)
returns table(student_id uuid,evidence_id uuid,evidence_kind text,completed_at timestamptz,earned integer)
language sql stable set search_path='' as $$
with a as materialized (
 select h.*, exists(select 1 from public.learning_interventions i where i.homework_assignment_id=h.id and i.context->>'targetScope'='exact-targets') targeted
 from public.homework_assignments h where h.id=p_assignment and h.module='vocabulary'
), recipients as materialized (
 select r.student_id,a.*,least(statement_timestamp(),a.cancelled_at,a.archived_at,
 case when sm.id is null then a.assigned_at-interval '1 microsecond' else sm.ended_at-interval '1 microsecond' end) cutoff
 from a join public.homework_recipients r on r.assignment_id=a.id
 left join public.student_class_memberships sm on sm.id=r.membership_id
), candidates as materialized (
 select r.student_id,m.mission_id evidence_id,'mission'::text evidence_kind,m.completed_at,s.started_at,m.set_number,m.mission_size,r.class_id,r.assigned_at,r.unit_number,r.pathway_id,r.mission_target,
 rm.assignment_id revision_assignment,rm.target_ids revision_targets
 from recipients r join public.vocabulary_missions m on m.student_id=r.student_id and m.unit_number=r.unit_number and m.pathway_id=r.pathway_id
 join public.vocabulary_mission_starts s on s.mission_id=m.mission_id and s.student_id=m.student_id and s.status='completed'
 left join public.homework_revision_missions rm on rm.mission_id=m.mission_id
 where not r.targeted and m.mission_kind='pathway' and m.completed_at between r.assigned_at and r.cutoff
 and (m.set_number is not null or m.completed_at<(select cutover_at from private.homework_revision_cutover where singleton)
 or (rm.assignment_id=r.id and rm.student_id=r.student_id and rm.unit_number=r.unit_number and rm.pathway_id=r.pathway_id and rm.started_at>=r.assigned_at))
 union all
 select r.student_id,c.challenge_id,'adaptive',c.verified_at,null::timestamptz,null::integer,null::integer,r.class_id,r.assigned_at,r.unit_number,r.pathway_id,r.mission_target,null::uuid,null::text[]
 from recipients r join public.vocabulary_adaptive_completions c on c.student_id=r.student_id and c.unit_number=r.unit_number and c.pathway_id=r.pathway_id
 where not r.targeted and c.classification='verified_accelerated' and c.verified_at between r.assigned_at and r.cutoff
 union all
 select r.student_id,e.round_id,'targeted',e.completed_at,tr.started_at,null::integer,null::integer,r.class_id,r.assigned_at,r.unit_number,r.pathway_id,r.mission_target,null::uuid,null::text[]
 from recipients r cross join lateral private.homework_target_round_evidence(r.id,r.student_id,r.assigned_at,r.cutoff) e
 join private.homework_target_rounds tr on tr.id=e.round_id
 where r.targeted and e.completed_at is not null and e.round_number<=r.mission_target
), ranked as (
 select c.*,row_number() over(partition by c.student_id order by c.completed_at,c.evidence_id,c.evidence_kind) ordinal
 from candidates c
), selected as materialized (select * from ranked where ordinal<=mission_target),
-- A known explicitly linked revision belongs only to its assignment. For ordinary missions,
-- historic records have only time/unit/pathway attribution; ambiguous competing assignments fail closed.
eligible as materialized (
 select s.*,case when s.evidence_kind='targeted' then true
 when s.evidence_kind='adaptive' then false
 when s.started_at<s.assigned_at then false
 when s.revision_assignment is not null then s.revision_assignment=p_assignment
 else not exists (
  select 1 from public.homework_recipients rr join public.homework_assignments other on other.id=rr.assignment_id
  left join public.student_class_memberships mm on mm.id=rr.membership_id
  where rr.student_id=s.student_id and other.id<>p_assignment and other.module='vocabulary'
   and other.unit_number=s.unit_number and other.pathway_id=s.pathway_id
   and not exists(select 1 from public.learning_interventions i where i.homework_assignment_id=other.id and i.context->>'targetScope'='exact-targets')
   and s.completed_at between other.assigned_at and least(statement_timestamp(),other.cancelled_at,other.archived_at,
    case when mm.id is null then other.assigned_at-interval '1 microsecond' else mm.ended_at-interval '1 microsecond' end)
   and (s.set_number is not null or s.completed_at<(select cutover_at from private.homework_revision_cutover where singleton))
   and (select count(*) from (
     select vm.mission_id id,vm.completed_at from public.vocabulary_missions vm
     join public.vocabulary_mission_starts vs on vs.mission_id=vm.mission_id and vs.student_id=vm.student_id and vs.status='completed'
     where vm.student_id=rr.student_id and vm.unit_number=other.unit_number and vm.pathway_id=other.pathway_id and vm.mission_kind='pathway'
       and vm.completed_at>=other.assigned_at and (vm.completed_at,vm.mission_id)<(s.completed_at,s.evidence_id)
       and (vm.set_number is not null or vm.completed_at<(select cutover_at from private.homework_revision_cutover where singleton)
       or exists(select 1 from public.homework_revision_missions rv where rv.assignment_id=other.id and rv.mission_id=vm.mission_id and rv.student_id=rr.student_id and rv.unit_number=other.unit_number and rv.pathway_id=other.pathway_id and rv.started_at>=other.assigned_at))
     union all
     select ac.challenge_id,ac.verified_at from public.vocabulary_adaptive_completions ac
     where ac.student_id=rr.student_id and ac.unit_number=other.unit_number and ac.pathway_id=other.pathway_id and ac.classification='verified_accelerated'
      and ac.verified_at>=other.assigned_at and (ac.verified_at,ac.challenge_id)<(s.completed_at,s.evidence_id)
   ) prior) < other.mission_target
 ) end unambiguous
 from selected s
), marks as (
 select s.student_id,s.evidence_id,s.evidence_kind,s.completed_at,
 case when not s.unambiguous then null
 when s.evidence_kind='mission' and (s.set_number is not null or s.revision_assignment=p_assignment) and s.mission_size=10 and ev.n=10 and ev.distinct_targets=10 and ev.valid=10
  and (s.revision_assignment is null or ev.targets=(select array_agg(t order by t) from unnest(s.revision_targets) t))
  and (s.set_number is null or ev.targets=(select array_agg(sm.occurrence_id order by sm.occurrence_id) from public.vocabulary_set_members sm where sm.unit_number=s.unit_number and sm.pathway_id=s.pathway_id and sm.set_number=s.set_number))
 then ev.earned
 when s.evidence_kind='targeted' and tr.n=10 and tr.valid=10 then tr.earned
 else null end::integer earned
 from eligible s
 left join lateral (
  select count(*) n,count(distinct e.metadata->>'occurrence_id') distinct_targets,
  array_agg(e.metadata->>'occurrence_id' order by e.metadata->>'occurrence_id') targets,
  count(*) filter(where e.attempt_id is not null and e.class_id=s.class_id and e.metadata->>'unit_number'=s.unit_number::text and e.metadata->>'pathway_id'=s.pathway_id
   and e.metadata->>'occurrence_id' is not null and e.metadata->>'retry_used'='false' and e.metadata->>'support_level' in ('none','light','major')
   and e.metadata->>'question_type' in ('meaning_match','paraphrase_match','context_inference','question_text_bridge','context_gap_fill','replace_phrase','produce_paraphrase','use_target','identify_inaccurate_paraphrase','mini_mixed_check','which_situation_fits','meaning_in_context','correct_usage','collocation_builder','word_family_switch','find_evidence','phrase_match','build_paraphrase','complete_paraphrase','rewrite_phrase','same_idea','spot_meaning_change','build_same_idea','rewrite_idea','improve_vocabulary','explain_another_way','definition_to_word','word_definition_match','drag_word_definition','drag_definition_word','gap_fill_bank','drag_word_sentence','type_missing_word','spell_word','choose_word_sentence','word_family_choice','type_word_from_definition','context_sentence_match','word_family_match','precision_choice','precision_match','spelling_choice','spelling_cue_match','spelling_rebuild','spell_in_context','gloss_in_context_type','type_in_passage','word_family_identify','family_multi_form','precision_type_cued','upgrade_passage','spot_the_error')
   and (e.metadata->>'question_type'<>'word_definition_match' or e.score=0 or jsonb_typeof(e.metadata->'match_first_check_correct')='boolean')
   and e.max_score=1 and ((e.score=1 and e.metadata->>'outcome'='correct') or (e.score=0 and e.metadata->>'outcome'='try_again'))) valid,
  count(*) filter(where e.score=1 and e.metadata->>'support_level'='none' and (e.metadata->>'question_type'<>'word_definition_match' or e.metadata->'match_first_check_correct'='true'::jsonb)) earned
  from public.activity_events e where s.evidence_kind='mission' and s.unambiguous and e.user_id=s.student_id and e.app_key='vocabulary_paraphrase'
   and e.event_type='question_attempt' and e.occurred_at between s.started_at and s.completed_at
   and e.metadata->>'mission_id'=s.evidence_id::text and e.metadata->>'attempt_number'='1' and e.metadata->>'recovery'='false'
 ) ev on true
 left join lateral (
  select count(*) n,count(*) filter(where e.attempt_id is not null and e.class_id=s.class_id and e.metadata->>'occurrence_id'=q.occurrence_id
    and e.metadata->>'unit_number'=s.unit_number::text and e.metadata->>'pathway_id'=s.pathway_id
    and e.metadata->>'attempt_number'='1' and e.metadata->>'recovery'='false' and e.metadata->>'retry_used'='false'
    and e.metadata->>'support_level' in ('none','light','major') and e.metadata->>'mission_id' is null
    and e.metadata->>'adaptive_challenge_id' is null and e.metadata->>'question_type' in ('meaning_match','paraphrase_match','context_inference','question_text_bridge','context_gap_fill','replace_phrase','produce_paraphrase','use_target','identify_inaccurate_paraphrase','mini_mixed_check','which_situation_fits','meaning_in_context','correct_usage','collocation_builder','word_family_switch','find_evidence','phrase_match','build_paraphrase','complete_paraphrase','rewrite_phrase','same_idea','spot_meaning_change','build_same_idea','rewrite_idea','improve_vocabulary','explain_another_way','definition_to_word','word_definition_match','drag_word_definition','drag_definition_word','gap_fill_bank','drag_word_sentence','type_missing_word','spell_word','choose_word_sentence','word_family_choice','type_word_from_definition','context_sentence_match','word_family_match','precision_choice','precision_match','spelling_choice','spelling_cue_match','spelling_rebuild','spell_in_context','gloss_in_context_type','type_in_passage','word_family_identify','family_multi_form','precision_type_cued','upgrade_passage','spot_the_error')
   and (e.metadata->>'question_type'<>'word_definition_match' or e.score=0 or jsonb_typeof(e.metadata->'match_first_check_correct')='boolean')
    and e.max_score=1 and
    ((e.score=1 and e.metadata->>'outcome'='correct') or (e.score=0 and e.metadata->>'outcome'='try_again'))) valid,
   count(*) filter(where e.score=1 and e.metadata->>'support_level'='none' and (e.metadata->>'question_type'<>'word_definition_match' or e.metadata->'match_first_check_correct'='true'::jsonb)) earned
  from private.homework_target_questions q left join public.activity_events e on e.attempt_id=q.attempt_id and e.user_id=s.student_id
   and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt' and e.occurred_at between s.started_at and s.completed_at
  where s.evidence_kind='targeted' and q.round_id=s.evidence_id
 ) tr on true
)
select * from marks
$$;
revoke all on function private.homework_mark_evidence(uuid) from public,anon,authenticated;

-- Immutable final reporting snapshots: private, never accessible to students or teachers directly.
-- Public assignment editing only permits title/instructions/deadline extensions; original target/unit/pathway are immutable.
create table if not exists private.homework_practice_mark_finals (
 assignment_id uuid not null,
 student_id uuid not null,
 maximum integer not null check(maximum>0 and maximum%10=0),
 earned integer not null check(earned>=0 and earned<=maximum),
 evidence_ids jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(),
 recorded_by uuid not null,
 scoring_version text not null default 'independent-first-response-v1',
 primary key(assignment_id,student_id)
);
alter table private.homework_practice_mark_finals enable row level security;
revoke all on private.homework_practice_mark_finals from public,anon,authenticated;

-- Staff-only reporting. The existing homework_read snapshot is authoritative for completion and recipient eligibility.
create or replace function public.homework_practice_marks(p_assignments uuid[])
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password and p.role in ('teacher','admin')) then
   raise exception 'Homework marks unavailable' using errcode='42501';
 end if;
 if coalesce(cardinality(p_assignments),0) not between 1 and 2 or
 (select count(distinct x) from unnest(p_assignments) x)<>cardinality(p_assignments) or
 (select count(*) from public.homework_assignments a where a.id=any(p_assignments) and a.module='vocabulary' and private.homework_can_manage(a.class_id,a.owner_id))<>cardinality(p_assignments) or
 (select count(distinct class_id) from public.homework_assignments where id=any(p_assignments))<>1 then
   raise exception 'Select one or two permitted vocabulary assignments in the same class' using errcode='42501';
 end if;
 with details as materialized (
  select x.value a from unnest(p_assignments) ids(id) cross join lateral jsonb_array_elements(public.homework_read(ids.id,null,false)) x(value)
 ), marks as materialized (
  select d.a->>'id' assignment_id,e.student_id,count(*) selected_count,count(e.earned) verified_count,coalesce(sum(e.earned),0) earned,
   jsonb_agg(e.evidence_kind||':'||e.evidence_id::text order by e.completed_at,e.evidence_id) evidence_ids
  from details d cross join lateral private.homework_mark_evidence((d.a->>'id')::uuid) e group by 1,2
 ), rows as (
  select d.a, s.value student,coalesce(m.selected_count,0) selected_count,coalesce(m.verified_count,0) verified_count,m.earned,m.evidence_ids
  from details d cross join lateral jsonb_array_elements(coalesce(d.a->'students','[]'::jsonb)) s(value)
  left join marks m on m.assignment_id=d.a->>'id' and m.student_id=(s.value->>'student_id')::uuid
 ), output as (
  select a->>'id' id,jsonb_agg(student||jsonb_build_object(
   'selected_count',selected_count,'verified_count',verified_count,'evidence_ids',coalesce(evidence_ids,'[]'::jsonb),
   'earned',case when selected_count=(student->>'mission_count')::int and selected_count=verified_count and verified_count>0 then earned end,
   'evidence_status',case when selected_count<>(student->>'mission_count')::int or selected_count<>verified_count then 'insufficient'
    when selected_count=0 then 'not_started'
    when selected_count=(a->>'mission_target')::int and student->>'status' in ('completed','completed_late') then 'final'
    else 'provisional' end
  ) order by student->>'display_name',student->>'student_id') students
  from rows group by a->>'id'
 )
 select coalesce(jsonb_agg((d.a-'students')||jsonb_build_object('students',coalesce(o.students,'[]'::jsonb)) order by d.a->>'id'),'[]'::jsonb)
 into result from details d left join output o on o.id=d.a->>'id';
 -- First verified final wins. Additional practice, new assignments or changed evidence cannot silently replace it.
 insert into private.homework_practice_mark_finals(assignment_id,student_id,maximum,earned,evidence_ids,recorded_by)
 select (a->>'id')::uuid,(s->>'student_id')::uuid,(a->>'mission_target')::int*10,(s->>'earned')::int,s->'evidence_ids',auth.uid()
 from jsonb_array_elements(result) a cross join lateral jsonb_array_elements(a->'students') s
 where s->>'evidence_status'='final' and s->>'earned' is not null
 on conflict(assignment_id,student_id) do nothing;
 -- Do not change completion or current eligibility. Return the immutable grade only for a compatible completion snapshot.
 select coalesce(jsonb_agg(a||jsonb_build_object('students',coalesce((
  select jsonb_agg(case when f.assignment_id is null then s
   when f.maximum=(a->>'mission_target')::int*10 and (s->>'mission_count')::int=f.maximum/10
    and s->>'status' in ('completed','completed_late')
   then s||jsonb_build_object('selected_count',f.maximum/10,'verified_count',f.maximum/10,'earned',f.earned,'evidence_ids',f.evidence_ids,'evidence_status','final')
   else s||jsonb_build_object('earned',null,'evidence_status','insufficient') end order by s->>'display_name',s->>'student_id')
  from jsonb_array_elements(a->'students') s left join private.homework_practice_mark_finals f
   on f.assignment_id=(a->>'id')::uuid and f.student_id=(s->>'student_id')::uuid
 ),'[]'::jsonb)) order by a->>'id'),'[]'::jsonb) into result
 from jsonb_array_elements(result) a;
 return result;
end
$$;
revoke all on function public.homework_practice_marks(uuid[]) from public,anon;
grant execute on function public.homework_practice_marks(uuid[]) to authenticated;
