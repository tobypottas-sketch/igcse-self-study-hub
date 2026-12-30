-- V3.2c: authoritative in-app assistance ledger.
-- Help/reveal/retry is permanently disqualifying for this challenge, including
-- if received AFTER all ten correct answers but before settlement.
alter table public.vocabulary_adaptive_challenges
 add column if not exists assistance_used boolean not null default false;

create or replace function public.record_vocabulary_adaptive_assistance(
 p_student uuid,p_challenge uuid,p_stage text,p_question uuid,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $assist$
declare c public.vocabulary_adaptive_challenges;
begin
 if (select auth.role()) is distinct from 'service_role' then
   raise exception 'Service role required';
 end if;
 if p_stage not in ('recall','mastery')
    or p_reason not in ('hint','reveal','retry','lower_stage_support') then
   raise exception 'Invalid assistance type';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:'||p_student::text,0));
 select * into c from public.vocabulary_adaptive_challenges
 where challenge_id=p_challenge and student_id=p_student for update;
 if not found or c.stage<>p_stage or c.status not in ('open','recall_verified') then
   raise exception 'Assistance challenge unavailable';
 end if;
 if p_question is not null and not exists (
  select 1 from public.vocabulary_adaptive_assignments a
  where a.challenge_id=p_challenge and a.stage=p_stage and a.question_id=p_question
 ) then raise exception 'Assistance question not issued'; end if;
 update public.vocabulary_adaptive_challenges set assistance_used=true,
  updated_at=now() where challenge_id=p_challenge;
 return jsonb_build_object('assistanceUsed',true,'stage',c.stage,'status',c.status);
end $assist$;
revoke all on function public.record_vocabulary_adaptive_assistance(uuid,uuid,text,uuid,text)
 from public,anon,authenticated;
grant execute on function public.record_vocabulary_adaptive_assistance(uuid,uuid,text,uuid,text)
 to service_role;

-- Bind the materialised attempt to challenge-level assistance, not solely
-- browser-declared flags.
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
   v_challenge.assistance_used
     or coalesce(new.metadata->>'support_level','none')<>'none'
    or coalesce((new.metadata->>'retry_used')::boolean,false)
    or coalesce((new.metadata->>'attempt_number')::integer,1)<>1,
   new.metadata->>'adaptive_answer_digest');
 return null;
end $$;

-- Explicitly disallow accelerated mastery after ANY recorded in-app support.
create or replace function public.settle_vocabulary_adaptive_challenge(p_student uuid,p_challenge uuid,p_expected_stage text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_challenge public.vocabulary_adaptive_challenges;
        v_count integer; v_clean integer; v_distinct integer; v_current_members text[];
        v_next text; v_now timestamptz := now();
begin
 if (select auth.role()) <> 'service_role' then raise exception 'Service role required'; end if;
 if p_expected_stage not in ('recall','mastery') or p_expected_stage is null then
   raise exception 'Explicit adaptive settlement stage required';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || p_student::text,0));
 select * into v_challenge from public.vocabulary_adaptive_challenges
 where challenge_id=p_challenge and student_id=p_student for update;
 if not found then raise exception 'Challenge not found'; end if;
 -- A retried Recall settlement must never settle Mastery, even when Mastery
 -- attempts have since arrived. Return the committed Recall outcome instead.
 if p_expected_stage='recall' and v_challenge.stage='mastery'
   and v_challenge.status in ('recall_verified','completed_verified') then
   return jsonb_build_object('status','recall_verified','stage','mastery','duplicate',true);
 end if;
 if v_challenge.stage <> p_expected_stage then
   raise exception 'Adaptive settlement stage mismatch';
 end if;
 if v_challenge.status not in ('open','recall_verified') then
   return jsonb_build_object('status',v_challenge.status,'stage',v_challenge.stage,'duplicate',true);
 end if;
 select array_agg(m.occurrence_id order by m.position) into v_current_members
 from public.vocabulary_set_members m where m.unit_number=v_challenge.unit_number
   and m.pathway_id=v_challenge.pathway_id and m.set_number=v_challenge.set_number;
 if v_challenge.assistance_used then
   v_next := 'supported';
 elsif v_challenge.expires_at <= v_now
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


revoke all on function public.settle_vocabulary_adaptive_challenge(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.settle_vocabulary_adaptive_challenge(uuid,uuid,text) to service_role;
