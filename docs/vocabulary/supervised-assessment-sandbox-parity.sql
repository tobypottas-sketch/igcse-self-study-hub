-- Administrator-only classes, never stored in public.classes or school memberships.
begin;
create table assessment_candidate.sandbox_classes(
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 label text not null,
 unique(owner_id,label)
);
alter table assessment_candidate.sandbox_classes enable row level security;
revoke all on assessment_candidate.sandbox_classes from public,anon,authenticated;
create table assessment_candidate.sandbox_learners(
 id uuid primary key default gen_random_uuid(),
 class_id uuid not null references assessment_candidate.sandbox_classes(id),
 label text not null,
 unique(class_id,label)
);
alter table assessment_candidate.sandbox_learners enable row level security;
revoke all on assessment_candidate.sandbox_learners from public,anon,authenticated;
create function public.assessment_candidate_sandbox_class_scope(p_actor uuid,p_class uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from assessment_candidate.sandbox_classes c join public.profiles p on p.id=c.owner_id
 where c.id=p_class and c.owner_id=p_actor and p.active and p.role::text='admin' and not p.must_change_password)
$$;
revoke all on function public.assessment_candidate_sandbox_class_scope(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_class_scope(uuid,uuid) to service_role;
create function public.assessment_candidate_sandbox_classes(p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.profiles where id=p_actor and active and role::text='admin' and not must_change_password) then raise exception 'ACCESS_DENIED'; end if;
 insert into assessment_candidate.sandbox_classes(owner_id,label) values(p_actor,'Synthetic G9 ESL A'),(p_actor,'Synthetic G10 ESL B') on conflict do nothing;
 insert into assessment_candidate.sandbox_learners(class_id,label)
 select c.id,n.label from assessment_candidate.sandbox_classes c cross join (values ('Learner A'),('Learner B'),('Learner C')) n(label)
 where c.owner_id=p_actor on conflict do nothing;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.label,'learners',(select jsonb_agg(jsonb_build_object('id',l.id,'name',l.label) order by l.label) from assessment_candidate.sandbox_learners l where l.class_id=c.id)) order by c.label),'[]') from assessment_candidate.sandbox_classes c where c.owner_id=p_actor);
end $$;
revoke all on function public.assessment_candidate_sandbox_classes(uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_classes(uuid) to service_role;
create function public.assessment_candidate_sandbox_student_list(p_actor uuid,p_class uuid,p_learner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not public.assessment_candidate_sandbox_class_scope(p_actor,p_class) or not exists(select 1 from assessment_candidate.sandbox_learners where id=p_learner and class_id=p_class) then raise exception 'ACCESS_DENIED'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'state',s.state,'deadlineAt',s.deadline_at,'submitted',r.session_id is not null) order by s.opened_at desc nulls last,s.id),'[]')
 from assessment_candidate.sessions s join assessment_candidate.eligibility e on e.session_id=s.id and e.student_id=p_learner
 left join assessment_candidate.submissions r on r.session_id=s.id and r.student_id=p_learner
 where s.class_key=p_class::text and s.sandbox_owner=p_actor and s.state<>'draft' and s.archived_at is null);
