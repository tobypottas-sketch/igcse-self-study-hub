-- Aggregate-only read-only queries; no function or table installation.
with weekend as (select a.*,c.class_name from public.homework_assignments a join public.classes c on c.id=a.class_id where a.module='vocabulary' and a.due_at='2027-01-03 20:00:00+08'), evidence as (select hw.id, e.* from weekend hw cross join lateral (with a as materialized (
 select h.*, exists(select 1 from public.learning_interventions i where i.homework_assignment_id=h.id and i.context->>'targetScope'='exact-targets') targeted
 from public.homework_assignments h where h.id=hw.id and h.module='vocabulary'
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
 when s.revision_assignment is not null then s.revision_assignment=hw.id
 else not exists (
  select 1 from public.homework_recipients rr join public.homework_assignments other on other.id=rr.assignment_id
  left join public.student_class_memberships mm on mm.id=rr.membership_id
  where rr.student_id=s.student_id and other.id<>hw.id and other.module='vocabulary'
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
 when s.evidence_kind='mission' and (s.set_number is not null or s.revision_assignment=hw.id) and s.mission_size=10 and ev.n=10 and ev.distinct_targets=10 and ev.valid=10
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
select * from marks) e), marks as(select id,student_id,count(*) selected,count(earned) verified,sum(earned) total from evidence group by id,student_id), recipients as (select hw.id,hw.class_name,hw.unit_number,hw.pathway_id,hw.mission_target,r.student_id,m.selected,m.verified,m.total,p.mission_count,p.completed_at from weekend hw join public.homework_recipients r on r.assignment_id=hw.id left join public.student_class_memberships sm on sm.id=r.membership_id left join marks m on m.id=hw.id and m.student_id=r.student_id cross join lateral private.homework_vocabulary_progress(hw.id,r.student_id,hw.unit_number,hw.pathway_id,hw.mission_target,hw.assigned_at,least(statement_timestamp(),hw.cancelled_at,hw.archived_at,case when sm.id is null then hw.assigned_at-interval '1 microsecond' else sm.ended_at-interval '1 microsecond' end)) p) select class_name,unit_number,pathway_id,mission_target,count(*) recipients,sum(mission_count) qualifying_missions,sum(coalesce(verified,0)) verified_missions,count(*) filter(where completed_at is not null and selected=mission_count and verified=mission_count) final_marks,count(*) filter(where mission_count>0 and completed_at is null and selected=mission_count and verified=mission_count) provisional,count(*) filter(where mission_count>0 and (selected is distinct from mission_count or verified is distinct from mission_count)) insufficient from recipients group by 1,2,3,4 order by 1,2;

with weekend as (select a.*,c.class_name from public.homework_assignments a join public.classes c on c.id=a.class_id where a.module='vocabulary' and a.due_at='2027-01-03 20:00:00+08'), evidence as (select hw.id, e.* from weekend hw cross join lateral (with a as materialized (
 select h.*, exists(select 1 from public.learning_interventions i where i.homework_assignment_id=h.id and i.context->>'targetScope'='exact-targets') targeted
 from public.homework_assignments h where h.id=hw.id and h.module='vocabulary'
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
 when s.revision_assignment is not null then s.revision_assignment=hw.id
 else not exists (
  select 1 from public.homework_recipients rr join public.homework_assignments other on other.id=rr.assignment_id
  left join public.student_class_memberships mm on mm.id=rr.membership_id
  where rr.student_id=s.student_id and other.id<>hw.id and other.module='vocabulary'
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
 when s.evidence_kind='mission' and (s.set_number is not null or s.revision_assignment=hw.id) and s.mission_size=10 and ev.n=10 and ev.distinct_targets=10 and ev.valid=10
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
select * from marks) e), marks as(select id,student_id,count(*) selected,count(earned) verified,sum(earned) total from evidence group by id,student_id), recipients as (select hw.id,hw.class_name,hw.unit_number,hw.pathway_id,hw.mission_target,r.student_id,m.selected,m.verified,m.total,p.mission_count,p.completed_at from weekend hw join public.homework_recipients r on r.assignment_id=hw.id left join public.student_class_memberships sm on sm.id=r.membership_id left join marks m on m.id=hw.id and m.student_id=r.student_id cross join lateral private.homework_vocabulary_progress(hw.id,r.student_id,hw.unit_number,hw.pathway_id,hw.mission_target,hw.assigned_at,least(statement_timestamp(),hw.cancelled_at,hw.archived_at,case when sm.id is null then hw.assigned_at-interval '1 microsecond' else sm.ended_at-interval '1 microsecond' end)) p) , learner as (select class_name,student_id,count(*) assignments,count(*) filter(where completed_at is not null) completed,count(*) filter(where completed_at is not null and selected=mission_count and verified=mission_count) finals,count(*) filter(where mission_count>0 and (selected is distinct from mission_count or verified is distinct from mission_count)) insufficient from recipients group by 1,2), overlap as (select hw.class_name,e.student_id from weekend hw join evidence e on e.id=hw.id group by hw.class_name,e.student_id,e.evidence_kind,e.evidence_id having count(*)>1) select l.class_name,count(*) learners,count(*) filter(where assignments=2 and completed=2) both_complete,count(*) filter(where finals>0) learners_with_at_least_one_final,sum(finals) verified_individual_assignment_marks,count(*) filter(where finals=2 and not exists(select 1 from overlap o where o.class_name=l.class_name and o.student_id=l.student_id)) verified_combined,count(*) filter(where insufficient>0) insufficient_learners from learner l group by 1 order by 1;
