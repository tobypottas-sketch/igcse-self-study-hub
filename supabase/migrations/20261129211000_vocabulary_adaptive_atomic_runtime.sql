-- V3.2b: transactional challenge issuance, authoritative evidence capture and settlement.
-- The only caller allowed to issue or settle is the Edge Function's service role.
-- Public tables remain RLS-protected; pilot remains DISABLED by default.
-- Challenge attempts are committed by an AFTER INSERT trigger inside the SAME
-- transaction as commit_vocabulary_attempt, avoiding two-write race conditions.

-- Record server-issued identifiers in the existing privacy-checked event metadata.
alter table public.activity_events drop constraint if exists activity_events_metadata_privacy_check;
alter table public.activity_events add constraint activity_events_metadata_privacy_check check (
  case when app_key = 'vocabulary_paraphrase' then
    private.vocabulary_activity_metadata_is_safe(
      metadata - 'adaptive_challenge_id' - 'adaptive_question_id'
               - 'adaptive_content_source' - 'adaptive_content_id'
    ) and (
      (not(metadata ? 'adaptive_challenge_id') and not(metadata ? 'adaptive_question_id')
       and not(metadata ? 'adaptive_content_source') and not(metadata ? 'adaptive_content_id'))
      or (
        metadata->>'adaptive_challenge_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and metadata->>'adaptive_question_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and metadata->>'adaptive_content_source' in ('item','context','unit_activity')
        and length(metadata->>'adaptive_content_id') between 1 and 160
      )
    )
  else private.activity_metadata_is_safe(metadata) end
) not valid;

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
      join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id
        and c.student_id=a.student_id and c.unit_number=a.unit_number
        and c.pathway_id=a.pathway_id and c.set_number=a.set_number
      where a.student_id=p_student and a.unit_number=4 and a.pathway_id=p_pathway
        and a.set_number=previous.set_number and a.classification='verified_accelerated'
        and c.status='completed_verified' and cardinality(c.membership_snapshot)=10
        and (select count(*)=10 and count(distinct m.occurrence_id)=10
             from public.vocabulary_set_members m
             where m.unit_number=a.unit_number and m.pathway_id=a.pathway_id
               and m.set_number=a.set_number)
        and array(select m.occurrence_id from public.vocabulary_set_members m
                  where m.unit_number=a.unit_number and m.pathway_id=a.pathway_id
                    and m.set_number=a.set_number order by m.occurrence_id)
          = array(select member from unnest(c.membership_snapshot) member order by member))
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
 return jsonb_build_object('challenge_id',v_challenge.challenge_id,'status','open','stage','recall',
   'route_version',1,'resumed',false);
end $$;
revoke all on function public.issue_vocabulary_adaptive_challenge(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.issue_vocabulary_adaptive_challenge(uuid,text,integer,jsonb) to service_role;

-- This transaction-local trigger sees only successfully committed, server-marked
-- vocabulary activity events. An existing duplicate attempt_id never fires it.
create or replace function private.vocabulary_adaptive_record_committed_attempt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_challenge public.vocabulary_adaptive_challenges;
        v_assignment public.vocabulary_adaptive_assignments;
        v_question uuid; v_challenge_id uuid; v_current_source text; v_current_content text;
begin
 if new.app_key <> 'vocabulary_paraphrase' or new.event_type <> 'question_attempt'
   or not (new.metadata ? 'adaptive_challenge_id') then return null; end if;
 v_question := (new.metadata->>'adaptive_question_id')::uuid;
 v_challenge_id := (new.metadata->>'adaptive_challenge_id')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || new.user_id::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where challenge_id=v_challenge_id for update;
 if not found or v_challenge.student_id <> new.user_id
   or v_challenge.status not in ('open','recall_verified')
   or v_challenge.expires_at <= now() then
   raise exception 'Adaptive challenge unavailable';
 end if;
 if not exists (select 1 from public.vocabulary_adaptive_pilot
    where unit_number=4 and pathway_id=v_challenge.pathway_id
      and route_version=v_challenge.route_version and enabled=true) then
   raise exception 'Adaptive challenge disabled';
 end if;
 select * into v_assignment from public.vocabulary_adaptive_assignments
 where question_id=v_question and challenge_id=v_challenge_id;
 if not found or v_assignment.stage <> v_challenge.stage
  or v_assignment.occurrence_id is distinct from new.metadata->>'occurrence_id'
  or v_assignment.question_family is distinct from new.metadata->>'question_type'
  or v_assignment.content_source is distinct from new.metadata->>'adaptive_content_source'
  or v_assignment.context_id is distinct from
       (case when v_assignment.content_source='context' then new.metadata->>'adaptive_content_id' else null end)
 then raise exception 'Adaptive question not assigned to this stage'; end if;
 if not(new.metadata->>'unit_number' = '4' and new.score between 0 and 1 and new.max_score=1) then
   raise exception 'Invalid adaptive result';
 end if;
 insert into public.vocabulary_adaptive_attempts
   (challenge_id,question_id,attempt_id,student_id,correct,typed,assisted,response_fingerprint)
 values (v_challenge_id,v_question,new.attempt_id,new.user_id,
   new.score=1 and new.metadata->>'outcome'='correct',
   v_assignment.question_family in ('type_word_from_definition','gloss_in_context_type','type_missing_word','type_in_passage'),
   coalesce(new.metadata->>'support_level','none')<>'none'
     or coalesce((new.metadata->>'retry_used')::boolean,false)
     or coalesce((new.metadata->>'attempt_number')::integer,1)<>1,
   md5(new.attempt_id::text || ':' || new.activity_id));
 return null;
end $$;
revoke all on function private.vocabulary_adaptive_record_committed_attempt() from public,anon,authenticated;
drop trigger if exists vocabulary_adaptive_capture_committed_attempt on public.activity_events;
create trigger vocabulary_adaptive_capture_committed_attempt
after insert on public.activity_events for each row
execute function private.vocabulary_adaptive_record_committed_attempt();

-- Prevent legacy clients creating a standard Set while its adaptive challenge
-- remains active. Failed or disabled challenges can then fall back normally.
create or replace function private.vocabulary_adaptive_block_legacy_set()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from public.vocabulary_adaptive_challenges c
   where c.student_id=new.student_id and c.unit_number=new.unit_number
     and c.pathway_id=new.pathway_id and c.set_number=new.set_number
     and c.status in ('open','recall_verified')) then
   raise exception 'Adaptive challenge in progress; settle or resume it first';
 end if;
 return new;
