-- Daily Review foundation. Empty pilot allowlist; no seed, no student activation.
-- Edge runtime separately requires VOCABULARY_RETENTION_PILOT_ENABLED=true.
-- DRAFT candidate, not a deployable migration. Run only in isolated test DB.
-- No grants to browser roles; service integration and lifecycle review pending.
create table private.vocabulary_retention_state (
 student_id uuid not null references public.profiles(id) on delete cascade,
 occurrence_id text not null references public.vocabulary_unit_occurrences(occurrence_id),
 policy_version integer not null default 1 check(policy_version=1),
 stage integer not null default 0 check(stage between 0 and 5),
 due_at timestamptz not null,
 last_exposure_at timestamptz not null,
 last_review_at timestamptz,
 seed_attempt_id uuid not null,
 seed_source text not null check(seed_source in ('live','historical')),
 primary key(student_id,occurrence_id)
);
create index vocabulary_retention_due_idx on private.vocabulary_retention_state(student_id,due_at,occurrence_id);
create table private.vocabulary_retention_assignments (
 review_id uuid primary key default gen_random_uuid(),
 student_id uuid not null,
 occurrence_id text not null,
 scheduled_at timestamptz not null,
 issued_at timestamptz not null default clock_timestamp(),
 content_id text not null check(length(content_id)>0),
 content_version integer not null check(content_version>0),
 prompt_snapshot text not null check(length(prompt_snapshot)>0),
 answer_snapshot text not null check(length(answer_snapshot)>0),
 policy_version integer not null check(policy_version=1),
 foreign key(student_id,occurrence_id) references private.vocabulary_retention_state(student_id,occurrence_id) on delete cascade,
 unique(student_id,occurrence_id,scheduled_at),
 check(issued_at>=scheduled_at)
);
create table private.vocabulary_retention_evidence (
 review_id uuid primary key references private.vocabulary_retention_assignments(review_id) on delete cascade,
 attempt_id uuid not null unique,
 response_fingerprint text not null check(length(response_fingerprint)>0),
 reviewed_at timestamptz not null,
 prior_exposure_at timestamptz not null,
 correct boolean not null,
 independent boolean not null,
 productive boolean not null,
 outcome text not null check(outcome in ('independent_success','reinforcement','review_failure')),
 next_stage integer not null check(next_stage between 0 and 5),
 next_due_at timestamptz not null,
 check(reviewed_at>=prior_exposure_at),
 check(next_due_at>reviewed_at),
 check((outcome='independent_success')=(correct and independent and productive)),
 check((outcome='review_failure')=(not correct))
);
alter table private.vocabulary_retention_state enable row level security;
alter table private.vocabulary_retention_assignments enable row level security;
alter table private.vocabulary_retention_evidence enable row level security;
revoke all on private.vocabulary_retention_state,private.vocabulary_retention_assignments,private.vocabulary_retention_evidence from public,anon,authenticated;
-- Server-only candidate. Inputs must be reconstructed by trusted marking code.
-- Serializes all settlement on the schedule row; unique constraints protect replay.
create function private.settle_vocabulary_retention(
 p_student uuid,p_review uuid,p_attempt uuid,p_fingerprint text,
 p_content_id text,p_content_version integer,p_correct boolean,
 p_independent boolean,p_productive boolean
) returns private.vocabulary_retention_evidence
language plpgsql security invoker set search_path='' as $$
declare
 a private.vocabulary_retention_assignments%rowtype;
 s private.vocabulary_retention_state%rowtype;
 r private.vocabulary_retention_evidence%rowtype;
 at_time timestamptz;
 new_stage integer;
 days integer;
 result_kind text;
