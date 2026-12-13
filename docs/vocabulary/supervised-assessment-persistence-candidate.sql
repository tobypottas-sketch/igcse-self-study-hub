-- Candidate only: deliberately outside automatic migrations.
-- Synthetic sandbox only until identity/class authorization is integrated.
begin;
create schema if not exists assessment_candidate;
revoke all on schema assessment_candidate from public, anon, authenticated;
create table assessment_candidate.sessions (
 id uuid primary key default gen_random_uuid(),
 class_key text not null,
 teacher_id uuid not null,
 title text not null check (length(title) between 1 and 200),
 state text not null default 'draft' check (state in ('draft','ready','live','closed','released')),
 duration_seconds integer not null check (duration_seconds between 60 and 3600),
 opened_at timestamptz,
 deadline_at timestamptz,
 closed_at timestamptz,
 released_at timestamptz,
 check ((opened_at is null and deadline_at is null) or
 (opened_at is not null and deadline_at is not null and deadline_at > opened_at))
);
create table assessment_candidate.items (
 session_id uuid not null references assessment_candidate.sessions(id),
 item_id uuid not null default gen_random_uuid(),
 ordinal integer not null check (ordinal between 1 and 100),
 family text not null check (family in ('spelling','meaning','context')),
 public_prompt text not null,
 accepted_answers jsonb not null check (jsonb_typeof(accepted_answers)='array' and jsonb_array_length(accepted_answers)>0),
 catalogue_version text not null,
 occurrence_key text not null,
 primary key(session_id,item_id),
 unique(session_id,ordinal)
);
create table assessment_candidate.eligibility (
 session_id uuid not null references assessment_candidate.sessions(id),
 student_id uuid not null,
 started_at timestamptz,
 primary key(session_id,student_id)
);
create table assessment_candidate.submissions (
 session_id uuid not null,
 student_id uuid not null,
 request_id uuid not null,
 submitted_at timestamptz not null default clock_timestamp(),
 score integer not null check(score>=0),
 total integer not null check(total between 1 and 100 and score<=total),
 item_results jsonb not null check(jsonb_typeof(item_results)='array'),
 primary key(session_id,student_id),
 foreign key(session_id,student_id) references assessment_candidate.eligibility(session_id,student_id)
);
alter table assessment_candidate.sessions enable row level security;
alter table assessment_candidate.items enable row level security;
alter table assessment_candidate.eligibility enable row level security;
alter table assessment_candidate.submissions enable row level security;
revoke all on all tables in schema assessment_candidate from public, anon, authenticated;
-- No client policies or grants. A future trusted RPC must lock the session,
-- verify staff/student membership, mark immutable items and settle atomically.
-- Do not expose answer material through a public schema or client bundle.
commit;
