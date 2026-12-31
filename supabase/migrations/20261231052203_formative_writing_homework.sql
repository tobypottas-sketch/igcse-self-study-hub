-- Candidate: ordinary formative homework; approval required before production execution.
-- The independent activation switch defaults off. No retention or quota policy is modified.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
create table private.formative_homework_policy (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false
);
insert into private.formative_homework_policy(singleton) values(true);
alter table private.formative_homework_policy enable row level security;
revoke all on private.formative_homework_policy from public,anon,authenticated;
create function private.formative_homework_enabled() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled from private.formative_homework_policy where singleton),false)
$$;
revoke all on function private.formative_homework_enabled() from public,anon,authenticated;
create or replace function public.homework_writing_status() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(private.current_role()::text in ('student','teacher','admin'),false)
   and exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password)
   and (private.formative_homework_enabled() or private.writing_homework_enabled())
$$;
create function public.homework_formative_writing_status() returns boolean language sql stable security definer set search_path='' as $$
 select private.formative_homework_enabled() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password and p.role::text in ('student','teacher','admin'))
$$;
revoke all on function public.homework_formative_writing_status() from public,anon;
grant execute on function public.homework_formative_writing_status() to authenticated;
-- Preserve canonical writing/feedback table; assignment identity cannot be set by direct student inserts.
alter table public.student_writing_submissions
 add column homework_assignment_id uuid references public.homework_assignments(id),
 add column homework_class_id uuid references public.classes(id),
 add constraint formative_homework_identity_pair check((homework_assignment_id is null)=(homework_class_id is null));
create unique index formative_homework_one_submission_idx on public.student_writing_submissions(homework_assignment_id,student_id) where homework_assignment_id is not null;
-- Narrow existing read policy for assigned work to the original class as well as existing student access.
alter policy writing_scoped_read on public.student_writing_submissions using (
 ((select private.current_role())='student' and student_id=(select auth.uid()))
 or ((select private.current_role())='admin')
 or ((select private.current_role())='teacher' and private.teacher_can_access_student(student_id)
     and (homework_class_id is null or private.teacher_has_class(homework_class_id)))
);
create or replace function public.homework_publish_writing(p_request uuid,p_class uuid,p_title text,p_instructions text,
 p_app text,p_task text,p_task_id text,p_task_version integer,p_due timestamptz,p_students uuid[] default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); old public.homework_assignments%rowtype; new_id uuid; n integer;
begin
 if not (private.formative_homework_enabled() or private.writing_homework_enabled()) or not exists(select 1 from public.profiles p where p.id=actor and p.active and not p.must_change_password and p.role::text in ('teacher','admin')) then raise exception 'WRITING_HOMEWORK_DISABLED' using errcode='42501'; end if;
 if not private.homework_can_manage(p_class,actor) or not exists(select 1 from public.classes where id=p_class and active) then
  raise exception 'Class is unavailable' using errcode='42501';
 end if;
 if p_request is null or p_title is null or length(btrim(p_title)) not between 1 and 120
 or p_app is null or p_app not in ('email_writing','review_writing','essay_writing')
 or p_task is null or (length(btrim(p_task))<10 or length(p_task)>12000)
 or p_task_id is null or p_task_id !~ '^[a-z0-9][a-z0-9_-]{0,79}$' or p_task_version is null or p_task_version<1
 or p_due is null or coalesce(length(p_instructions),0)>4000 then raise exception 'INVALID_WRITING_HOMEWORK'; end if;
 perform pg_advisory_xact_lock(hashtextextended('homework:'||actor::text||':'||p_request::text,0));
 select * into old from public.homework_assignments where owner_id=actor and request_id=p_request;
 if found then
  if old.module<>'writing' or old.class_id is distinct from p_class or old.title is distinct from btrim(p_title)
   or old.instructions is distinct from coalesce(p_instructions,'') or old.writing_app is distinct from p_app
   or old.writing_task is distinct from p_task or old.writing_task_id is distinct from p_task_id
   or old.writing_task_version is distinct from p_task_version or old.due_at is distinct from p_due
   or (p_students is not null and (array_position(p_students,null) is not null or
     (select count(distinct s) from unnest(p_students) s) <> (select count(*) from public.homework_recipients where assignment_id=old.id)
     or exists(select 1 from unnest(p_students) s where not exists(select 1 from public.homework_recipients r where r.assignment_id=old.id and r.student_id=s))))
   then raise exception 'WRITING_HOMEWORK_REQUEST_CONFLICT'; end if;
  return old.id;
 end if;
 if p_due<=clock_timestamp() then raise exception 'INVALID_WRITING_HOMEWORK'; end if;
 insert into public.homework_assignments(request_id,class_id,owner_id,module,title,instructions,writing_app,writing_task,writing_task_id,writing_task_version,assigned_at,due_at)
 values(p_request,p_class,actor,'writing',btrim(p_title),coalesce(p_instructions,''),p_app,p_task,p_task_id,p_task_version,clock_timestamp(),p_due)
 returning id into new_id;
 n:=private.homework_add_recipients(new_id,p_class,p_students);
 insert into public.homework_audit(assignment_id,actor_id,action,detail) values(new_id,actor,'publish',jsonb_build_object('recipients',n,'module','writing'));
 return new_id;
