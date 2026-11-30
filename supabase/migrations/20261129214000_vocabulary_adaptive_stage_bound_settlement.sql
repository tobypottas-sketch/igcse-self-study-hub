-- V3.2c: explicit stage-binding for idempotent adaptive settlement.
-- This replaces the old two-argument RPC. Delayed Recall settlement can never
-- settle a later Mastery stage. The pilot remains OFF by default.
drop function if exists public.settle_vocabulary_adaptive_challenge(uuid,uuid);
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

revoke all on function public.settle_vocabulary_adaptive_challenge(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.settle_vocabulary_adaptive_challenge(uuid,uuid,text) to service_role;
