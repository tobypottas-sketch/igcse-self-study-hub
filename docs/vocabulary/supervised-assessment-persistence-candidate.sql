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

begin;
alter table assessment_candidate.sessions add column scheduled_at timestamptz;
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
 if not found or not assessment_candidate.teacher_allowed(s.class_key::uuid,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.archived_at is not null then raise exception 'ARCHIVED'; end if;
 v_now:=clock_timestamp();
 case p_action
 when 'ready' then
  if s.state<>'draft' then raise exception 'INVALID_TRANSITION'; end if;
  insert into assessment_candidate.eligibility(session_id,student_id)
  select distinct p_session,m.student_id from public.student_class_memberships m join public.profiles p on p.id=m.student_id
  where m.class_id=s.class_key::uuid and m.ended_at is null and m.started_at<=v_now
  and p.active and p.role::text='student' and not p.must_change_password;
  update assessment_candidate.sessions set state='ready' where id=p_session;
 when 'live' then
  if s.state<>'ready' or (s.scheduled_at is not null and s.scheduled_at>v_now)
  or not exists(select 1 from assessment_candidate.approved_classes where class_id=s.class_key::uuid)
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
create function public.assessment_candidate_teacher_report(p_actor uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; roster jsonb; teacher_items jsonb;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.teacher_allowed(s.class_key::uuid,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state='live' and clock_timestamp()>=s.deadline_at then
  perform assessment_candidate.finalise_saved(p_session,'deadline');
  update assessment_candidate.sessions set state='closed',closed_at=clock_timestamp() where id=p_session returning * into s;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('studentId',e.student_id,
  'startedAt',e.started_at,'status',case when r.finalisation='manual' then 'submitted'
   when r.session_id is not null then 'incomplete'
   when e.started_at is not null and s.state='live' then 'participating'
   when e.started_at is not null then 'incomplete' else 'not_started' end,
  'submittedAt',r.submitted_at,'score',r.score,'total',r.total,'finalisation',r.finalisation,
  'lastSavedAt',(select max(a.saved_at) from assessment_candidate.saved_answers a where a.session_id=p_session and a.student_id=e.student_id))
 order by e.student_id),'[]') into roster
 from assessment_candidate.eligibility e left join assessment_candidate.submissions r
 on r.session_id=e.session_id and r.student_id=e.student_id where e.session_id=p_session;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.item_id,'ordinal',i.ordinal,'type',i.family,
 'prompt',i.public_prompt,'teacherWord',i.teacher_word,'teacherExample',i.teacher_example,'accepted',i.accepted_answers)
 order by i.ordinal),'[]') into teacher_items from assessment_candidate.items i where i.session_id=p_session;
 return jsonb_build_object('id',s.id,'title',s.title,'state',s.state,'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,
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
  from assessment_candidate.sessions s where s.class_key=p_class::text;
 else
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,
   'state',s.state,'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,
   'submitted',r.session_id is not null) order by s.scheduled_at desc nulls last,s.id),'[]') into result
  from assessment_candidate.sessions s
  join assessment_candidate.eligibility e on e.session_id=s.id and e.student_id=p_actor
  left join assessment_candidate.submissions r on r.session_id=s.id and r.student_id=p_actor
  where s.state<>'draft' and s.archived_at is null and assessment_candidate.student_allowed(s.id,p_actor);
 end if;
 return result;
end $$;
revoke all on function public.assessment_candidate_list(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_list(uuid,uuid) to service_role;
commit;
