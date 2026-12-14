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
 sandbox_owner uuid,
 evidence_phase text check(evidence_phase in ('baseline','followup','immediate','delayed')),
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
 waiting_at timestamptz,
 last_seen_at timestamptz,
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
  where s.id=p_session and s.sandbox_owner is null
 ) or exists(select 1 from assessment_candidate.sessions s join public.profiles p on p.id=s.sandbox_owner
 join assessment_candidate.eligibility e on e.session_id=s.id and e.student_id=p_actor
 where s.id=p_session and s.sandbox_owner=p_actor and p.active and p.role::text='admin' and not p.must_change_password)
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

begin;
alter table assessment_candidate.sessions add column scheduled_at timestamptz;
alter table assessment_candidate.sessions add column makeup_of uuid references assessment_candidate.sessions(id);
alter table assessment_candidate.sessions add column makeup_student uuid;
alter table assessment_candidate.sessions add column archived_at timestamptz;
alter table assessment_candidate.items add column teacher_word text;
alter table assessment_candidate.items add column teacher_example text;
alter table assessment_candidate.submissions add column finalisation text not null default 'manual' check(finalisation in ('manual','deadline','teacher_close'));
create table assessment_candidate.audit (
 id bigint generated always as identity primary key,
 session_id uuid not null references assessment_candidate.sessions(id),
 actor_id uuid not null,
 action text not null,
 occurred_at timestamptz not null default clock_timestamp()
);
alter table assessment_candidate.audit enable row level security;
revoke all on assessment_candidate.audit from public,anon,authenticated;

create function assessment_candidate.teacher_allowed(p_class uuid,p_actor uuid)
returns boolean language sql stable set search_path='' as $$
 select exists (
 select 1 from public.profiles p join public.classes c on c.id=p_class and c.active
 where p.id=p_actor and p.active and not p.must_change_password
 and (p.role::text='admin' or (p.role::text='teacher' and exists(
  select 1 from public.teacher_classes t where t.teacher_id=p_actor and t.class_id=p_class)))
 )
$$;
revoke all on function assessment_candidate.student_allowed(uuid,uuid),assessment_candidate.teacher_allowed(uuid,uuid) from public,anon,authenticated;
create function assessment_candidate.can_manage_session(p_session uuid,p_actor uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from assessment_candidate.sessions s where s.id=p_session and
 ((s.sandbox_owner is null and assessment_candidate.teacher_allowed(s.class_key::uuid,p_actor)) or
 (s.sandbox_owner=p_actor and exists(select 1 from public.profiles p where p.id=p_actor and p.active and p.role::text='admin' and not p.must_change_password))))
$$;
revoke all on function assessment_candidate.can_manage_session(uuid,uuid) from public,anon,authenticated;