end $$;
revoke all on function public.assessment_candidate_sandbox_student_list(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_student_list(uuid,uuid,uuid) to service_role;
create function public.assessment_candidate_sandbox_session_learner(p_actor uuid,p_session uuid,p_learner uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from assessment_candidate.sessions s join assessment_candidate.sandbox_learners l on l.class_id::text=s.class_key
 where s.id=p_session and s.sandbox_owner=p_actor and l.id=p_learner and public.assessment_candidate_sandbox_class_scope(p_actor,l.class_id)
 and exists(select 1 from assessment_candidate.eligibility e where e.session_id=s.id and e.student_id=l.id))
$$;
revoke all on function public.assessment_candidate_sandbox_session_learner(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_sandbox_session_learner(uuid,uuid,uuid) to service_role;
create or replace function public.assessment_candidate_create(p_actor uuid,p_class uuid,p_title text,p_duration integer,p_items jsonb,p_scheduled timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_sandbox boolean:=public.assessment_candidate_sandbox_class_scope(p_actor,p_class); v_session uuid; v_item jsonb; v_ord integer:=0;
begin
 if not v_sandbox and not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if p_title is null or length(btrim(p_title)) not between 1 and 200
 or p_duration is null or p_duration not between 60 and 3600 or jsonb_typeof(p_items) is distinct from 'array'
 then raise exception 'INVALID_FORM'; end if;
 if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'INVALID_FORM'; end if;
 insert into assessment_candidate.sessions(class_key,teacher_id,title,duration_seconds,scheduled_at,sandbox_owner)
 values(p_class::text,p_actor,btrim(p_title),p_duration,p_scheduled,case when v_sandbox then p_actor end) returning id into v_session;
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

create or replace function public.assessment_candidate_list(p_actor uuid,p_class uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_class is not null then
  if not public.assessment_candidate_sandbox_class_scope(p_actor,p_class) and not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'state',s.state,
   'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,'archivedAt',s.archived_at)
   order by s.scheduled_at desc nulls last,s.id),'[]') into result
  from assessment_candidate.sessions s where s.class_key=p_class::text and ((s.sandbox_owner=p_actor and public.assessment_candidate_sandbox_class_scope(p_actor,p_class)) or (s.sandbox_owner is null and assessment_candidate.teacher_allowed(p_class,p_actor)));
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

create or replace function public.assessment_candidate_copy(p_actor uuid,p_session uuid,p_student uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; v_id uuid;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.sandbox_owner is not null and (not public.assessment_candidate_sandbox_class_scope(p_actor,s.class_key::uuid) or (p_student is not null and not exists(select 1 from assessment_candidate.sandbox_learners l where l.id=p_student and l.class_id::text=s.class_key))) then raise exception 'INVALID_TRANSITION'; end if;
 if p_student is not null then
  if s.state not in ('closed','released') or s.makeup_of is not null
   or not exists(select 1 from assessment_candidate.eligibility where session_id=p_session and student_id=p_student)
   or exists(select 1 from assessment_candidate.submissions where session_id=p_session and student_id=p_student and finalisation='manual')
   or (s.sandbox_owner is null and not exists(select 1 from public.student_class_memberships m join public.profiles p on p.id=m.student_id
    where m.class_id=s.class_key::uuid and m.student_id=p_student and m.ended_at is null and m.started_at<=statement_timestamp()
     and p.active and p.role::text='student' and not p.must_change_password))
   then raise exception 'INVALID_TRANSITION'; end if;
  select id into v_id from assessment_candidate.sessions where makeup_of=p_session and makeup_student=p_student;
  if found then return v_id; end if;
 end if;
 insert into assessment_candidate.sessions(class_key,teacher_id,title,duration_seconds,makeup_of,makeup_student,sandbox_owner)
 values(s.class_key,p_actor,left(s.title||case when p_student is null then ' — copy' else ' — make-up' end,200),s.duration_seconds,
 case when p_student is null then null else s.id end,p_student,s.sandbox_owner) returning id into v_id;
 insert into assessment_candidate.items(session_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key,teacher_word,teacher_example)
 select v_id,ordinal,family,public_prompt,accepted_answers,catalogue_version,occurrence_key,teacher_word,teacher_example
 from assessment_candidate.items where session_id=s.id;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(v_id,p_actor,case when p_student is null then 'template_copy' else 'makeup_authorised' end);
 return v_id;
end $$;

create or replace function public.assessment_candidate_phase(p_actor uuid,p_session uuid,p_phase text)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'draft' or s.makeup_of is not null or p_phase is null or p_phase not in ('baseline','followup','immediate','delayed') then raise exception 'INVALID_TRANSITION'; end if;
 update assessment_candidate.sessions set evidence_phase=p_phase where id=p_session;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,'phase:'||p_phase);
 return true;
end $$;

create or replace function public.assessment_candidate_teacher_report(p_actor uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions; roster jsonb; teacher_items jsonb;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state='live' and clock_timestamp()>=s.deadline_at then
  perform assessment_candidate.finalise_saved(p_session,'deadline');
  update assessment_candidate.sessions set state='closed',closed_at=clock_timestamp() where id=p_session returning * into s;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('studentId',e.student_id,'displayName',case when s.sandbox_owner is not null then coalesce((select l.label from assessment_candidate.sandbox_learners l where l.id=e.student_id),'Synthetic learner') else (select p.display_name from public.profiles p where p.id=e.student_id) end,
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

create or replace function public.assessment_candidate_impact(p_actor uuid,p_class uuid,p_start timestamptz default null,p_end timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; v_sandbox boolean:=public.assessment_candidate_sandbox_class_scope(p_actor,p_class);
begin
 if not v_sandbox and not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 with selected as (
  select s.id,s.title,s.evidence_phase,s.released_at,s.opened_at,
   (select count(*) from assessment_candidate.items i where i.session_id=s.id) total,
   (select md5(jsonb_agg(jsonb_build_array(i.family,i.occurrence_key,i.catalogue_version,i.public_prompt,i.accepted_answers) order by i.ordinal)::text)
    from assessment_candidate.items i where i.session_id=s.id) benchmark
  from assessment_candidate.sessions s where s.class_key=p_class::text and ((v_sandbox and s.sandbox_owner=p_actor) or (not v_sandbox and s.sandbox_owner is null)) and s.state='released' and s.evidence_phase is not null and s.makeup_of is null
  and (p_start is null or s.opened_at>=p_start) and (p_end is null or s.opened_at<p_end)
 ), cohort as (
  select distinct e.student_id from assessment_candidate.eligibility e join selected s on s.id=e.session_id
 ), exposure_window as (
  select min(opened_at) filter(where evidence_phase='baseline') start_at,max(opened_at) end_at from selected
 ), usage as (
  select c.student_id,count(distinct (e.occurred_at at time zone 'Asia/Shanghai')::date) practice_days
  from cohort c cross join exposure_window w left join public.activity_events e
   on not v_sandbox and e.user_id=c.student_id and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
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
   where not v_sandbox and a.user_id=e.student_id and a.app_key='vocabulary_paraphrase' and a.event_type='question_attempt'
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
  'studentLabels',(select coalesce(jsonb_agg(jsonb_build_object('id',c.student_id,'name',case when v_sandbox then coalesce((select l.label from assessment_candidate.sandbox_learners l where l.id=c.student_id),'Synthetic learner') else p.display_name end)),'[]') from cohort c left join public.profiles p on not v_sandbox and p.id=c.student_id),
  'usage',case when v_sandbox then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('studentId',student_id,'practiceDays',practice_days)),'[]') from usage) end,
  'retention',(select coalesce(jsonb_agg(jsonb_build_object('formId',form_id,'unit',unit_number,'gap',gap,'correct',correct)),'[]') from retention),
  'forms',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'openedAt',opened_at,'phase',evidence_phase,'total',total,'benchmark',benchmark,'eligibleIds',(select coalesce(jsonb_agg(e.student_id),'[]') from assessment_candidate.eligibility e where e.session_id=selected.id)) order by released_at,id),'[]') from selected),
  'attempts',(select coalesce(jsonb_agg(jsonb_build_object('formId',session_id,'studentId',student_id,'status',status,'score',score,'total',total,'items',items,'released',true,'source','supervised')),'[]') from attempts)
 ) into result;
 return result;
end $$;
create or replace function assessment_candidate.student_allowed(p_session uuid,p_actor uuid)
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
 where s.id=p_session and (s.sandbox_owner=p_actor or exists(select 1 from assessment_candidate.sandbox_learners l join assessment_candidate.sandbox_classes c on c.id=l.class_id where l.id=p_actor and c.id::text=s.class_key and c.owner_id=s.sandbox_owner)) and p.active and p.role::text='admin' and not p.must_change_password)
$$;
create or replace function public.assessment_candidate_manage(p_actor uuid,p_session uuid,p_action text)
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
   if public.assessment_candidate_sandbox_class_scope(p_actor,s.class_key::uuid) then
    insert into assessment_candidate.eligibility(session_id,student_id)
    select p_session,l.id from assessment_candidate.sandbox_learners l where l.class_id::text=s.class_key
     and (s.makeup_student is null or l.id=s.makeup_student);
   else
    insert into assessment_candidate.eligibility(session_id,student_id) values(p_session,s.sandbox_owner);
   end if;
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
commit;
