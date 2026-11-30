-- V3.2b disablement is a one-way safe exit to supported learning.
-- Turning off the pilot never deletes evidence, awards, existing progress or history.
create or replace function private.vocabulary_adaptive_disable_active()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if old.enabled=true and new.enabled=false then
   update public.vocabulary_adaptive_challenges c
   set status='disabled', settled_at=now(), updated_at=now()
   where c.unit_number=new.unit_number and c.pathway_id=new.pathway_id
     and c.route_version=new.route_version
     and c.status in ('open','recall_verified');
 end if;
 return null;
end $$;
revoke all on function private.vocabulary_adaptive_disable_active() from public,anon,authenticated;
drop trigger if exists vocabulary_adaptive_pilot_disable on public.vocabulary_adaptive_pilot;
create trigger vocabulary_adaptive_pilot_disable
after update of enabled on public.vocabulary_adaptive_pilot
for each row execute function private.vocabulary_adaptive_disable_active();

-- When a pilot is disabled concurrently with an in-flight marked answer,
-- do not roll back the student's ordinary granular evidence. The disabled
-- challenge must not receive any new adaptive qualification evidence.
create or replace function private.vocabulary_adaptive_record_committed_attempt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_challenge public.vocabulary_adaptive_challenges;
        v_assignment public.vocabulary_adaptive_assignments;
        v_question uuid; v_challenge_id uuid;
begin
 if new.app_key <> 'vocabulary_paraphrase' or new.event_type <> 'question_attempt'
   or not (new.metadata ? 'adaptive_challenge_id') then return null; end if;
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

-- Old clients attempting a normal mission after an accelerated completion
-- do not revoke the verified evidence; integration with cross-Set reporting
-- remains a separately gated follow-up.
