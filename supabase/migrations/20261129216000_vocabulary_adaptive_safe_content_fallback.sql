-- V3.2c: safe recovery when immutable material is no longer serviceable.
-- Only authenticated server-side action code may close an existing challenge.
-- Previously committed attempts are retained; no standard stages are invented.
create or replace function public.abandon_vocabulary_adaptive_challenge(
 p_student uuid,p_challenge uuid,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $abandon$
declare c public.vocabulary_adaptive_challenges;
begin
 if (select auth.role()) is distinct from 'service_role' then
   raise exception 'Service role required';
 end if;
 if p_student is null or p_challenge is null
    or p_reason not in ('curated_content_changed','invalid_material',
       'incomplete_membership','unavailable_targets','manual_standard_fallback') then
   raise exception 'Invalid adaptive fallback request';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:'||p_student::text,0));
 select * into c from public.vocabulary_adaptive_challenges
 where challenge_id=p_challenge and student_id=p_student for update;
 if not found then raise exception 'Challenge not found'; end if;
 if c.status in ('open','recall_verified') then
   update public.vocabulary_adaptive_challenges set
     status='supported',updated_at=now(),settled_at=now()
   where challenge_id=p_challenge;
   return jsonb_build_object('status','supported','reason',p_reason,'duplicate',false);
 end if;
 return jsonb_build_object('status',c.status,'reason',p_reason,'duplicate',true);
end $abandon$;
revoke all on function public.abandon_vocabulary_adaptive_challenge(uuid,uuid,text)
 from public,anon,authenticated;
grant execute on function public.abandon_vocabulary_adaptive_challenge(uuid,uuid,text)
 to service_role;