end $$;
revoke all on function private.vocabulary_adaptive_block_legacy_set() from public,anon,authenticated;
drop trigger if exists vocabulary_adaptive_guard_legacy_set on public.vocabulary_pathway_sets;
create trigger vocabulary_adaptive_guard_legacy_set
before insert on public.vocabulary_pathway_sets for each row
execute function private.vocabulary_adaptive_block_legacy_set();

create or replace function public.settle_vocabulary_adaptive_challenge(p_student uuid,p_challenge uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_challenge public.vocabulary_adaptive_challenges;
        v_count integer; v_clean integer; v_distinct integer; v_current_members text[];
        v_next text; v_now timestamptz := now();
begin
 if (select auth.role()) <> 'service_role' then raise exception 'Service role required'; end if;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || p_student::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where challenge_id=p_challenge and student_id=p_student for update;
 if not found then raise exception 'Challenge not found'; end if;
 if v_challenge.status not in ('open','recall_verified') then
   return jsonb_build_object('status',v_challenge.status,'stage',v_challenge.stage,'duplicate',true);
 end if;
 select array_agg(m.occurrence_id order by m.position) into v_current_members
 from public.vocabulary_set_members m where m.unit_number=v_challenge.unit_number
   and m.pathway_id=v_challenge.pathway_id and m.set_number=v_challenge.set_number;
 if v_challenge.expires_at <= v_now
   or v_current_members is distinct from v_challenge.membership_snapshot
   or not exists (select 1 from public.vocabulary_adaptive_pilot p
     where p.unit_number=4 and p.pathway_id=v_challenge.pathway_id
       and p.route_version=v_challenge.route_version and p.enabled=true) then
   v_next := 'expired';
 elsif exists (select 1 from public.vocabulary_pathway_sets s where s.student_id=p_student
     and s.unit_number=4 and s.pathway_id=v_challenge.pathway_id and s.set_number=v_challenge.set_number) then
   v_next := 'supported';
 else
   select count(*),count(distinct a.question_id),
     count(*) filter (where a.correct and a.typed and not a.assisted)
   into v_count,v_distinct,v_clean
   from public.vocabulary_adaptive_attempts a join public.vocabulary_adaptive_assignments q
     on q.challenge_id=a.challenge_id and q.question_id=a.question_id
   where a.challenge_id=p_challenge and q.stage=v_challenge.stage;
   if v_count = 10 and v_distinct = 10 and v_clean = 10 then
     v_next := case when v_challenge.stage='recall' then 'recall_verified' else 'completed_verified' end;
   elsif v_count < 10 and v_count=v_distinct and v_count=v_clean then
     return jsonb_build_object('status',v_challenge.status,'stage',v_challenge.stage,'incomplete',true);
   else v_next := 'supported';
   end if;
 end if;
 if v_next='completed_verified' then
   insert into public.vocabulary_adaptive_completions
    (challenge_id,student_id,unit_number,pathway_id,set_number,route_version,classification)
   values (p_challenge,p_student,4,v_challenge.pathway_id,v_challenge.set_number,v_challenge.route_version,'verified_accelerated')
   on conflict (challenge_id) do nothing;
 end if;
 update public.vocabulary_adaptive_challenges set status=v_next,
   stage=case when v_next='recall_verified' then 'mastery' else stage end,
   settled_at=case when v_next in ('completed_verified','supported','expired','disabled') then v_now else null end,
   updated_at=v_now where challenge_id=p_challenge;
 return jsonb_build_object('status',v_next,'stage',case when v_next='recall_verified' then 'mastery' else v_challenge.stage end,
  'duplicate',false);
end $$;
revoke all on function public.settle_vocabulary_adaptive_challenge(uuid,uuid) from public,anon,authenticated;
grant execute on function public.settle_vocabulary_adaptive_challenge(uuid,uuid) to service_role;