end $$;

-- No client-supplied student, class, task, version, AI or marks.
create function public.homework_submit_formative_writing(p_assignment uuid,p_response text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); a public.homework_assignments%rowtype; old public.student_writing_submissions%rowtype; sid uuid;
begin
 if not private.formative_homework_enabled() or not exists(select 1 from public.profiles p where p.id=actor and p.active and not p.must_change_password and p.role::text='student') then
  raise exception 'WRITING_HOMEWORK_DISABLED_OR_UNAUTHORISED' using errcode='42501';
 end if;
 if p_assignment is null or p_response is null or length(btrim(p_response))<1 or length(p_response)>30000 then raise exception 'INVALID_WRITING_SUBMISSION'; end if;
 -- Serialize with homework management and concurrent submission retries.
 select * into a from public.homework_assignments where id=p_assignment and module='writing' for update;
 if not found or not exists(select 1 from public.homework_recipients r where r.assignment_id=p_assignment and r.student_id=actor) then
  raise exception 'Assignment is unavailable' using errcode='42501';
 end if;
 select * into old from public.student_writing_submissions where homework_assignment_id=p_assignment and student_id=actor;
 if found then
  if old.response is distinct from p_response then raise exception 'WRITING_ALREADY_SUBMITTED'; end if;
  return old.id;
 end if;
 if a.archived_at is not null or a.cancelled_at is not null or a.assigned_at>clock_timestamp()
 or not exists(select 1 from public.homework_recipients r
  join public.student_class_memberships m on m.id=r.membership_id and m.student_id=r.student_id and m.class_id=a.class_id
  join public.classes c on c.id=m.class_id and c.active
  where r.assignment_id=p_assignment and r.student_id=actor and m.ended_at is null and m.started_at<=clock_timestamp())
 then raise exception 'Assignment is unavailable' using errcode='42501'; end if;
 if exists(select 1 from public.writing_exam_attempts x where x.student_id=actor and x.app_key=a.writing_app and x.submitted_at is null and x.deadline_at>now()) then raise exception 'WRITING_EXAM_ACTIVE'; end if;
 insert into public.student_writing_submissions(student_id,app_key,task,response,task_id,task_version,submission_type,homework_assignment_id,homework_class_id,submitted_at)
 values(actor,a.writing_app,a.writing_task,p_response,a.writing_task_id,a.writing_task_version,'practice',a.id,a.class_id,clock_timestamp()) returning id into sid;
 return sid;