begin
 if p_student is null or p_attempt is null or p_fingerprint is null or length(p_fingerprint)=0
 or p_correct is null or p_independent is null or p_productive is null then
 raise exception 'REVIEW_INVALID'; end if;
 select * into a from private.vocabulary_retention_assignments where review_id=p_review and student_id=p_student;
 if not found or a.content_id is distinct from p_content_id or a.content_version is distinct from p_content_version then
 raise exception 'REVIEW_BINDING_INVALID'; end if;
 if not exists(select 1 from public.profiles p where p.id=p_student and p.active and not p.must_change_password and p.role::text='student')
 or not exists(select 1 from public.student_class_memberships m join public.classes c on c.id=m.class_id where m.student_id=p_student and m.ended_at is null and c.active)
 then
 raise exception 'REVIEW_INELIGIBLE'; end if;
 select * into s from private.vocabulary_retention_state where student_id=p_student and occurrence_id=a.occurrence_id for update;
 if not found then raise exception 'REVIEW_STALE'; end if;
 select * into r from private.vocabulary_retention_evidence where review_id=p_review;
 if found then
 if r.attempt_id=p_attempt and r.response_fingerprint=p_fingerprint then return r; end if;
 raise exception 'REVIEW_ALREADY_SETTLED';
 end if;
 if not exists(select 1 from public.vocabulary_unit_occurrences o where o.occurrence_id=a.occurrence_id and o.active and o.status='live') then raise exception 'REVIEW_INELIGIBLE'; end if;
 at_time:=clock_timestamp();
 if s.due_at<>a.scheduled_at or s.policy_version<>a.policy_version or at_time<s.due_at or at_time<a.issued_at or at_time<s.last_exposure_at then raise exception 'REVIEW_STALE'; end if;
 if p_correct and p_independent and p_productive then
 new_stage:=least(s.stage+1,5); days:=(array[1,2,4,7,14,28])[new_stage+1]; result_kind:='independent_success';
 elsif p_correct then new_stage:=s.stage; days:=1; result_kind:='reinforcement';
 else new_stage:=0; days:=1; result_kind:='review_failure'; end if;
 insert into private.vocabulary_retention_evidence values(p_review,p_attempt,p_fingerprint,at_time,s.last_exposure_at,p_correct,p_independent,p_productive,result_kind,new_stage,at_time+days*interval '24 hours') returning * into r;
 update private.vocabulary_retention_state set stage=new_stage,due_at=r.next_due_at,last_exposure_at=at_time,last_review_at=at_time where student_id=p_student and occurrence_id=a.occurrence_id;
 return r;
end;
$$;
revoke all on function private.settle_vocabulary_retention(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean) from public,anon,authenticated;
-- Intentionally no service_role grant until marking, pilot gate, content verification,
-- exposure ingestion, assignment issue, erasure, and local security tests are complete.
-- Draft companion to daily-review-persistence-candidate.sql. Isolated DB only.
-- No service_role grants in this candidate. Validate the full release contract first.
create table private.vocabulary_retention_pilot (
 student_id uuid primary key references public.profiles(id) on delete cascade,
 enabled boolean not null default false,
 enabled_at timestamptz not null default clock_timestamp()
);
alter table private.vocabulary_retention_pilot enable row level security;
revoke all on private.vocabulary_retention_pilot from public,anon,authenticated;

create function public.retention_pilot_eligible(p_student uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from private.vocabulary_retention_pilot t
 join public.profiles p on p.id=t.student_id
 where t.student_id=p_student and t.enabled and p.active and not p.must_change_password and p.role::text='student'
 and exists(select 1 from public.student_class_memberships m join public.classes c on c.id=m.class_id
 where m.student_id=p.id and m.ended_at is null and c.active))
