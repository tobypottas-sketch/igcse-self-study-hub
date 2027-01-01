-- PR #991: permit only the independently server-marked boolean on matching events.
-- Existing generic metadata validator, check constraint, privileges and RLS remain unchanged.
CREATE OR REPLACE FUNCTION private.vocabulary_activity_metadata_is_safe(value jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(value) = 'object' then coalesce(
    private.activity_metadata_is_safe(value - array[
      'question_type','unit_number','strand','retry_used','recovery','misconception',
      'skill_family','evidence_strength','support_level','practice_focus','target_id',
      'occurrence_id','pathway_id','pathway_stage','served_pathway_stage',
      'mission_id','mission_size','mission_kind','practice_family','match_first_check_correct'
    ])
    and (not (value ? 'question_type') or
      (jsonb_typeof(value->'question_type') = 'string' and value->>'question_type' in (
'meaning_match','paraphrase_match','context_inference','question_text_bridge','context_gap_fill',
  'replace_phrase','produce_paraphrase','use_target','identify_inaccurate_paraphrase','mini_mixed_check',
  'which_situation_fits','meaning_in_context','correct_usage','collocation_builder','word_family_switch',
  'find_evidence','phrase_match','build_paraphrase','complete_paraphrase','rewrite_phrase','same_idea',
  'spot_meaning_change','build_same_idea','rewrite_idea','improve_vocabulary','explain_another_way',
  'definition_to_word','word_definition_match','drag_word_definition','drag_definition_word',
  'gap_fill_bank','drag_word_sentence','type_missing_word','spell_word','choose_word_sentence','word_family_choice',
  'type_word_from_definition','context_sentence_match','word_family_match','precision_choice','precision_match',
  'spelling_choice','spelling_cue_match','spelling_rebuild','spell_in_context',
  'gloss_in_context_type','type_in_passage','word_family_identify','family_multi_form',
  'precision_type_cued','upgrade_passage','spot_the_error'
      )))
    and (not (value ? 'match_first_check_correct') or
      (jsonb_typeof(value->'match_first_check_correct') = 'boolean'
       and value->>'question_type' = 'word_definition_match'))
    and not exists (
      select 1 from jsonb_each(value) as field(key, val)
      where case key
        when 'unit_number' then not (jsonb_typeof(val) = 'number' and val::text ~ '^([1-9]|1[0-9]|20)$')
        when 'strand' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('meaning','recognition','context','paraphrasing','production'))
        when 'retry_used' then jsonb_typeof(val) <> 'boolean'
        when 'recovery' then jsonb_typeof(val) <> 'boolean'
        when 'misconception' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('related_but_inaccurate','wrong_form','meaning_confusion','retrieval_failure','context_mismatch','quantity_change','degree_change','time_change','cause_effect_change','contrast_change','added_information','omitted_information','unnatural_collocation','too_vague','register_mismatch'))
        when 'skill_family' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('meaning','context','question_text','phrase_paraphrasing','idea_paraphrasing','writing_vocabulary','communication_repair'))
        when 'evidence_strength' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('light','medium','strong','very_strong'))
        when 'support_level' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('none','light','major'))
        when 'practice_focus' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('learn','context','question_text','phrase_paraphrase','idea_paraphrase','writing','adaptive'))
        when 'target_id' then not (jsonb_typeof(val) = 'string' and val #>> '{}' ~ '^vocab_[a-z0-9_]{1,120}$')
        when 'occurrence_id' then not (jsonb_typeof(val) = 'string' and val #>> '{}' ~ '^u[0-9]{1,2}_[a-z0-9_]{1,120}$')
        when 'pathway_id' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall'))
        when 'pathway_stage' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('recognise','match','apply','recall','mastery'))
        when 'served_pathway_stage' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('recognise','match','apply','recall','mastery'))
        when 'mission_id' then not (jsonb_typeof(val) = 'string' and val #>> '{}' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
        when 'mission_size' then not (jsonb_typeof(val) = 'number' and val::text = '10')
        when 'mission_kind' then not (jsonb_typeof(val) = 'string' and val #>> '{}' in ('pathway','mixed'))
        when 'practice_family' then not (jsonb_typeof(val) = 'string' and val #>> '{}' ~ '^[a-z0-9_:]{1,40}$')
        else false
      end
    ), false) else false end;
$function$;

DO $test$
DECLARE c record; accepted boolean; constraint_sql text;
BEGIN
 SELECT pg_get_constraintdef(oid) INTO STRICT constraint_sql FROM pg_constraint WHERE conrelid='public.activity_events'::regclass AND conname='activity_events_metadata_privacy_check';
 CREATE TEMP TABLE homework_match_privacy_probe (app_key text NOT NULL, metadata jsonb NOT NULL) ON COMMIT DROP;
 EXECUTE 'ALTER TABLE pg_temp.homework_match_privacy_probe ADD CONSTRAINT probe_privacy ' || constraint_sql;
 FOR c IN SELECT * FROM (VALUES
 ('legacy_match', '{"question_type":"word_definition_match"}'::jsonb, true),
 ('true', '{"question_type":"word_definition_match","match_first_check_correct":true}'::jsonb, true),
 ('false', '{"question_type":"word_definition_match","match_first_check_correct":false}'::jsonb, true),
 ('string', '{"question_type":"word_definition_match","match_first_check_correct":"true"}'::jsonb, false),
 ('number', '{"question_type":"word_definition_match","match_first_check_correct":1}'::jsonb, false),
 ('null', '{"question_type":"word_definition_match","match_first_check_correct":null}'::jsonb, false),
 ('object', '{"question_type":"word_definition_match","match_first_check_correct":{"answer":"secret"}}'::jsonb, false),
 ('array', '{"question_type":"word_definition_match","match_first_check_correct":[true]}'::jsonb, false),
 ('wrong_type', '{"question_type":"meaning_match","match_first_check_correct":true}'::jsonb, false),
 ('missing_type', '{"match_first_check_correct":true}'::jsonb, false),
 ('raw_answer', '{"question_type":"word_definition_match","match_first_check_correct":true,"raw_answer":"synthetic text"}'::jsonb, false),
 ('invalid_unit', '{"question_type":"word_definition_match","match_first_check_correct":true,"unit_number":21}'::jsonb, false),
 ('legacy_other', '{"question_type":"meaning_match","unit_number":1}'::jsonb, true),
 ('raw_first_check', '{"question_type":"word_definition_match","match_first_check_correct":true,"match_first_check_raw_answer":"synthetic text"}'::jsonb, false)
 ) AS v(label, metadata, expected) LOOP
   accepted := true;
   BEGIN
     INSERT INTO pg_temp.homework_match_privacy_probe VALUES ('vocabulary_paraphrase', c.metadata);
   EXCEPTION WHEN check_violation THEN accepted := false;
   END;
   IF accepted IS DISTINCT FROM c.expected THEN RAISE EXCEPTION 'Privacy case %: expected %, got %', c.label, c.expected, accepted; END IF;
 END LOOP;
END $test$;
