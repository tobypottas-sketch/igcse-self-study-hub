-- V3.2b guarded adaptive challenge persistence. No production changes until approved.
-- Deliberately disabled by default. Do not grant student writes to any adaptive table.
create table if not exists public.vocabulary_adaptive_pilot (
  unit_number integer not null,
  pathway_id text not null,
  route_version integer not null check (route_version > 0),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (unit_number, pathway_id),
  check (unit_number = 4 and pathway_id in ('meaning','context'))
);
insert into public.vocabulary_adaptive_pilot (unit_number,pathway_id,route_version,enabled)
values (4,'meaning',1,false),(4,'context',1,false)
on conflict (unit_number,pathway_id) do nothing;
alter table public.vocabulary_adaptive_pilot enable row level security;
revoke all on public.vocabulary_adaptive_pilot from public, anon, authenticated;
grant select on public.vocabulary_adaptive_pilot to authenticated;
create policy vocabulary_adaptive_pilot_read on public.vocabulary_adaptive_pilot
for select to authenticated using (true);

create table if not exists public.vocabulary_adaptive_challenges (
  challenge_id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  unit_number integer not null check (unit_number = 4),
  pathway_id text not null check (pathway_id in ('meaning','context')),
  set_number integer not null check (set_number between 1 and 12),
  route_version integer not null check (route_version = 1),
  stage text not null default 'recall' check (stage in ('recall','mastery')),
  status text not null default 'open'
    check (status in ('open','recall_verified','completed_verified','supported','expired','disabled')),
  membership_snapshot text[] not null check (array_length(membership_snapshot,1) = 10),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 hours'),
  settled_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (student_id,unit_number,pathway_id,set_number),
  check (expires_at > issued_at),
  check ((status in ('open','recall_verified') and settled_at is null)
       or (status in ('completed_verified','supported','expired','disabled') and settled_at is not null))
);
create index if not exists vocabulary_adaptive_student_idx
 on public.vocabulary_adaptive_challenges(student_id,status);
alter table public.vocabulary_adaptive_challenges enable row level security;
revoke all on public.vocabulary_adaptive_challenges from public,anon,authenticated;
grant select on public.vocabulary_adaptive_challenges to authenticated;
create policy vocabulary_adaptive_challenge_owner_read on public.vocabulary_adaptive_challenges
for select to authenticated using (student_id = (select auth.uid())
 or (select private.current_role()) = 'admin'::public.user_role
 or ((select private.current_role()) = 'teacher'::public.user_role
     and (select private.teacher_can_access_student(student_id))));

create table if not exists public.vocabulary_adaptive_assignments (
  challenge_id uuid not null references public.vocabulary_adaptive_challenges(challenge_id) on delete cascade,
  stage text not null check (stage in ('recall','mastery')),
  position integer not null check (position between 1 and 10),
  question_id uuid not null default gen_random_uuid(),
  occurrence_id text not null,
  question_family text not null,
  content_source text not null check (content_source in ('item','context','unit_activity')),
  context_id text,
  activity_content_id text,
  prompt_fingerprint text not null check (length(prompt_fingerprint) >= 16),
  primary key (challenge_id,stage,position),
  unique (question_id),
  unique (challenge_id,stage,occurrence_id),
  unique (challenge_id,stage,prompt_fingerprint),
  check ((content_source = 'context' and context_id is not null and activity_content_id is null)
      or (content_source = 'item' and context_id is null and activity_content_id is null)
      or (content_source = 'unit_activity' and activity_content_id is not null))
);
create index if not exists vocabulary_adaptive_assignment_challenge_idx
 on public.vocabulary_adaptive_assignments(challenge_id,stage);
alter table public.vocabulary_adaptive_assignments enable row level security;
revoke all on public.vocabulary_adaptive_assignments from public,anon,authenticated;
grant select on public.vocabulary_adaptive_assignments to authenticated;
create policy vocabulary_adaptive_assignment_read on public.vocabulary_adaptive_assignments
for select to authenticated using (exists (
 select 1 from public.vocabulary_adaptive_challenges c
 where c.challenge_id = vocabulary_adaptive_assignments.challenge_id
 and c.student_id = (select auth.uid())
));