$$;
-- Daily allocation includes resumed assignments; China school calendar.
create table private.vocabulary_retention_daily_slots (
 student_id uuid not null references public.profiles(id) on delete cascade,
 school_day date not null,
 review_id uuid not null references private.vocabulary_retention_assignments(review_id) on delete cascade,
 primary key(student_id,school_day,review_id)
);
alter table private.vocabulary_retention_daily_slots enable row level security;
revoke all on private.vocabulary_retention_daily_slots from public,anon,authenticated;
create function public.retention_due_candidates(p_student uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(q) order by q.due_at,q.occurrence_id),'[]'::jsonb)
 from (select s.occurrence_id,s.policy_version,s.due_at,o.active
 from private.vocabulary_retention_state s join public.vocabulary_unit_occurrences o using(occurrence_id)
 where s.student_id=p_student and public.retention_pilot_eligible(p_student)
 and o.active and o.status='live' and s.due_at<=statement_timestamp()
 and (exists(select 1 from private.vocabulary_retention_daily_slots sl
 join private.vocabulary_retention_assignments a on a.review_id=sl.review_id
 where sl.student_id=p_student and sl.school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date
 and a.occurrence_id=s.occurrence_id and a.scheduled_at=s.due_at)
 or (select count(*) from private.vocabulary_retention_daily_slots sl where sl.student_id=p_student
 and sl.school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date)<10)
 order by exists(select 1 from private.vocabulary_retention_daily_slots sl
 join private.vocabulary_retention_assignments a using(review_id)
 where sl.student_id=p_student and sl.school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date
 and a.occurrence_id=s.occurrence_id and a.scheduled_at=s.due_at) desc,
 s.due_at,s.occurrence_id limit 10) q