end $$;
revoke all on function public.homework_submit_formative_writing(uuid,text) from public,anon;
grant execute on function public.homework_submit_formative_writing(uuid,text) to authenticated;
create or replace function private.homework_assignment_progress(p_module text,p_assignment uuid,p_student uuid,p_unit integer,p_pathway text,p_target integer,p_start timestamptz,p_end timestamptz)
returns table(mission_count integer,completed_at timestamptz) language plpgsql stable set search_path='' as $$
declare first_submission timestamptz;
begin
 if p_module='vocabulary' then
  return query select v.mission_count,v.completed_at from private.homework_vocabulary_progress(p_assignment,p_student,p_unit,p_pathway,p_target,p_start,p_end) v;
 elsif p_module='writing' then
  select min(s.submitted_at) into first_submission
   from private.writing_retained_versions v join public.student_writing_submissions s on s.id=v.submission_id and s.student_id=v.student_id
   join public.homework_assignments a on a.id=v.assignment_id and a.module='writing' and a.class_id=v.class_id
   where v.assignment_id=p_assignment and v.student_id=p_student and s.app_key=a.writing_app and s.task_id=a.writing_task_id
     and s.task_version=a.writing_task_version and s.task=a.writing_task and s.submitted_at>=p_start and s.submitted_at<=p_end;
  select least(first_submission,min(s.submitted_at)) into first_submission
   from public.student_writing_submissions s join public.homework_assignments a on a.id=s.homework_assignment_id
   where a.id=p_assignment and a.module='writing' and s.student_id=p_student and s.homework_class_id=a.class_id
     and s.app_key=a.writing_app and s.task_id=a.writing_task_id and s.task_version=a.writing_task_version and s.task=a.writing_task
     and s.submitted_at>=p_start and s.submitted_at<=p_end;
  return query select case when first_submission is null then 0 else 1 end,first_submission;
 else
  raise exception 'Unsupported homework module';
 end if;
end $$;

CREATE OR REPLACE FUNCTION public.pending_writing_for_staff(p_submission_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(submission_id uuid, student_id uuid, class_id uuid, class_name text, display_name text, app_key text, submitted_at timestamp with time zone, word_count integer, draft_saved boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select s.id,s.student_id,m.class_id,m.class_name,p.display_name,s.app_key,s.submitted_at,
   (select count(*)::integer from regexp_matches(s.response, '[[:alnum:]]+([''’\-][[:alnum:]]+)*', 'g')),
   f.submission_id is not null
 from public.student_writing_submissions s
 join public.profiles p on p.id=s.student_id and p.active and p.role='student'
 join lateral (
   select c.id class_id,c.class_name
   from public.student_class_memberships m
   join public.classes c on c.id=m.class_id and c.active
   where m.student_id=s.student_id and (s.homework_class_id is null or m.class_id=s.homework_class_id) and m.ended_at is null and m.started_at<=now()
   order by m.started_at desc,c.id limit 1
 ) m on true
 left join public.writing_formative_feedback f on f.submission_id=s.id
 where exists(select 1 from public.profiles actor where actor.id=(select auth.uid())
   and actor.active and not actor.must_change_password and actor.role in ('teacher','admin'))
   and (p_submission_id is null or s.id=p_submission_id)
   and f.released is distinct from true
 order by s.submitted_at desc,s.id;
$function$
;

-- Read marking state independently from completion; never disclose draft content.
create function public.homework_formative_writing_results(p_assignment uuid)
returns table(student_id uuid,submission_id uuid,marking_status text) language sql stable security definer set search_path='' as $$
 select s.student_id,s.id,case when f.released then 'released'
   when f.submission_id is not null and private.current_role()::text in ('teacher','admin') then 'draft'
   else 'awaiting' end
 from public.student_writing_submissions s
 join public.homework_assignments a on a.id=s.homework_assignment_id and a.class_id=s.homework_class_id
 left join public.writing_formative_feedback f on f.submission_id=s.id
 where a.id=p_assignment and a.module='writing'
 and exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password)
 and ((private.current_role()::text='student' and s.student_id=auth.uid())
   or (private.current_role()::text='admin')
   or (private.current_role()::text='teacher' and private.homework_can_manage(a.class_id,a.owner_id)
       and private.teacher_can_access_student(s.student_id)))
$$;
revoke all on function public.homework_formative_writing_results(uuid) from public,anon;
grant execute on function public.homework_formative_writing_results(uuid) to authenticated;
commit;
