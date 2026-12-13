-- Disposable candidate only. Conservative historical eligibility: the legacy
-- attempt metadata alone cannot prove first response / absence of assistance.
-- Require an authoritative, materialised adaptive attempt and non-assisted
-- challenge in addition to the typed-definition task and first response flags.
-- No production privileges or writes are authorised.
alter table private.vocabulary_retention_state add column seed_cutoff timestamptz;
create function private.retention_seed_qualifying(p_student uuid,p_cutoff timestamptz,p_source text,p_after timestamptz)
returns integer language plpgsql security invoker set search_path='' as $$
declare inserted integer; snapshot_time timestamptz;
begin
 if p_source not in ('historical','live') or p_cutoff is null or p_cutoff>clock_timestamp() then raise exception 'INVALID_SEED_CUTOFF'; end if;
 perform 1 from private.vocabulary_retention_pilot where student_id=p_student and enabled for update;
 if not found or not public.retention_pilot_eligible(p_student) then return 0; end if;
 snapshot_time:=clock_timestamp();
 with qualifying as (
  select distinct on(o.vocabulary_id,o.sense_id) o.occurrence_id,o.vocabulary_id,o.sense_id,e.attempt_id,e.occurred_at
  from public.activity_events e
  join public.vocabulary_adaptive_attempts a on a.attempt_id=e.attempt_id and a.student_id=e.user_id
  join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id and c.student_id=a.student_id
  join public.vocabulary_unit_occurrences o on o.occurrence_id=e.metadata->>'occurrence_id'
  and o.vocabulary_id=e.metadata->>'target_id' and o.active and o.status='live'
  join public.vocabulary_items i on i.vocabulary_id=o.vocabulary_id and i.status='live'
  where e.user_id=p_student and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
  and e.occurred_at<=p_cutoff and (p_after is null or e.occurred_at>=p_after) and c.status='completed_verified' and a.correct and a.typed and not a.assisted and not c.assistance_used
  and e.metadata->>'question_type'='type_word_from_definition'
  and e.metadata->>'outcome'='correct' and e.metadata->>'attempt_number'='1'
  and e.metadata->>'support_level'='none' and e.metadata->>'retry_used'='false' and e.metadata->>'recovery'='false'
  order by o.vocabulary_id,o.sense_id,e.occurred_at desc,e.attempt_id
 ), observed as (
  select q.*,greatest(q.occurred_at,coalesce((
    select max(e.occurred_at) from public.activity_events e
    join public.vocabulary_unit_occurrences o on o.occurrence_id=e.metadata->>'occurrence_id'
     and o.vocabulary_id=e.metadata->>'target_id'
    where e.user_id=p_student and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
    and e.attempt_id is not null and e.occurred_at<=snapshot_time
    and o.vocabulary_id=q.vocabulary_id and o.sense_id=q.sense_id
  ),q.occurred_at)) as latest_exposure
  from qualifying q
 )
 insert into private.vocabulary_retention_state(student_id,occurrence_id,policy_version,stage,due_at,last_exposure_at,seed_attempt_id,seed_source,seed_cutoff)
 select p_student,q.occurrence_id,1,0,q.latest_exposure+interval '24 hours',q.latest_exposure,q.attempt_id,p_source,p_cutoff
 from observed q
 where not exists(select 1 from private.vocabulary_retention_state s join public.vocabulary_unit_occurrences o using(occurrence_id)
 where s.student_id=p_student and o.vocabulary_id=q.vocabulary_id and o.sense_id=q.sense_id)
 on conflict(student_id,occurrence_id) do nothing;
 get diagnostics inserted=row_count;
 return inserted;
end $$;
revoke all on function private.retention_seed_qualifying(uuid,timestamptz,text,timestamptz) from public,anon,authenticated,service_role;
create function private.retention_seed_historical(p_student uuid,p_cutoff timestamptz) returns integer
language sql security invoker set search_path='' as $$
 select private.retention_seed_qualifying(p_student,p_cutoff,'historical',null)
$$;
revoke all on function private.retention_seed_historical(uuid,timestamptz) from public,anon,authenticated,service_role;
-- Lazy live seeding only from completed, unassisted adaptive challenges since
-- explicit pilot enrollment. No lock is added to adaptive settlement.
create function public.retention_seed_live(p_student uuid) returns integer
language plpgsql security invoker set search_path='' as $$
declare started timestamptz;
begin
 select enabled_at into started from private.vocabulary_retention_pilot where student_id=p_student and enabled for update;
 if not found then return 0; end if;
 return private.retention_seed_qualifying(p_student,clock_timestamp(),'live',started);
end $$;
revoke all on function public.retention_seed_live(uuid) from public,anon,authenticated,service_role;