$$;
create function public.retention_catalogue(p_student uuid,p_occurrence text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('occurrence',jsonb_build_object('occurrence_id',o.occurrence_id,
 'vocabulary_id',o.vocabulary_id,'sense_id',o.sense_id,'active',o.active,'status',o.status),
 'item',jsonb_build_object('vocabulary_id',i.vocabulary_id,'term',i.term,'senses',i.senses))
 from private.vocabulary_retention_state s join public.vocabulary_unit_occurrences o using(occurrence_id)
 join public.vocabulary_items i on i.vocabulary_id=o.vocabulary_id
 where s.student_id=p_student and s.occurrence_id=p_occurrence and public.retention_pilot_eligible(p_student)
 and o.active and o.status='live' and i.status='live'
$$;
create function public.retention_issue(p_student uuid,p_occurrence text,p_due timestamptz,p_content_id text,p_content_version integer,p_prompt text,p_answer text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s private.vocabulary_retention_state%rowtype; a private.vocabulary_retention_assignments%rowtype; day_key date; prompt_text text; answer_text text;
begin
 if not public.retention_pilot_eligible(p_student) then return null; end if;
 -- Serialize allocation across all occurrences for this student.
 perform 1 from private.vocabulary_retention_pilot where student_id=p_student and enabled for update;
 if not found then return null; end if;
 day_key:=(clock_timestamp() at time zone 'Asia/Shanghai')::date;
 if p_content_version is distinct from 1 or p_content_id is null or p_content_id !~ '^[0-9a-f]{64}$' then return null; end if;
 select * into s from private.vocabulary_retention_state where student_id=p_student and occurrence_id=p_occurrence for update;
 if not found or s.due_at is distinct from p_due or s.due_at>clock_timestamp()
 or public.retention_catalogue(p_student,p_occurrence) is null then return null; end if;
 if (select count(*) from private.vocabulary_retention_daily_slots where student_id=p_student and school_day=day_key)>=10
 and not exists(select 1 from private.vocabulary_retention_daily_slots sl join private.vocabulary_retention_assignments old on old.review_id=sl.review_id
 where sl.student_id=p_student and sl.school_day=day_key and old.occurrence_id=p_occurrence and old.scheduled_at=p_due) then return null; end if;
 -- Bind the issued material to an immutable server-side snapshot.
 select trim(sense->>'meaning'),trim(i.term) into prompt_text,answer_text
 from public.vocabulary_unit_occurrences o join public.vocabulary_items i using(vocabulary_id)
 cross join lateral jsonb_array_elements(i.senses) sense
 where o.occurrence_id=p_occurrence and o.active and o.status='live' and i.status='live'
 and sense->>'senseId'=o.sense_id;
 if not found or coalesce(prompt_text,'')='' or coalesce(answer_text,'')='' or prompt_text is distinct from p_prompt or answer_text is distinct from p_answer then return null; end if;
 insert into private.vocabulary_retention_assignments(student_id,occurrence_id,scheduled_at,content_id,content_version,policy_version,prompt_snapshot,answer_snapshot)
 values(p_student,p_occurrence,s.due_at,p_content_id,p_content_version,s.policy_version,prompt_text,answer_text)
 on conflict(student_id,occurrence_id,scheduled_at) do nothing;
 select * into a from private.vocabulary_retention_assignments where student_id=p_student
 and occurrence_id=p_occurrence and scheduled_at=s.due_at;
 if a.content_id is distinct from p_content_id or a.content_version is distinct from p_content_version then return null; end if;
 insert into private.vocabulary_retention_daily_slots values(p_student,day_key,a.review_id) on conflict do nothing;
 return to_jsonb(a);
end $$;
create function public.retention_assignment(p_student uuid,p_review uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select to_jsonb(a) from private.vocabulary_retention_assignments a where a.student_id=p_student
 and a.review_id=p_review and public.retention_pilot_eligible(p_student)
$$;
create function public.retention_settle(p_student uuid,p_review uuid,p_attempt uuid,p_fingerprint text,
 p_content_id text,p_content_version integer,p_correct boolean,p_independent boolean,p_productive boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r private.vocabulary_retention_evidence%rowtype;
begin
 if not public.retention_pilot_eligible(p_student) then raise exception 'REVIEW_INELIGIBLE'; end if;
 perform 1 from private.vocabulary_retention_pilot where student_id=p_student and enabled for update;
 if not found then raise exception 'REVIEW_INELIGIBLE'; end if;
 if not exists(select 1 from private.vocabulary_retention_evidence e join private.vocabulary_retention_assignments a using(review_id)
 where e.review_id=p_review and a.student_id=p_student)
 and not exists(select 1 from private.vocabulary_retention_daily_slots where student_id=p_student and review_id=p_review
 and school_day=(clock_timestamp() at time zone 'Asia/Shanghai')::date) then raise exception 'REVIEW_DAILY_SLOT_REQUIRED'; end if;
 if p_independent is distinct from true or p_productive is distinct from true then raise exception 'REVIEW_FIRST_RESPONSE_REQUIRED'; end if;
 r:=private.settle_vocabulary_retention(p_student,p_review,p_attempt,p_fingerprint,p_content_id,p_content_version,p_correct,p_independent,p_productive);
 return jsonb_build_object('correct',r.correct,'outcome',r.outcome);
end $$;
revoke all on function public.retention_pilot_eligible(uuid),public.retention_due_candidates(uuid),
 public.retention_catalogue(uuid,text),public.retention_issue(uuid,text,timestamptz,text,integer,text,text),
 public.retention_assignment(uuid,uuid),public.retention_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean)
 from public,anon,authenticated,service_role;
-- Release blockers: coordinate content changes and pilot revocation with settlement;
-- verify the JS content hash against locked catalogue rows, verify daily budget concurrency,
-- ingest all tracked intervening exposures atomically, test grants/roles and concurrent replays.
-- No production grant, migration, seed or activation.

-- Candidate: observed TARGET exposure from committed vocabulary question attempts.
-- This does not cover distractors, displayed but unanswered questions, battles,
-- writing, or encounters outside the Hub. Never label these as exposure-free.
-- The existing activity_events RLS prohibits browser vocabulary question inserts.
-- Keep the pilot row -> retention state lock order shared with issue/settle.
create function private.retention_observe_committed_attempt() returns trigger
language plpgsql security invoker set search_path='' as $$
declare target record; observed_at timestamptz;
begin
 if new.app_key is distinct from 'vocabulary_paraphrase'
 or new.event_type is distinct from 'question_attempt'
 or new.attempt_id is null then return new; end if;
 perform 1 from private.vocabulary_retention_pilot where student_id=new.user_id and enabled for update;
 if not found then return new; end if;
 if not public.retention_pilot_eligible(new.user_id) then return new; end if;
 select vocabulary_id,sense_id into target from public.vocabulary_unit_occurrences
 where occurrence_id=new.metadata->>'occurrence_id' and vocabulary_id=new.metadata->>'target_id'
 and active and status='live';
 if not found then return new; end if;
 -- Use the event timestamp, not a new timestamp generated on a duplicate replay.
 -- Cap future timestamps defensively; out-of-order observations cannot move backwards.
 observed_at:=least(new.occurred_at,clock_timestamp());
 update private.vocabulary_retention_state s set last_exposure_at=greatest(s.last_exposure_at,observed_at)
 from public.vocabulary_unit_occurrences o
 where s.student_id=new.user_id and s.occurrence_id=o.occurrence_id
 and o.vocabulary_id=target.vocabulary_id and o.sense_id=target.sense_id;
 return new;
end $$;
revoke all on function private.retention_observe_committed_attempt() from public,anon,authenticated,service_role;
create trigger zz_retention_observe_committed_attempt after insert on public.activity_events
for each row execute function private.retention_observe_committed_attempt();

-- Durable per-student rate window. One row per student, no request log.
create table private.vocabulary_retention_rate (
 student_id uuid primary key references public.profiles(id) on delete cascade,
 minute_key timestamptz not null,
 requests integer not null check(requests between 1 and 60)
);
alter table private.vocabulary_retention_rate enable row level security;
revoke all on private.vocabulary_retention_rate from public,anon,authenticated;
create function public.retention_rate_allow(p_student uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare minute_now timestamptz:=date_trunc('minute',statement_timestamp()); n integer;
begin
 if not public.retention_pilot_eligible(p_student) then return false; end if;
 insert into private.vocabulary_retention_rate(student_id,minute_key,requests) values(p_student,minute_now,1)
 on conflict(student_id) do update set minute_key=greatest(private.vocabulary_retention_rate.minute_key,excluded.minute_key),
 requests=case when private.vocabulary_retention_rate.minute_key<excluded.minute_key then 1 else private.vocabulary_retention_rate.requests+1 end
 where private.vocabulary_retention_rate.minute_key<excluded.minute_key or private.vocabulary_retention_rate.requests<60
 returning requests into n;
 return n is not null;
end $$;
revoke all on function public.retention_rate_allow(uuid) from public,anon,authenticated,service_role;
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
-- Grant only trusted service-role access to the exposed RPC contract. Browser
-- roles remain explicitly revoked. Historical seed remains DBA-only.
grant usage on schema private to service_role;
grant select on public.profiles,public.classes,public.student_class_memberships,public.vocabulary_items,public.vocabulary_unit_occurrences to service_role;
grant select,update(enabled) on private.vocabulary_retention_pilot to service_role;
grant select,update on private.vocabulary_retention_state to service_role;
grant select,insert on private.vocabulary_retention_assignments,private.vocabulary_retention_evidence,private.vocabulary_retention_daily_slots to service_role;
grant select,insert,update on private.vocabulary_retention_rate to service_role;
grant execute on function public.retention_pilot_eligible(uuid),public.retention_rate_allow(uuid),public.retention_due_candidates(uuid),public.retention_catalogue(uuid,text),public.retention_issue(uuid,text,timestamptz,text,integer,text,text),public.retention_assignment(uuid,uuid),public.retention_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean),private.settle_vocabulary_retention(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean) to service_role;
grant select on public.activity_events,public.vocabulary_adaptive_attempts,public.vocabulary_adaptive_challenges to service_role;
grant insert on private.vocabulary_retention_state to service_role;
grant execute on function public.retention_seed_live(uuid),private.retention_seed_qualifying(uuid,timestamptz,text,timestamptz) to service_role;