create table if not exists public.vocabulary_adaptive_attempts (
  challenge_id uuid not null references public.vocabulary_adaptive_challenges(challenge_id),
  question_id uuid not null references public.vocabulary_adaptive_assignments(question_id),
  attempt_id uuid not null unique,
  student_id uuid not null references public.profiles(id),
  sequence bigint generated always as identity,
  correct boolean not null,
  typed boolean not null,
  assisted boolean not null,
  response_fingerprint text not null,
  recorded_at timestamptz not null default now(),
  primary key (challenge_id,sequence)
);
create index if not exists vocabulary_adaptive_attempt_question_idx
 on public.vocabulary_adaptive_attempts(challenge_id,question_id);
alter table public.vocabulary_adaptive_attempts enable row level security;
revoke all on public.vocabulary_adaptive_attempts from public,anon,authenticated;
grant select on public.vocabulary_adaptive_attempts to authenticated;
create policy vocabulary_adaptive_attempt_owner_read on public.vocabulary_adaptive_attempts
for select to authenticated using (student_id = (select auth.uid()));

create table if not exists public.vocabulary_adaptive_completions (
 challenge_id uuid primary key references public.vocabulary_adaptive_challenges(challenge_id),
 student_id uuid not null references public.profiles(id),
 unit_number integer not null check (unit_number = 4),
 pathway_id text not null check (pathway_id in ('meaning','context')),
 set_number integer not null,
 route_version integer not null,
 classification text not null check (classification = 'verified_accelerated'),
 verified_at timestamptz not null default now(),
 unique (student_id,unit_number,pathway_id,set_number)
);
alter table public.vocabulary_adaptive_completions enable row level security;
revoke all on public.vocabulary_adaptive_completions from public,anon,authenticated;
grant select on public.vocabulary_adaptive_completions to authenticated;
create policy vocabulary_adaptive_completion_owner_read on public.vocabulary_adaptive_completions
for select to authenticated using (student_id = (select auth.uid())
 or (select private.current_role()) = 'admin'::public.user_role
 or ((select private.current_role()) = 'teacher'::public.user_role
     and (select private.teacher_can_access_student(student_id))));

-- Protective barrier: until the authoritative commit path has been extended to
-- atomically append attempts, no public or service-role API may manufacture a completion.
-- Existing vocabulary pathway settlement remains unchanged and usable.
create or replace function private.vocabulary_adaptive_enforce_scope()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_enabled boolean;
begin
 select enabled into v_enabled from public.vocabulary_adaptive_pilot
 where unit_number = new.unit_number and pathway_id = new.pathway_id and route_version = new.route_version;
 if coalesce(v_enabled,false) is not true then
   raise exception 'Adaptive pilot disabled for this route';
 end if;
 if (select count(*) from unnest(new.membership_snapshot) m) <> 10
   or (select count(distinct m) from unnest(new.membership_snapshot) m) <> 10
   or (select count(*) from public.vocabulary_set_members sm
        where sm.unit_number = new.unit_number and sm.pathway_id = new.pathway_id
          and sm.set_number = new.set_number
          and sm.occurrence_id = any(new.membership_snapshot)) <> 10 then
   raise exception 'Adaptive membership mismatch';
 end if;
 if exists (select 1 from public.vocabulary_pathway_sets s
   where s.student_id = new.student_id and s.unit_number = new.unit_number
     and s.pathway_id = new.pathway_id and s.set_number = new.set_number) then
   raise exception 'Existing standard set cannot enter an adaptive challenge';
 end if;
 return new;
end $$;
revoke all on function private.vocabulary_adaptive_enforce_scope() from public,anon,authenticated;
create trigger vocabulary_adaptive_guard_before_issue
 before insert on public.vocabulary_adaptive_challenges
 for each row execute function private.vocabulary_adaptive_enforce_scope();

comment on table public.vocabulary_adaptive_completions is
 'Reserved authoritative verified completion evidence. Never populate until atomic attempt and settlement validation are integrated.';
