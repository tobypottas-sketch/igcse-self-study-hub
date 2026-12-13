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
