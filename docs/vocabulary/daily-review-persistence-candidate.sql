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
