-- V3.2c: transaction-local authoritative adaptive attempt capture and
-- collision-safe idempotent retries. No production apply without approval.
-- Adaptive retry identities must denote the same committed question/outcome.
-- Standard legacy duplicates preserve their existing behaviour.
create or replace function private.vocabulary_adaptive_assert_retry(p_attempt uuid,p_payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.activity_events; m jsonb := coalesce(p_payload->'metadata','{}'::jsonb);
begin
 select * into r from public.activity_events where attempt_id=p_attempt;
 if not found then raise exception 'Duplicate adaptive attempt missing'; end if;
 if (r.metadata ? 'adaptive_challenge_id') or (m ? 'adaptive_challenge_id') then
   if r.user_id is distinct from (p_payload->>'student_id')::uuid
      or r.activity_id is distinct from p_payload->>'activity_id'
      or r.score is distinct from (p_payload->>'score')::integer
      or r.max_score is distinct from (p_payload->>'max_score')::integer
      or r.metadata->>'adaptive_challenge_id' is distinct from m->>'adaptive_challenge_id'
      or r.metadata->>'adaptive_answer_digest' is distinct from m->>'adaptive_answer_digest'
      or r.metadata->>'adaptive_question_id' is distinct from m->>'adaptive_question_id'
      or r.metadata->>'adaptive_content_source' is distinct from m->>'adaptive_content_source'
      or r.metadata->>'adaptive_content_id' is distinct from m->>'adaptive_content_id'
      or r.metadata->>'outcome' is distinct from m->>'outcome'
      or r.metadata->>'support_level' is distinct from m->>'support_level'
      or r.metadata->>'retry_used' is distinct from m->>'retry_used'
      or r.metadata->>'attempt_number' is distinct from m->>'attempt_number'
   then raise exception 'Adaptive attempt identity reused with different content';
   end if;
 end if;
end $$;
revoke all on function private.vocabulary_adaptive_assert_retry(uuid,jsonb) from public,anon,authenticated;

create or replace function public.commit_vocabulary_attempt(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student_id uuid;
  v_attempt_id uuid;
  v_update_mastery boolean;
  v_event_id uuid;
  v_existing_event_id uuid;
  v_seen_at timestamptz;
  v_commit_at timestamptz;
  v_global_status text;
  v_unit_status text;
  v_vocabulary_id text;
  v_occurrence_id text;
  v_expected_global_exists boolean;
  v_expected_unit_exists boolean;
  v_expected_global_updated_at timestamptz;
  v_expected_unit_updated_at timestamptz;
  v_actual_global_exists boolean := false;
  v_actual_unit_exists boolean := false;
  v_actual_global_updated_at timestamptz;
  v_actual_unit_updated_at timestamptz;
begin
  v_student_id := (p_payload->>'student_id')::uuid;
  v_attempt_id := (p_payload->>'attempt_id')::uuid;
  v_update_mastery := coalesce((p_payload->>'update_mastery')::boolean, false);
  v_seen_at := coalesce((p_payload->>'seen_at')::timestamptz, now());

  if v_student_id is null or v_attempt_id is null then
    raise exception 'Vocabulary attempt identity is required';
  end if;

  select ae.id
    into v_existing_event_id
  from public.activity_events ae
  where ae.attempt_id = v_attempt_id;

  if v_existing_event_id is not null then
    perform private.vocabulary_adaptive_assert_retry(v_attempt_id,p_payload);
    return jsonb_build_object('committed', false, 'duplicate', true, 'conflict', false);
  end if;

  if v_update_mastery then
    v_vocabulary_id := p_payload->>'vocabulary_id';
    v_occurrence_id := p_payload->>'occurrence_id';
    v_global_status := p_payload->>'global_status';
    v_unit_status := p_payload->>'unit_status';
    v_expected_global_exists := coalesce((p_payload->>'expected_global_exists')::boolean, false);
    v_expected_unit_exists := coalesce((p_payload->>'expected_unit_exists')::boolean, false);
    v_expected_global_updated_at := nullif(p_payload->>'expected_global_updated_at','')::timestamptz;
    v_expected_unit_updated_at := nullif(p_payload->>'expected_unit_updated_at','')::timestamptz;

    if v_global_status not in ('new','building','secure','mastered')
       or v_unit_status not in ('new','building','secure','mastered') then
      raise exception 'Invalid vocabulary mastery status';
    end if;

    if v_vocabulary_id is null or v_occurrence_id is null then
      raise exception 'Vocabulary mastery target is required';
    end if;

    -- Serialize the full compare-and-commit phase for this student + vocabulary target.
    perform pg_advisory_xact_lock(hashtextextended(v_student_id::text || ':' || v_vocabulary_id, 0));

    select true, gm.updated_at
      into v_actual_global_exists, v_actual_global_updated_at
    from public.vocabulary_global_mastery gm
    where gm.student_id = v_student_id
      and gm.vocabulary_id = v_vocabulary_id
    for update;
    if not found then
      v_actual_global_exists := false;
      v_actual_global_updated_at := null;
    end if;

    select true, um.updated_at
      into v_actual_unit_exists, v_actual_unit_updated_at
    from public.vocabulary_unit_mastery um
    where um.student_id = v_student_id
      and um.occurrence_id = v_occurrence_id
    for update;
    if not found then
      v_actual_unit_exists := false;
      v_actual_unit_updated_at := null;
    end if;

    if v_expected_global_exists is distinct from v_actual_global_exists
       or v_expected_unit_exists is distinct from v_actual_unit_exists
       or (v_expected_global_exists and v_expected_global_updated_at is distinct from v_actual_global_updated_at)
       or (v_expected_unit_exists and v_expected_unit_updated_at is distinct from v_actual_unit_updated_at) then
      return jsonb_build_object(
        'committed', false,
        'duplicate', false,
        'conflict', true,
        'reason', 'mastery_conflict'
      );
    end if;
  end if;

  -- Only an invocation of this authoritative commit function may create
  -- adaptive qualification evidence via the activity-event trigger.
  if coalesce(p_payload->'metadata','{}'::jsonb) ? 'adaptive_challenge_id' then
    perform set_config('app.vocabulary_authoritative_commit','adaptive',true);
  end if;
  insert into public.activity_events (
    attempt_id,
    user_id,
    app_key,
    event_type,
    activity_id,
    skill,
    set_id,
    mode,
    strong,
    score,
    max_score,
    metadata,
    occurred_at
  ) values (
    v_attempt_id,
    v_student_id,
    p_payload->>'app_key',
    p_payload->>'event_type',
    p_payload->>'activity_id',
    p_payload->>'skill',
    p_payload->>'set_id',
    p_payload->>'mode',
    coalesce((p_payload->>'strong')::boolean, false),
    (p_payload->>'score')::integer,
    (p_payload->>'max_score')::integer,
    coalesce(p_payload->'metadata', '{}'::jsonb),
    v_seen_at
  )
  on conflict (attempt_id) where attempt_id is not null do nothing
  returning id into v_event_id;

  -- Do not leak the RPC's transaction-local marker to unrelated statements
  -- sharing a transaction (notably disposable SQL regression sessions).
  perform set_config('app.vocabulary_authoritative_commit','',true);

  if v_event_id is null then
    perform private.vocabulary_adaptive_assert_retry(v_attempt_id,p_payload);
    return jsonb_build_object('committed', false, 'duplicate', true, 'conflict', false);
  end if;

  if v_update_mastery then
    v_commit_at := clock_timestamp();

    insert into public.vocabulary_global_mastery (
      student_id,
      vocabulary_id,
      status,
      strand_evidence,
      successful_productions,
      production_context_ids,
      production_activity_types,
      unscaffolded_productions,
      review_stage,
      review_due_at,
      review_failure_count,
      recent_error_pattern,
      last_seen_at,
      updated_at
    ) values (
      v_student_id,
      v_vocabulary_id,
      v_global_status,
      coalesce(p_payload->'global_strand_evidence', '{}'::jsonb),
      greatest(coalesce((p_payload->>'successful_productions')::integer, 0), 0),
      coalesce(p_payload->'production_context_ids', '[]'::jsonb),
      coalesce(p_payload->'production_activity_types', '[]'::jsonb),
      greatest(coalesce((p_payload->>'unscaffolded_productions')::integer, 0), 0),
      greatest(coalesce((p_payload->>'review_stage')::integer, 0), 0),
      (p_payload->>'review_due_at')::timestamptz,
      greatest(coalesce((p_payload->>'review_failure_count')::integer, 0), 0),
      nullif(p_payload->>'global_error_pattern',''),
      v_seen_at,
      v_commit_at
    )
    on conflict (student_id, vocabulary_id) do update set
      status = excluded.status,
      strand_evidence = excluded.strand_evidence,
      successful_productions = excluded.successful_productions,
      production_context_ids = excluded.production_context_ids,
      production_activity_types = excluded.production_activity_types,
      unscaffolded_productions = excluded.unscaffolded_productions,
      review_stage = excluded.review_stage,
      review_due_at = excluded.review_due_at,
      review_failure_count = excluded.review_failure_count,
      recent_error_pattern = excluded.recent_error_pattern,
      last_seen_at = excluded.last_seen_at,
      updated_at = excluded.updated_at;

    insert into public.vocabulary_unit_mastery (
      student_id,
      occurrence_id,
      status,
      contextual_evidence,
      recent_error_pattern,
      last_seen_at,
      updated_at
    ) values (
      v_student_id,
      v_occurrence_id,
      v_unit_status,
      coalesce(p_payload->'unit_contextual_evidence', '{}'::jsonb),
      nullif(p_payload->>'unit_error_pattern',''),
      v_seen_at,
      v_commit_at
    )
    on conflict (student_id, occurrence_id) do update set
      status = excluded.status,
      contextual_evidence = excluded.contextual_evidence,
      recent_error_pattern = excluded.recent_error_pattern,
      last_seen_at = excluded.last_seen_at,
      updated_at = excluded.updated_at;
  end if;

  return jsonb_build_object('committed', true, 'duplicate', false, 'conflict', false, 'event_id', v_event_id);
end;
$$;

revoke all on function public.commit_vocabulary_attempt(jsonb) from public, anon, authenticated;
grant execute on function public.commit_vocabulary_attempt(jsonb) to service_role;

-- Verify assigned Recall/Mastery material after BOTH assignment sets exist.
-- This avoids dependence on the order in which the issuer inserted stages.
create or replace function private.vocabulary_adaptive_assert_distinct_assignments(p_challenge uuid)
returns void language plpgsql security definer set search_path = '' as $distinct$
begin
 if exists (
   select 1 from public.vocabulary_adaptive_assignments r
   join public.vocabulary_adaptive_assignments m
     on m.challenge_id=r.challenge_id and m.occurrence_id=r.occurrence_id
     and m.stage='mastery'
   where r.challenge_id=p_challenge and r.stage='recall'
     and (
       r.prompt_fingerprint=m.prompt_fingerprint
       or (r.content_source='context' and m.content_source='context'
           and r.context_id=m.context_id)
     )
 ) then
   raise exception 'Recall/Mastery assignment collision';
 end if;
end $distinct$;
revoke all on function private.vocabulary_adaptive_assert_distinct_assignments(uuid) from public,anon,authenticated;
create or replace function private.vocabulary_adaptive_record_committed_attempt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_challenge public.vocabulary_adaptive_challenges;
        v_assignment public.vocabulary_adaptive_assignments;
        v_question uuid; v_challenge_id uuid;
begin
 if new.app_key <> 'vocabulary_paraphrase' or new.event_type <> 'question_attempt'
   or not (new.metadata ? 'adaptive_challenge_id') then return null; end if;
 if current_setting('app.vocabulary_authoritative_commit',true) is distinct from 'adaptive' then
   raise exception 'Adaptive evidence requires authoritative commit RPC';
 end if;
 if coalesce(new.metadata->>'adaptive_answer_digest','') !~ '^[0-9a-f]{64}$' then
   raise exception 'Adaptive response digest required';
 end if;
 v_question := (new.metadata->>'adaptive_question_id')::uuid;
 v_challenge_id := (new.metadata->>'adaptive_challenge_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || new.user_id::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where challenge_id=v_challenge_id for update;
 if not found or v_challenge.student_id <> new.user_id then
   raise exception 'Adaptive challenge was not issued to student';
 end if;
 if v_challenge.status='disabled' or not exists (
   select 1 from public.vocabulary_adaptive_pilot p
   where p.unit_number=v_challenge.unit_number and p.pathway_id=v_challenge.pathway_id
    and p.route_version=v_challenge.route_version and p.enabled=true
 ) then return null; end if;
 if v_challenge.status not in ('open','recall_verified')
   or v_challenge.expires_at<=now() then
   raise exception 'Adaptive challenge unavailable';
 end if;
 if v_challenge.status <> (case when v_challenge.stage='recall' then 'open' else 'recall_verified' end) then
   raise exception 'Adaptive challenge state mismatch';
 end if;
 select * into v_assignment from public.vocabulary_adaptive_assignments
 where question_id=v_question and challenge_id=v_challenge_id;
 if not found or v_assignment.stage<>v_challenge.stage
    or v_assignment.occurrence_id is distinct from new.metadata->>'occurrence_id'
    or v_assignment.question_family is distinct from new.metadata->>'question_type'
    or v_assignment.content_source is distinct from new.metadata->>'adaptive_content_source'
    or (case when v_assignment.content_source='context' then v_assignment.context_id
           when v_assignment.content_source='unit_activity' then v_assignment.activity_content_id
           else 'item:' || (select o.vocabulary_id || ':' || o.sense_id
                              from public.vocabulary_unit_occurrences o
                              where o.occurrence_id=v_assignment.occurrence_id) end)
      is distinct from new.metadata->>'adaptive_content_id'
 then raise exception 'Adaptive question or content not assigned to stage'; end if;
 if not(new.metadata->>'unit_number'='4' and new.score between 0 and 1 and new.max_score=1)
   then raise exception 'Invalid adaptive result'; end if;
 insert into public.vocabulary_adaptive_attempts
 (challenge_id,question_id,attempt_id,student_id,correct,typed,assisted,response_fingerprint)
 values(v_challenge_id,v_question,new.attempt_id,new.user_id,
   new.score=1 and new.metadata->>'outcome'='correct',
   true,
   coalesce(new.metadata->>'support_level','none')<>'none'
    or coalesce((new.metadata->>'retry_used')::boolean,false)
    or coalesce((new.metadata->>'attempt_number')::integer,1)<>1,
   new.metadata->>'adaptive_answer_digest');
 return null;
end $$;

-- Reinstall the issuer with a post-assignment, order-independent material check.
create or replace function public.issue_vocabulary_adaptive_challenge(
 p_student uuid, p_pathway text, p_set_number integer, p_questions jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_challenge public.vocabulary_adaptive_challenges;
 v_members text[];
 v_new uuid;
 v_item jsonb;
 v_stage text;
 v_family text;
 v_source text;
 v_content text;
 v_occ text;
 v_prompt text;
 v_position integer;
 v_context text;
 v_activity text;
begin
 if (select auth.role()) is distinct from 'service_role' then raise exception 'Service role required'; end if;
 if p_student is null or p_pathway not in ('meaning','context') or p_set_number not between 1 and 12 then
   raise exception 'Invalid adaptive pilot coordinates';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || p_student::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where student_id = p_student and unit_number = 4 and pathway_id = p_pathway and set_number = p_set_number
 for update;
 if found then
   -- NEVER mint another challenge for a previously attempted set, even if abandoned.
   return jsonb_build_object('challenge_id',v_challenge.challenge_id,'status',v_challenge.status,
    'stage',v_challenge.stage,'resumed',true,'route_version',v_challenge.route_version);
 end if;
 if not exists (select 1 from public.profiles where id=p_student and active=true) then
   raise exception 'Active student profile required';
 end if;
 if not exists (select 1 from public.vocabulary_adaptive_pilot
   where unit_number=4 and pathway_id=p_pathway and route_version=1 and enabled=true) then
   raise exception 'Adaptive pilot is disabled';
 end if;
 -- Existing/active/completed Sets never become retrospectively accelerated.
 if exists (select 1 from public.vocabulary_pathway_sets
   where student_id=p_student and unit_number=4 and pathway_id=p_pathway
     and set_number=p_set_number) then
   raise exception 'Only unopened sets are eligible';
 end if;
 -- A later Set must follow completion of every preceding Set. Prior standard
 -- Maintain does not prove verified mastery, but it does prove progression.
 if exists (
   select 1 from generate_series(1,p_set_number-1) previous(set_number)
   where not exists (select 1 from public.vocabulary_pathway_sets s
      where s.student_id=p_student and s.unit_number=4 and s.pathway_id=p_pathway
        and s.set_number=previous.set_number and s.status='maintain')
     and not exists (select 1 from public.vocabulary_adaptive_completions a
      where a.student_id=p_student and a.unit_number=4 and a.pathway_id=p_pathway
        and a.set_number=previous.set_number)
 ) then raise exception 'Previous Set has not been completed'; end if;
 if exists (select 1 from public.vocabulary_mission_starts
   where student_id=p_student and unit_number=4 and pathway_id=p_pathway
     and set_number=p_set_number) then
   raise exception 'Standard mission already started';
 end if;
 select array_agg(m.occurrence_id order by m.position) into v_members
 from public.vocabulary_set_members m
 where m.unit_number=4 and m.pathway_id=p_pathway and m.set_number=p_set_number;
 if cardinality(v_members) is distinct from 10 then raise exception 'Expected ten members'; end if;
 if jsonb_typeof(p_questions) is distinct from 'array' or jsonb_array_length(p_questions) <> 20 then
   raise exception 'Expected 20 pre-vetted question assignments';
 end if;
 insert into public.vocabulary_adaptive_challenges(student_id,unit_number,pathway_id,set_number,route_version,membership_snapshot)
 values(p_student,4,p_pathway,p_set_number,1,v_members)
 returning * into v_challenge;
 for v_item in select value from jsonb_array_elements(p_questions)
 loop
   v_stage := v_item->>'stage'; v_occ := v_item->>'occurrence_id';
   v_family := v_item->>'question_family'; v_source := v_item->>'content_source';
   v_context := nullif(v_item->>'context_id','');
   v_activity := nullif(v_item->>'activity_content_id','');
   v_prompt := v_item->>'prompt_fingerprint';
   v_position := (v_item->>'position')::integer;
   if v_stage not in ('recall','mastery') or v_occ <> all(v_members) then
     raise exception 'Invalid stage or target';
   end if;
   if v_family is distinct from (case
       when p_pathway='meaning' and v_stage='recall' then 'type_word_from_definition'
       when p_pathway='meaning' and v_stage='mastery' then 'gloss_in_context_type'
       when p_pathway='context' and v_stage='recall' then 'type_missing_word'
       else 'type_in_passage' end) then raise exception 'Unexpected question family'; end if;
   if (p_pathway='meaning' and v_stage='recall' and (v_source <> 'item' or v_context is not null))
       or (v_stage='mastery' and (v_source <> 'context' or v_context is null))
       or (p_pathway='context' and v_stage='recall' and (v_source <> 'context' or v_context is null))
       then raise exception 'Unsupported assignment source'; end if;
   if not exists (select 1 from public.vocabulary_unit_occurrences o
     where o.occurrence_id=v_occ and o.unit_number=4 and o.active=true and o.status='live') then
     raise exception 'Assignment target not live';
   end if;
   if v_source='context' and not exists (select 1 from public.vocabulary_contexts c
     where c.context_id=v_context and c.occurrence_id=v_occ and c.status='live'
       and ((v_family='type_in_passage' and c.context_type='gap_fill')
         or (v_family='type_missing_word' and c.context_type in ('gap_fill','production_context','paraphrase_context'))
         or (v_family='gloss_in_context_type' and c.context_type in ('meaning_context','paraphrase_context')))) then
       raise exception 'Assignment context not eligible';
   end if;
   if v_stage='mastery' and exists (select 1 from public.vocabulary_adaptive_assignments a
     where a.challenge_id=v_challenge.challenge_id and a.stage='recall'
       and a.occurrence_id=v_occ and a.context_id is not distinct from v_context) then
      raise exception 'Recall and Mastery must use different prompts';
   end if;
   insert into public.vocabulary_adaptive_assignments
      (challenge_id,stage,position,occurrence_id,question_family,content_source,context_id,activity_content_id,prompt_fingerprint)
   values(v_challenge.challenge_id,v_stage,v_position,v_occ,v_family,v_source,v_context,v_activity,v_prompt);
 end loop;
 if (select count(*) from public.vocabulary_adaptive_assignments a where a.challenge_id=v_challenge.challenge_id) <> 20
   or (select count(distinct a.occurrence_id) from public.vocabulary_adaptive_assignments a
       where a.challenge_id=v_challenge.challenge_id and a.stage='recall') <> 10
   or (select count(distinct a.occurrence_id) from public.vocabulary_adaptive_assignments a
       where a.challenge_id=v_challenge.challenge_id and a.stage='mastery') <> 10 then
   raise exception 'Incomplete challenge assignment';
 end if;
 perform private.vocabulary_adaptive_assert_distinct_assignments(v_challenge.challenge_id);
 return jsonb_build_object('challenge_id',v_challenge.challenge_id,'status','open','stage','recall',
   'route_version',1,'resumed',false);
end $$;
 then
   raise exception 'Adaptive response digest required';
 end if;
 v_question := (new.metadata->>'adaptive_question_id')::uuid;
 v_challenge_id := (new.metadata->>'adaptive_challenge_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || new.user_id::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where challenge_id=v_challenge_id for update;
 if not found or v_challenge.student_id <> new.user_id then
   raise exception 'Adaptive challenge was not issued to student';
 end if;
 if v_challenge.status='disabled' or not exists (
   select 1 from public.vocabulary_adaptive_pilot p
   where p.unit_number=v_challenge.unit_number and p.pathway_id=v_challenge.pathway_id
    and p.route_version=v_challenge.route_version and p.enabled=true
 ) then return null; end if;
 if v_challenge.status not in ('open','recall_verified')
   or v_challenge.expires_at<=now() then
   raise exception 'Adaptive challenge unavailable';
 end if;
 if v_challenge.status <> (case when v_challenge.stage='recall' then 'open' else 'recall_verified' end) then
   raise exception 'Adaptive challenge state mismatch';
 end if;
 select * into v_assignment from public.vocabulary_adaptive_assignments
 where question_id=v_question and challenge_id=v_challenge_id;
 if not found or v_assignment.stage<>v_challenge.stage
    or v_assignment.occurrence_id is distinct from new.metadata->>'occurrence_id'
    or v_assignment.question_family is distinct from new.metadata->>'question_type'
    or v_assignment.content_source is distinct from new.metadata->>'adaptive_content_source'
    or (case when v_assignment.content_source='context' then v_assignment.context_id
           when v_assignment.content_source='unit_activity' then v_assignment.activity_content_id
           else 'item:' || (select o.vocabulary_id || ':' || o.sense_id
                              from public.vocabulary_unit_occurrences o
                              where o.occurrence_id=v_assignment.occurrence_id) end)
      is distinct from new.metadata->>'adaptive_content_id'
 then raise exception 'Adaptive question or content not assigned to stage'; end if;
 if not(new.metadata->>'unit_number'='4' and new.score between 0 and 1 and new.max_score=1)
   then raise exception 'Invalid adaptive result'; end if;
 insert into public.vocabulary_adaptive_attempts
 (challenge_id,question_id,attempt_id,student_id,correct,typed,assisted,response_fingerprint)
 values(v_challenge_id,v_question,new.attempt_id,new.user_id,
   new.score=1 and new.metadata->>'outcome'='correct',
   true,
   coalesce(new.metadata->>'support_level','none')<>'none'
    or coalesce((new.metadata->>'retry_used')::boolean,false)
    or coalesce((new.metadata->>'attempt_number')::integer,1)<>1,
   md5(new.attempt_id::text || ':' || new.activity_id));
 return null;
end $$;



-- Reinstall the issuer with a post-assignment, order-independent material check.
create or replace function public.issue_vocabulary_adaptive_challenge(
 p_student uuid, p_pathway text, p_set_number integer, p_questions jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_challenge public.vocabulary_adaptive_challenges;
 v_members text[];
 v_new uuid;
 v_item jsonb;
 v_stage text;
 v_family text;
 v_source text;
 v_content text;
 v_occ text;
 v_prompt text;
 v_position integer;
 v_context text;
 v_activity text;
begin
 if (select auth.role()) is distinct from 'service_role' then raise exception 'Service role required'; end if;
 if p_student is null or p_pathway not in ('meaning','context') or p_set_number not between 1 and 12 then
   raise exception 'Invalid adaptive pilot coordinates';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || p_student::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where student_id = p_student and unit_number = 4 and pathway_id = p_pathway and set_number = p_set_number
 for update;
 if found then
   -- NEVER mint another challenge for a previously attempted set, even if abandoned.
   return jsonb_build_object('challenge_id',v_challenge.challenge_id,'status',v_challenge.status,
    'stage',v_challenge.stage,'resumed',true,'route_version',v_challenge.route_version);
 end if;
 if not exists (select 1 from public.profiles where id=p_student and active=true) then
   raise exception 'Active student profile required';
 end if;
 if not exists (select 1 from public.vocabulary_adaptive_pilot
   where unit_number=4 and pathway_id=p_pathway and route_version=1 and enabled=true) then
   raise exception 'Adaptive pilot is disabled';
 end if;
 -- Existing/active/completed Sets never become retrospectively accelerated.
 if exists (select 1 from public.vocabulary_pathway_sets
   where student_id=p_student and unit_number=4 and pathway_id=p_pathway
     and set_number=p_set_number) then
   raise exception 'Only unopened sets are eligible';
 end if;
 -- A later Set must follow completion of every preceding Set. Prior standard
 -- Maintain does not prove verified mastery, but it does prove progression.
 if exists (
   select 1 from generate_series(1,p_set_number-1) previous(set_number)
   where not exists (select 1 from public.vocabulary_pathway_sets s
      where s.student_id=p_student and s.unit_number=4 and s.pathway_id=p_pathway
        and s.set_number=previous.set_number and s.status='maintain')
     and not exists (select 1 from public.vocabulary_adaptive_completions a
      where a.student_id=p_student and a.unit_number=4 and a.pathway_id=p_pathway
        and a.set_number=previous.set_number)
 ) then raise exception 'Previous Set has not been completed'; end if;
 if exists (select 1 from public.vocabulary_mission_starts
   where student_id=p_student and unit_number=4 and pathway_id=p_pathway
     and set_number=p_set_number) then
   raise exception 'Standard mission already started';
 end if;
 select array_agg(m.occurrence_id order by m.position) into v_members
 from public.vocabulary_set_members m
 where m.unit_number=4 and m.pathway_id=p_pathway and m.set_number=p_set_number;
 if cardinality(v_members) is distinct from 10 then raise exception 'Expected ten members'; end if;
 if jsonb_typeof(p_questions) is distinct from 'array' or jsonb_array_length(p_questions) <> 20 then
   raise exception 'Expected 20 pre-vetted question assignments';
 end if;
 insert into public.vocabulary_adaptive_challenges(student_id,unit_number,pathway_id,set_number,route_version,membership_snapshot)
 values(p_student,4,p_pathway,p_set_number,1,v_members)
 returning * into v_challenge;
 for v_item in select value from jsonb_array_elements(p_questions)
 loop
   v_stage := v_item->>'stage'; v_occ := v_item->>'occurrence_id';
   v_family := v_item->>'question_family'; v_source := v_item->>'content_source';
   v_context := nullif(v_item->>'context_id','');
   v_activity := nullif(v_item->>'activity_content_id','');
   v_prompt := v_item->>'prompt_fingerprint';
   v_position := (v_item->>'position')::integer;
   if v_stage not in ('recall','mastery') or v_occ <> all(v_members) then
     raise exception 'Invalid stage or target';
   end if;
   if v_family is distinct from (case
       when p_pathway='meaning' and v_stage='recall' then 'type_word_from_definition'
       when p_pathway='meaning' and v_stage='mastery' then 'gloss_in_context_type'
       when p_pathway='context' and v_stage='recall' then 'type_missing_word'
       else 'type_in_passage' end) then raise exception 'Unexpected question family'; end if;
   if (p_pathway='meaning' and v_stage='recall' and (v_source <> 'item' or v_context is not null))
       or (v_stage='mastery' and (v_source <> 'context' or v_context is null))
       or (p_pathway='context' and v_stage='recall' and (v_source <> 'context' or v_context is null))
       then raise exception 'Unsupported assignment source'; end if;
   if not exists (select 1 from public.vocabulary_unit_occurrences o
     where o.occurrence_id=v_occ and o.unit_number=4 and o.active=true and o.status='live') then
     raise exception 'Assignment target not live';
   end if;
   if v_source='context' and not exists (select 1 from public.vocabulary_contexts c
     where c.context_id=v_context and c.occurrence_id=v_occ and c.status='live'
       and ((v_family='type_in_passage' and c.context_type='gap_fill')
         or (v_family='type_missing_word' and c.context_type in ('gap_fill','production_context','paraphrase_context'))
         or (v_family='gloss_in_context_type' and c.context_type in ('meaning_context','paraphrase_context')))) then
       raise exception 'Assignment context not eligible';
   end if;
   if v_stage='mastery' and exists (select 1 from public.vocabulary_adaptive_assignments a
     where a.challenge_id=v_challenge.challenge_id and a.stage='recall'
       and a.occurrence_id=v_occ and a.context_id is not distinct from v_context) then
      raise exception 'Recall and Mastery must use different prompts';
   end if;
   insert into public.vocabulary_adaptive_assignments
      (challenge_id,stage,position,occurrence_id,question_family,content_source,context_id,activity_content_id,prompt_fingerprint)
   values(v_challenge.challenge_id,v_stage,v_position,v_occ,v_family,v_source,v_context,v_activity,v_prompt);
 end loop;
 if (select count(*) from public.vocabulary_adaptive_assignments a where a.challenge_id=v_challenge.challenge_id) <> 20
   or (select count(distinct a.occurrence_id) from public.vocabulary_adaptive_assignments a
       where a.challenge_id=v_challenge.challenge_id and a.stage='recall') <> 10
   or (select count(distinct a.occurrence_id) from public.vocabulary_adaptive_assignments a
       where a.challenge_id=v_challenge.challenge_id and a.stage='mastery') <> 10 then
   raise exception 'Incomplete challenge assignment';
 end if;
 perform private.vocabulary_adaptive_assert_distinct_assignments(v_challenge.challenge_id);
 return jsonb_build_object('challenge_id',v_challenge.challenge_id,'status','open','stage','recall',
   'route_version',1,'resumed',false);
end $$;

-- Privacy contract: no unlabelled response digests and no plaintext answers.
alter table public.activity_events drop constraint if exists activity_events_metadata_privacy_check;
alter table public.activity_events add constraint activity_events_metadata_privacy_check check (
  case when app_key = 'vocabulary_paraphrase' then
    private.vocabulary_activity_metadata_is_safe(
      metadata - 'adaptive_challenge_id' - 'adaptive_question_id'
               - 'adaptive_content_source' - 'adaptive_content_id' - 'adaptive_answer_digest'
    ) and (
      (not(metadata ? 'adaptive_challenge_id') and not(metadata ? 'adaptive_question_id')
       and not(metadata ? 'adaptive_content_source') and not(metadata ? 'adaptive_content_id')
       and not(metadata ? 'adaptive_answer_digest'))
      or (
        metadata->>'adaptive_challenge_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and metadata->>'adaptive_question_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and metadata->>'adaptive_content_source' in ('item','context','unit_activity')
        and length(metadata->>'adaptive_content_id') between 1 and 160
        and metadata->>'adaptive_answer_digest' ~ '^[0-9a-f]{64}
      )
    )
  else private.activity_metadata_is_safe(metadata) end
) not valid;


      )
    )
  else private.activity_metadata_is_safe(metadata) end
) not valid;

