-- Release-gated additive lifecycle extension. Preserve audit evidence of deleted drafts.
begin;
create table if not exists assessment_candidate.deleted_draft_audit (
 session_id uuid primary key, actor_id uuid not null, deleted_at timestamptz not null default clock_timestamp(),
 original_audit jsonb not null
);
alter table assessment_candidate.deleted_draft_audit enable row level security;
revoke all on assessment_candidate.deleted_draft_audit from public,anon,authenticated;
create or replace function public.assessment_candidate_delete_draft(p_actor uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'draft' or s.archived_at is not null or s.opened_at is not null or s.makeup_of is not null
 or exists(select 1 from assessment_candidate.eligibility where session_id=p_session)
 or exists(select 1 from assessment_candidate.sessions where makeup_of=p_session)
 then raise exception 'INVALID_TRANSITION'; end if;
 insert into assessment_candidate.deleted_draft_audit(session_id,actor_id,original_audit)
 values(p_session,p_actor,(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from assessment_candidate.audit a where a.session_id=p_session));
 delete from assessment_candidate.audit where session_id=p_session;
 delete from assessment_candidate.items where session_id=p_session;
 delete from assessment_candidate.sessions where id=p_session;
 return true;
end $$;
create or replace function public.assessment_candidate_schedule(p_actor uuid,p_session uuid,p_scheduled timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state not in ('draft','ready') or s.archived_at is not null then raise exception 'INVALID_TRANSITION'; end if;
 update assessment_candidate.sessions set scheduled_at=p_scheduled where id=p_session;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,'schedule');
 return true;
end $$;
create or replace function public.assessment_candidate_cancel_ready(p_actor uuid,p_session uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare s assessment_candidate.sessions;
begin
 select * into s from assessment_candidate.sessions where id=p_session for update;
 if not found or not assessment_candidate.can_manage_session(p_session,p_actor) then raise exception 'ACCESS_DENIED'; end if;
 if s.state<>'ready' or s.archived_at is not null or s.opened_at is not null
 or exists(select 1 from assessment_candidate.eligibility where session_id=p_session and started_at is not null)
 or exists(select 1 from assessment_candidate.submissions where session_id=p_session)
 then raise exception 'INVALID_TRANSITION'; end if;
 update assessment_candidate.sessions set archived_at=clock_timestamp() where id=p_session;
 insert into assessment_candidate.audit(session_id,actor_id,action) values(p_session,p_actor,'cancel_ready');
 return true;
end $$;
revoke all on function public.assessment_candidate_delete_draft(uuid,uuid),public.assessment_candidate_schedule(uuid,uuid,timestamptz),public.assessment_candidate_cancel_ready(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assessment_candidate_delete_draft(uuid,uuid),public.assessment_candidate_schedule(uuid,uuid,timestamptz),public.assessment_candidate_cancel_ready(uuid,uuid) to service_role;
create or replace function public.assessment_candidate_list(p_actor uuid,p_class uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_class is not null then
  if not public.assessment_candidate_sandbox_class_scope(p_actor,p_class) and not assessment_candidate.teacher_allowed(p_class,p_actor) then raise exception 'ACCESS_DENIED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'state',s.state,
   'scheduledAt',s.scheduled_at,'deadlineAt',s.deadline_at,'archivedAt',s.archived_at,'durationSeconds',s.duration_seconds,
   'questionCount',(select count(*) from assessment_candidate.items i where i.session_id=s.id),
   'questionTypes',(select coalesce(jsonb_agg(distinct i.family),'[]') from assessment_candidate.items i where i.session_id=s.id),
   'eligible',(select count(*) from assessment_candidate.eligibility e where e.session_id=s.id),
   'submitted',(select count(*) from assessment_candidate.submissions r where r.session_id=s.id and r.finalisation='manual'))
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
  where s.id=p_session and not (s.state='ready' and s.archived_at is not null) and s.sandbox_owner is null
 ) or exists(select 1 from assessment_candidate.sessions s join public.profiles p on p.id=s.sandbox_owner
 join assessment_candidate.eligibility e on e.session_id=s.id and e.student_id=p_actor
 where s.id=p_session and not (s.state='ready' and s.archived_at is not null) and (s.sandbox_owner=p_actor or exists(select 1 from assessment_candidate.sandbox_learners l join assessment_candidate.sandbox_classes c on c.id=l.class_id where l.id=p_actor and c.id::text=s.class_key and c.owner_id=s.sandbox_owner)) and p.active and p.role::text='admin' and not p.must_change_password)
$$;
commit;