create function public.assessment_candidate_create(p_actor uuid,p_class uuid,p_title text,p_duration integer,p_items jsonb,p_scheduled timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_session uuid; v_item jsonb; v_ord integer:=0;
begin
 if not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if p_title is null or length(btrim(p_title)) not between 1 and 200
 or p_duration is null or p_duration not between 60 and 3600 or jsonb_typeof(p_items) is distinct from 'array'
 then raise exception 'INVALID_FORM'; end if;
 if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'INVALID_FORM'; end if;
 insert into assessment_candidate.sessions(class_key,teacher_id,title,duration_seconds,scheduled_at)
 values(p_class::text,p_actor,btrim(p_title),p_duration,p_scheduled) returning id into v_session;
 for v_item in select value from jsonb_array_elements(p_items) loop
  v_ord:=v_ord+1;
  if v_item->>'type' is null or v_item->>'type' not in ('spelling','meaning','context')
  or coalesce(length(v_item->>'occurrenceKey'),0)=0 or coalesce(length(v_item->>'catalogueVersion'),0)=0
  or jsonb_typeof(v_item->'accepted') is distinct from 'array'
  or coalesce(length(v_item->>'prompt'),0)=0 then raise exception 'INVALID_ITEM'; end if;
  if jsonb_array_length(v_item->'accepted')=0 or exists(
   select 1 from jsonb_array_elements(v_item->'accepted') a
   where jsonb_typeof(a)<>'string' or length(btrim(a#>>'{}')) not between 1 and 500
  ) then raise exception 'INVALID_ITEM'; end if;
  if v_item->>'type'='spelling' and not exists(
   select 1 from jsonb_array_elements_text(v_item->'accepted') a
   where a=v_item->>'teacherWord'
  ) then raise exception 'INVALID_DICTATION'; end if;
  insert into assessment_candidate.items(session_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key,teacher_word,teacher_example)
  values(v_session,v_ord,v_item->>'type',case when v_item->>'type'='spelling' then 'Word '||v_ord else v_item->>'prompt' end,
   v_item->'accepted',v_item->>'catalogueVersion',v_item->>'occurrenceKey',
   case when v_item->>'type'='spelling' then v_item->>'teacherWord' end,
   case when v_item->>'type'='spelling' then v_item->>'teacherExample' end);
 end loop;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(v_session,p_actor,'create');
 return v_session;
end $$;
revoke all on function public.assessment_candidate_create(uuid,uuid,text,integer,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.assessment_candidate_create(uuid,uuid,text,integer,jsonb,timestamptz) to service_role;

-- Finalise only started eligible students with a saved snapshot. Absent students
-- never receive a result row; automatic results are explicitly labelled.
create function assessment_candidate.finalise_saved(p_session uuid,p_reason text)
returns void language plpgsql set search_path='' as $$
begin
 if p_reason not in ('deadline','teacher_close') then raise exception 'INVALID_REASON'; end if;
 insert into assessment_candidate.submissions(session_id,student_id,request_id,score,total,item_results,finalisation)
 select p_session,e.student_id,gen_random_uuid(),count(*) filter(where sc.correct),count(*),
 jsonb_agg(jsonb_build_object('id',sc.item_id,'type',sc.family,'answered',sc.answered,'correct',sc.correct) order by sc.ordinal),p_reason
 from assessment_candidate.eligibility e
 cross join lateral (
  select i.item_id,i.family,i.ordinal,coalesce(length(btrim(a.answer))>0,false) answered,
  coalesce(length(btrim(a.answer))>0 and exists(
   select 1 from jsonb_array_elements_text(i.accepted_answers) accepted
   where lower(normalize(btrim(accepted),NFC))=lower(normalize(btrim(a.answer),NFC))
  ),false) correct
  from assessment_candidate.items i
  left join assessment_candidate.saved_answers a on a.session_id=i.session_id and a.item_id=i.item_id and a.student_id=e.student_id
  where i.session_id=p_session
 ) sc
 where e.session_id=p_session and e.started_at is not null
 and exists(select 1 from assessment_candidate.saved_answers a where a.session_id=p_session and a.student_id=e.student_id)
 group by e.student_id
 on conflict(session_id,student_id) do nothing;
end $$;
revoke all on function assessment_candidate.finalise_saved(uuid,text) from public,anon,authenticated;

create function public.assessment_candidate_manage(p_actor uuid,p_session uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; v_now timestamptz;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.archived_at is not null then raise exception 'ARCHIVED'; end if;
 v_now:=clock_timestamp();
 case p_action
 when 'ready' then
  if s.state<>'draft' then raise exception 'INVALID_TRANSITION'; end if;
  if s.sandbox_owner is not null then
   insert into assessment_candidate.eligibility(session_id,student_id) values(p_session,s.sandbox_owner);
  else
  insert into assessment_candidate.eligibility(session_id,student_id)
  select distinct p_session,m.student_id from public.student_class_memberships m join public.profiles p on p.id=m.student_id
  where m.class_id=s.class_key::uuid and (s.makeup_student is null or m.student_id=s.makeup_student) and m.ended_at is null and m.started_at<=v_now
  and p.active and p.role::text='student' and not p.must_change_password;
  end if;
  update assessment_candidate.sessions set state='ready' where id=p_session;
 when 'live' then
  if s.state<>'ready' or (s.scheduled_at is not null and s.scheduled_at>v_now)
  or (s.sandbox_owner is null and not exists(select 1 from assessment_candidate.approved_classes where class_id=s.class_key::uuid))
  then raise exception 'INVALID_TRANSITION'; end if;
  update assessment_candidate.sessions set state='live',opened_at=v_now,deadline_at=v_now+make_interval(secs=>s.duration_seconds) where id=p_session;
 when 'closed' then
  if s.state<>'live' then raise exception 'INVALID_TRANSITION'; end if;
  perform assessment_candidate.finalise_saved(p_session,case when v_now>=s.deadline_at then 'deadline' else 'teacher_close' end);
  update assessment_candidate.sessions set state='closed',closed_at=v_now where id=p_session;
 when 'released' then
  if s.state<>'closed' then raise exception 'INVALID_TRANSITION'; end if;
  update assessment_candidate.sessions set state='released',released_at=v_now where id=p_session;
 when 'archive' then
  if s.state<>'released' then raise exception 'INVALID_TRANSITION'; end if;
  update assessment_candidate.sessions set archived_at=v_now where id=p_session;
 else raise exception 'INVALID_ACTION';
 end case;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,p_action);
 select * into s from assessment_candidate.sessions where id=p_session;
 return jsonb_build_object('state',s.state,'deadlineAt',s.deadline_at,'archivedAt',s.archived_at);
end $$;
revoke all on function public.assessment_candidate_manage(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.assessment_candidate_manage(uuid,uuid,text) to service_role;

-- Student status and start share a locked snapshot; teacher material never
-- appears in the student projection. A deadline check closes/finalises
-- lazily on subsequent access; a scheduler is still required in production.
create function public.assessment_candidate_student(p_actor uuid,p_session uuid,p_start boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; e assessment_candidate.eligibility; r assessment_candidate.submissions; questions jsonb; answers jsonb;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.student_allowed(p_session,p_actor) or s.state='draft' then raise exception 'ACCESS_DENIED'; end if;
 if s.state='live' and clock_timestamp()>=s.deadline_at then
  perform assessment_candidate.finalise_saved(p_session,'deadline');
  update assessment_candidate.sessions set state='closed',closed_at=clock_timestamp() where id=p_session returning * into s;
 end if;
 update assessment_candidate.eligibility set last_seen_at=clock_timestamp(),waiting_at=case when s.state='ready' then coalesce(waiting_at,clock_timestamp()) else waiting_at end where session_id=p_session and student_id=p_actor;
 select * into e from assessment_candidate.eligibility where session_id=p_session and student_id=p_actor;
 select * into r from assessment_candidate.submissions where session_id=p_session and student_id=p_actor;
 if p_start and s.state='live' and r.session_id is null and e.started_at is null then
  update assessment_candidate.eligibility set started_at=clock_timestamp() where session_id=p_session and student_id=p_actor returning * into e;
 end if;
 if s.state='live' and e.started_at is not null and r.session_id is null then
  select coalesce(jsonb_agg(jsonb_build_object('id',item_id,'type',family,'prompt',public_prompt) order by ordinal),'[]') into questions
  from assessment_candidate.items where session_id=p_session;
  select coalesce(jsonb_agg(jsonb_build_object('id',item_id,'answer',answer,'revision',revision)),'[]') into answers
  from assessment_candidate.saved_answers where session_id=p_session and student_id=p_actor;
 end if;
 return jsonb_build_object('id',s.id,'title',s.title,'state',s.state,'deadlineAt',s.deadline_at,'serverTime',clock_timestamp(),
 'started',e.started_at is not null,'submitted',r.session_id is not null,'questions',questions,'answers',answers,
 'result',case when s.state='released' and r.session_id is not null then jsonb_build_object('score',r.score,'total',r.total,'finalisation',r.finalisation) else null end);
end $$;
revoke all on function public.assessment_candidate_student(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.assessment_candidate_student(uuid,uuid,boolean) to service_role;
commit;

begin;
create table assessment_candidate.integrity_events(
 session_id uuid not null, student_id uuid not null, request_id uuid not null,
 kind text not null check(kind in ('hidden','blur','paste','heartbeat')),
 occurred_at timestamptz not null default clock_timestamp(),
 primary key(session_id,student_id,request_id),
 foreign key(session_id,student_id) references assessment_candidate.eligibility(session_id,student_id)
);
alter table assessment_candidate.integrity_events enable row level security;
revoke all on assessment_candidate.integrity_events from public,anon,authenticated;
create index assessment_integrity_time on assessment_candidate.integrity_events(session_id,student_id,occurred_at);
create function public.assessment_candidate_event(p_actor uuid,p_session uuid,p_request uuid,p_kind text)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.student_allowed(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'live' or clock_timestamp()>=s.deadline_at or p_request is null or p_kind is null or p_kind not in ('hidden','blur','paste','heartbeat') then return false; end if;
 if not exists(select 1 from assessment_candidate.eligibility e where e.session_id=p_session and e.student_id=p_actor and e.started_at is not null)
 or exists(select 1 from assessment_candidate.submissions r where r.session_id=p_session and r.student_id=p_actor) then return false; end if;
 update assessment_candidate.eligibility set last_seen_at=clock_timestamp() where session_id=p_session and student_id=p_actor;
 if p_kind<>'heartbeat' and (select count(*) from assessment_candidate.integrity_events where session_id=p_session and student_id=p_actor and occurred_at>clock_timestamp()-interval '1 minute')<30 then
  insert into assessment_candidate.integrity_events(session_id,student_id,request_id,kind) values(p_session,p_actor,p_request,p_kind) on conflict do nothing;
 end if;
 return true;
end $$;
revoke all on function public.assessment_candidate_event(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.assessment_candidate_event(uuid,uuid,uuid,text) to service_role;
create function public.assessment_candidate_teacher_report(p_actor uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; roster jsonb; teacher_items jsonb;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state='live' and clock_timestamp()>=s.deadline_at then
  perform assessment_candidate.finalise_saved(p_session,'deadline');
  update assessment_candidate.sessions set state='closed',closed_at=clock_timestamp() where id=p_session returning * into s;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('studentId',e.student_id,'displayName',(select p.display_name from public.profiles p where p.id=e.student_id),
  'startedAt',e.started_at,'status',case when r.finalisation='manual' then 'submitted'
   when r.session_id is not null then 'incomplete'
   when e.started_at is not null and s.state='live' then 'participating'
   when e.started_at is not null then 'incomplete' when s.state='ready' and e.waiting_at is not null then 'waiting' else 'not_started' end,
  'submittedAt',r.submitted_at,'score',r.score,'total',r.total,'finalisation',r.finalisation,
  'lastSeenAt',e.last_seen_at,'integrityEvents',(select count(*) from assessment_candidate.integrity_events x where x.session_id=p_session and x.student_id=e.student_id),'lastSavedAt',(select max(a.saved_at) from assessment_candidate.saved_answers a where a.session_id=p_session and a.student_id=e.student_id))
 order by e.student_id),'[]') into roster
 from assessment_candidate.eligibility e left join assessment_candidate.submissions r
 on r.session_id=e.session_id and r.student_id=e.student_id where e.session_id=p_session;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.item_id,'ordinal',i.ordinal,'type',i.family,
 'prompt',i.public_prompt,'teacherWord',i.teacher_word,'teacherExample',i.teacher_example,'accepted',i.accepted_answers)
 order by i.ordinal),'[]') into teacher_items from assessment_candidate.items i where i.session_id=p_session;
 return jsonb_build_object('id',s.id,'title',s.title,'state',s.state,'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,'durationSeconds',s.duration_seconds,'makeupOf',s.makeup_of,'phase',s.evidence_phase,
 'serverTime',clock_timestamp(),'archivedAt',s.archived_at,'roster',roster,'items',teacher_items);
end $$;
revoke all on function public.assessment_candidate_teacher_report(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_teacher_report(uuid,uuid) to service_role;

create function public.assessment_candidate_list(p_actor uuid,p_class uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_class is not null then
  if not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'state',s.state,
   'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,'archivedAt',s.archived_at)
   order by s.scheduled_at desc nulls last,s.id),'[]') into result
  from assessment_candidate.sessions s where s.class_key=p_class::text and s.sandbox_owner is null;
 else
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,
   'state',s.state,'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,
   'submitted',r.session_id is not null) order by s.scheduled_at desc nulls last,s.id),'[]') into result
  from assessment_candidate.sessions s
  join assessment_candidate.eligibility e on e.session_id=s.id and e.student_id=p_actor
  left join assessment_candidate.submissions r on r.session_id=s.id and r.student_id=p_actor
  where s.sandbox_owner is null and s.state<>'draft' and s.archived_at is null and assessment_candidate.student_allowed(s.id,p_actor);
 end if;
 return result;
end $$;
revoke all on function public.assessment_candidate_list(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_list(uuid,uuid) to service_role;
commit;

-- Lifecycle, authorised reuse and deadline worker.
begin;
alter table assessment_candidate.sessions add constraint assessment_makeup_pair check ((makeup_of is null)=(makeup_student is null));
create unique index assessment_one_makeup on assessment_candidate.sessions(makeup_of,makeup_student) where makeup_of is not null;
create index assessment_due on assessment_candidate.sessions(deadline_at) where state='live';

create function public.assessment_candidate_edit(p_actor uuid,p_session uuid,p_title text,p_duration integer,p_scheduled timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'draft' or s.archived_at is not null then raise exception 'INVALID_TRANSITION'; end if;
 if p_title is null or length(btrim(p_title)) not between 1 and 200 or p_duration is null or p_duration not between 60 and 3600 then raise exception 'INVALID_FORM'; end if;
 update assessment_candidate.sessions set title=btrim(p_title),duration_seconds=p_duration,scheduled_at=p_scheduled where id=p_session;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,'edit');
 return jsonb_build_object('id',p_session);
end $$;
revoke all on function public.assessment_candidate_edit(uuid,uuid,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.assessment_candidate_edit(uuid,uuid,text,integer,timestamptz) to service_role;

-- A reusable assessment is a new immutable snapshot, not reopened evidence.
-- Make-up only for an originally eligible student without a manual result.
-- New question identifiers, separate result records, explicit parent linkage.
create function public.assessment_candidate_copy(p_actor uuid,p_session uuid,p_student uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; v_id uuid;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.sandbox_owner is not null then raise exception 'INVALID_TRANSITION'; end if;
 if p_student is not null then
  if s.state not in ('closed','released') or s.makeup_of is not null
   or not exists(select 1 from assessment_candidate.eligibility where session_id=p_session and student_id=p_student)
   or exists(select 1 from assessment_candidate.submissions where session_id=p_session and student_id=p_student and finalisation='manual')
   or not exists(select 1 from public.student_class_memberships m join public.profiles p on p.id=m.student_id
    where m.class_id=s.class_key::uuid and m.student_id=p_student and m.ended_at is null and m.started_at<=statement_timestamp()
     and p.active and p.role::text='student' and not p.must_change_password)
   then raise exception 'INVALID_TRANSITION'; end if;
  select id into v_id from assessment_candidate.sessions where makeup_of=p_session and makeup_student=p_student;
  if found then return v_id; end if;
 end if;
 insert into assessment_candidate.sessions(class_key,teacher_id,title,duration_seconds,makeup_of,makeup_student)
 values(s.class_key,p_actor,left(s.title||case when p_student is null then ' — copy' else ' — make-up' end,200),s.duration_seconds,
 case when p_student is null then null else s.id end,p_student) returning id into v_id;
 insert into assessment_candidate.items(session_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key,teacher_word,teacher_example)
 select v_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key,teacher_word,teacher_example
 from assessment_candidate.items where session_id=s.id;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(v_id,p_actor,case when p_student is null then 'template_copy' else 'makeup_authorised' end);
 return v_id;
end $$;
revoke all on function public.assessment_candidate_copy(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_copy(uuid,uuid,uuid) to service_role;

-- Scheduled worker runs independently of teacher and student browser activity.
-- Row locks serialize close with saves and manual submissions.
create function public.assessment_candidate_finalize_due(p_limit integer default 100)
returns integer language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; n integer:=0;
begin
 if p_limit is null or p_limit not between 1 and 1000 then raise exception 'INVALID_LIMIT'; end if;
 for s in select * from assessment_candidate.sessions where state='live' and deadline_at<=clock_timestamp()
 order by deadline_at limit p_limit for update skip locked loop
  perform assessment_candidate.finalise_saved(s.id,'deadline');
  update assessment_candidate.sessions set state='closed',closed_at=clock_timestamp() where id=s.id;
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.assessment_candidate_finalize_due(integer) from public,anon,authenticated;
grant execute on function public.assessment_candidate_finalize_due(integer) to service_role;
commit;

begin;
create function public.assessment_candidate_phase(p_actor uuid,p_session uuid,p_phase text)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'draft' or s.sandbox_owner is not null or s.makeup_of is not null or p_phase is null or p_phase not in ('baseline','followup','immediate','delayed') then raise exception 'INVALID_TRANSITION'; end if;
 update assessment_candidate.sessions set evidence_phase=p_phase where id=p_session;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,'phase:'||p_phase);
 return true;
end $$;
revoke all on function public.assessment_candidate_phase(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.assessment_candidate_phase(uuid,uuid,text) to service_role;

-- Class-scoped released evidence only. No answer strings or teacher materials.
-- Exact snapshot equivalence is deliberately conservative: no automatic claim
-- that different parallel forms are comparable.
create function public.assessment_candidate_impact(p_actor uuid,p_class uuid,p_start timestamptz default null,p_end timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 with selected as (
  select s.id,s.title,s.evidence_phase,s.released_at,s.opened_at,
   (select count(*) from assessment_candidate.items i where i.session_id=s.id) total,
   (select md5(jsonb_agg(jsonb_build_array(i.family,i.occurrence_key,i.catalogue_version,i.public_prompt,i.accepted_answers) order by i.ordinal)::text)
    from assessment_candidate.items i where i.session_id=s.id) benchmark
  from assessment_candidate.sessions s where s.class_key=p_class::text and s.sandbox_owner is null and s.state='released' and s.evidence_phase is not null and s.makeup_of is null
  and (p_start is null or s.opened_at>=p_start) and (p_end is null or s.opened_at<p_end)
 ), cohort as (
  select distinct e.student_id from assessment_candidate.eligibility e join selected s on s.id=e.session_id
 ), exposure_window as (
  select min(opened_at) filter(where evidence_phase='baseline') start_at,max(opened_at) end_at from selected
 ), usage as (
  select c.student_id,count(distinct (e.occurred_at at time zone 'Asia/Shanghai')::date) practice_days
  from cohort c cross join exposure_window w left join public.activity_events e
   on e.user_id=c.student_id and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
    and e.attempt_id is not null and e.occurred_at>=w.start_at and e.occurred_at<w.end_at
  group by c.student_id
 ), retention as (
  select s.id form_id, e.student_id,i.occurrence_key,o.unit_number,
   (item->>'correct')::boolean correct,
   case when exposure.last_at is null then 'unknown'
    when s.opened_at-exposure.last_at<interval '1 day' then 'under_1d'
    when s.opened_at-exposure.last_at<interval '7 days' then '1_6d'
    when s.opened_at-exposure.last_at<interval '14 days' then '7_13d'
    when s.opened_at-exposure.last_at<interval '28 days' then '14_27d' else '28d_plus' end as gap
  from selected s join assessment_candidate.eligibility e on e.session_id=s.id
  join assessment_candidate.submissions r on r.session_id=s.id and r.student_id=e.student_id and r.finalisation='manual'
  cross join lateral jsonb_array_elements(r.item_results) item
  join assessment_candidate.items i on i.session_id=s.id and i.item_id::text=item->>'id'
  left join public.vocabulary_unit_occurrences o on o.occurrence_id=i.occurrence_key
  left join lateral (select max(a.occurred_at) last_at from public.activity_events a
   where a.user_id=e.student_id and a.app_key='vocabulary_paraphrase' and a.event_type='question_attempt'
   and a.attempt_id is not null and a.metadata->>'occurrence_id'=i.occurrence_key and a.occurred_at<s.opened_at) exposure on true
  where s.evidence_phase='delayed'
 ), attempts as (
  select e.session_id,e.student_id,case when r.finalisation='manual' then 'submitted' when e.started_at is not null then 'incomplete' else 'not_started' end status,
   case when r.finalisation='manual' then r.score end score,
   case when r.finalisation='manual' then r.total end total,
   case when r.finalisation='manual' then r.item_results end items
  from assessment_candidate.eligibility e join selected s on s.id=e.session_id
  left join assessment_candidate.submissions r on r.session_id=e.session_id and r.student_id=e.student_id
 )
 select jsonb_build_object(
  'cohort',(select coalesce(jsonb_agg(student_id),'[]') from cohort),
  'studentLabels',(select coalesce(jsonb_agg(jsonb_build_object('id',c.student_id,'name',p.display_name)),'[]') from cohort c join public.profiles p on p.id=c.student_id),
  'usage',(select coalesce(jsonb_agg(jsonb_build_object('studentId',student_id,'practiceDays',practice_days)),'[]') from usage),
  'retention',(select coalesce(jsonb_agg(jsonb_build_object('formId',form_id,'unit',unit_number,'gap',gap,'correct',correct)),'[]') from retention),
  'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'openedAt',opened_at,'phase',evidence_phase,'total',total,'benchmark',benchmark,'eligibleIds',(select coalesce(jsonb_agg(e.student_id),'[]') from assessment_candidate.eligibility e where e.session_id=selected.id)) order by released_at,id),'[]') from selected),
  'attempts',(select coalesce(jsonb_agg(jsonb_build_object('formId',session_id,'studentId',student_id,'status',status,'score',score,'total',total,'items',items,'released',true,'source','supervised')),'[]') from attempts)
 ) into result;
 return result;
end $$;
revoke all on function public.assessment_candidate_impact(uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.assessment_candidate_impact(uuid,uuid,timestamptz,timestamptz) to service_role;
commit;

begin;
-- An administrator plays both roles against the real session, save, mark,
-- deadline and release procedures. No real class or student records created.
-- Synthetic forms never enter real class or impact queries.
create function public.assessment_candidate_sandbox_init(p_actor uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if not exists(select 1 from public.profiles where id=p_actor and active and role::text='admin' and not must_change_password) then raise exception 'ACCESS_DENIED'; end if;
 insert into assessment_candidate.sessions(class_key,teacher_id,title,duration_seconds,sandbox_owner)
 values(gen_random_uuid()::text,p_actor,'Synthetic dictation and vocabulary check',420,p_actor) returning id into v_id;
 insert into assessment_candidate.items(session_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key,teacher_word,teacher_example)
 values(v_id,1,'spelling','Word 1','["honour"]','synthetic-v1','synthetic-spelling','honour','An honour to meet you.'),
 (v_id,2,'meaning','Able to be trusted or depended upon','["reliable"]','synthetic-v1','synthetic-meaning',null,null),
 (v_id,3,'context','The bus was late because of heavy _____.','["traffic"]','synthetic-v1','synthetic-context',null,null);
 insert into assessment_candidate.audit(session_id,actor_id,action) values(v_id,p_actor,'sandbox_create');
 return v_id;
end $$;
revoke all on function public.assessment_candidate_sandbox_init(uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_init(uuid) to service_role;
commit;
begin;
create function public.assessment_candidate_sandbox_scope(p_actor uuid,p_session uuid)
returns boolean language sql security definer set search_path='' as $$
 select exists(select 1 from assessment_candidate.sessions s join public.profiles p on p.id=s.sandbox_owner
 where s.id=p_session and s.sandbox_owner=p_actor and p.active and p.role::text='admin' and not p.must_change_password)
$$;
revoke all on function public.assessment_candidate_sandbox_scope(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_scope(uuid,uuid) to service_role;
commit;

begin;
-- Moderator can edit only mutable draft items. The approved snapshot is never
-- changed after ready. Spelling target remains the selected catalogue word.
create function public.assessment_candidate_edit_item(p_actor uuid,p_session uuid,p_item uuid,p_prompt text,p_accepted jsonb,p_example text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; i assessment_candidate.items;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'draft' or s.archived_at is not null then raise exception 'INVALID_TRANSITION'; end if;
 select * into i from assessment_candidate.items where session_id=p_session and item_id=p_item;
 if not found or jsonb_typeof(p_accepted) is distinct from 'array' then raise exception 'INVALID_FORM'; end if;
 if jsonb_array_length(p_accepted) not between 1 and 16 or exists(select 1 from jsonb_array_elements(p_accepted) a where jsonb_typeof(a)<>'string' or length(btrim(a#>>'{}')) not between 1 and 500) then raise exception 'INVALID_FORM'; end if;
 if i.family='spelling' then
  if not exists(select 1 from jsonb_array_elements_text(p_accepted) a where lower(normalize(btrim(a),NFC))=lower(normalize(btrim(i.teacher_word),NFC))) or length(coalesce(p_example,''))>1000 then raise exception 'INVALID_FORM'; end if;
  update assessment_candidate.items set accepted_answers=p_accepted,teacher_example=p_example where session_id=p_session and item_id=p_item;
 else
  if p_prompt is null or length(btrim(p_prompt)) not between 1 and 1000 or exists(select 1 from jsonb_array_elements_text(p_accepted) a where position(lower(normalize(btrim(a),NFC)) in lower(normalize(p_prompt,NFC)))>0) then raise exception 'INVALID_FORM'; end if;
  update assessment_candidate.items set public_prompt=btrim(p_prompt),accepted_answers=p_accepted where session_id=p_session and item_id=p_item;
 end if;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,'edit_item');
 return true;
end $$;
revoke all on function public.assessment_candidate_edit_item(uuid,uuid,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.assessment_candidate_edit_item(uuid,uuid,uuid,text,jsonb,text) to service_role;
commit;

begin;
-- Synthetic released evidence is intentionally separate from all class reports.
-- The same summary engine consumes this projection in sandbox mode only.
create function public.assessment_candidate_sandbox_impact(p_actor uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; r assessment_candidate.submissions; n integer;
begin
 if not public.assessment_candidate_sandbox_scope(p_actor,p_session) then raise exception 'ACCESS_DENIED'; end if;
 select * into s from assessment_candidate.sessions where id=p_session;
 if s.state<>'released' then raise exception 'INVALID_TRANSITION'; end if;
 select * into r from assessment_candidate.submissions where session_id=p_session and student_id=p_actor;
 select count(*) into n from assessment_candidate.items where session_id=p_session;
 return jsonb_build_object('cohort',jsonb_build_array(p_actor),
 'forms',jsonb_build_array(jsonb_build_object('id',p_session,'phase','baseline','benchmark','synthetic-v1','total',n,'eligibleIds',jsonb_build_array(p_actor))),
 'attempts',jsonb_build_array(jsonb_build_object('formId',p_session,'studentId',p_actor,'source','supervised','released',true,
 'status',case when r.finalisation='manual' then 'submitted' when r.session_id is not null then 'incomplete' else 'not_started' end,
 'score',case when r.finalisation='manual' then r.score end,'total',case when r.finalisation='manual' then r.total end,'items',case when r.finalisation='manual' then r.item_results end)));
end $$;
revoke all on function public.assessment_candidate_sandbox_impact(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_impact(uuid,uuid) to service_role;
commit;
