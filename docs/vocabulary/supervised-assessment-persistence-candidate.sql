-- Candidate only: deliberately outside automatic migrations.
-- Disposable database only; not a production migration.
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


-- Extension: service-role-only settlement candidate. No grants to client roles.
-- Requires the existing profiles, classes and membership tables.
begin;
create table assessment_candidate.approved_classes (
 class_id uuid primary key references public.classes(id),
 approved_at timestamptz not null,
 approved_by uuid not null references public.profiles(id)
);
create table assessment_candidate.saved_answers (
 session_id uuid not null,
 student_id uuid not null,
 item_id uuid not null,
 answer text not null check(length(answer)<=500),
 revision integer not null check(revision>0),
 saved_at timestamptz not null default clock_timestamp(),
 primary key(session_id,student_id,item_id),
 foreign key(session_id,student_id) references assessment_candidate.eligibility(session_id,student_id),
 foreign key(session_id,item_id) references assessment_candidate.items(session_id,item_id)
);
alter table assessment_candidate.approved_classes enable row level security;
alter table assessment_candidate.saved_answers enable row level security;
revoke all on all tables in schema assessment_candidate from public,anon,authenticated;
-- Make-up sessions require a different immutable session identifier; no overwriting
-- first submissions. Authorisation and audit workflow still required.
create function assessment_candidate.student_allowed(p_session uuid,p_actor uuid)
returns boolean language sql stable set search_path='' as $$
 select exists (
  select 1 from assessment_candidate.sessions s
  join assessment_candidate.approved_classes a on a.class_id::text=s.class_key
  join public.classes c on c.id=a.class_id and c.active
  join assessment_candidate.eligibility e on e.session_id=s.id and e.student_id=p_actor
  join public.profiles p on p.id=e.student_id and p.active
    and p.role::text='student' and not p.must_change_password
  join public.student_class_memberships m on m.student_id=p.id and m.class_id=c.id
    and m.ended_at is null and m.started_at<=statement_timestamp()
  where s.id=p_session
 )
$$;
-- Only a trusted, authenticated Edge Function may call these RPCs; p_actor
-- must come from auth.getUser(), never request data.
create function public.assessment_candidate_save(p_actor uuid,p_session uuid,p_item uuid,p_answer text,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; v_revision integer; v_answer text;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.student_allowed(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'live' or clock_timestamp()<s.opened_at or clock_timestamp()>=s.deadline_at
  or exists(select 1 from assessment_candidate.submissions where session_id=p_session and student_id=p_actor)
 then raise exception 'SESSION_CLOSED'; end if;
 if p_answer is null or length(p_answer)>500 or p_revision is null or p_revision<1
  or not exists(select 1 from assessment_candidate.items where session_id=p_session and item_id=p_item)
 then raise exception 'INVALID_RESPONSE'; end if;
 select revision,answer into v_revision,v_answer from assessment_candidate.saved_answers
 where session_id=p_session and student_id=p_actor and item_id=p_item;
 if found and p_revision=v_revision and p_answer<>v_answer then raise exception 'REPLAY_CONFLICT'; end if;
 insert into assessment_candidate.saved_answers(session_id,student_id,item_id,answer,revision)
 values(p_session,p_actor,p_item,p_answer,p_revision)
 on conflict(session_id,student_id,item_id) do update set answer=excluded.answer,revision=excluded.revision,saved_at=clock_timestamp()
 where assessment_candidate.saved_answers.revision<excluded.revision;
 update assessment_candidate.eligibility set started_at=coalesce(started_at,clock_timestamp())
 where session_id=p_session and student_id=p_actor;
 select revision into v_revision from assessment_candidate.saved_answers
 where session_id=p_session and student_id=p_actor and item_id=p_item;
 return jsonb_build_object('saved',true,'revision',v_revision);
end $$;
revoke all on function public.assessment_candidate_save(uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.assessment_candidate_save(uuid,uuid,uuid,text,integer) to service_role;

-- Atomic first-submission receipt. Student-facing response deliberately contains
-- no marks. Existing result is returned as a receipt, not overwritten.
create function public.assessment_candidate_submit(p_actor uuid,p_session uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; e assessment_candidate.eligibility; r assessment_candidate.submissions; v_results jsonb; v_total integer; v_score integer;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.student_allowed(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 select * into r from assessment_candidate.submissions where session_id=p_session and student_id=p_actor;
 if found then return jsonb_build_object('submitted',true,'submittedAt',r.submitted_at); end if;
 select * into e from assessment_candidate.eligibility where session_id=p_session and student_id=p_actor;
 if p_request is null or s.state<>'live' or clock_timestamp()<s.opened_at or clock_timestamp()>=s.deadline_at
 or e.started_at is null then raise exception 'SESSION_CLOSED'; end if;
 with scored as (
 select i.item_id,i.ordinal,i.family,
 coalesce(length(btrim(a.answer))>0,false) answered,
 coalesce(length(btrim(a.answer))>0 and exists (
 select 1 from jsonb_array_elements_text(i.accepted_answers) accepted
 where lower(normalize(btrim(accepted),NFC))=lower(normalize(btrim(a.answer),NFC))
 ),false) correct
 from assessment_candidate.items i
 left join assessment_candidate.saved_answers a on a.session_id=i.session_id and a.item_id=i.item_id and a.student_id=p_actor
 where i.session_id=p_session
 )
 select count(*),count(*) filter(where correct),
 jsonb_agg(jsonb_build_object('id',item_id,'type',family,'answered',answered,'correct',correct) order by ordinal)
 into v_total,v_score,v_results from scored;
 if v_total<1 then raise exception 'INVALID_FORM'; end if;
 insert into assessment_candidate.submissions(session_id,student_id,request_id,score,total,item_results)
 values(p_session,p_actor,p_request,v_score,v_total,v_results) returning * into r;
 return jsonb_build_object('submitted',true,'submittedAt',r.submitted_at);
end $$;
revoke all on function public.assessment_candidate_submit(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_submit(uuid,uuid,uuid) to service_role;
commit;
