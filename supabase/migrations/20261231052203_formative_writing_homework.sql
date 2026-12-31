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
-- When an archive holds the assignment lock, use the actual read time for writing only.
-- The archived snapshot must include any submission committed while closure waited.
CREATE OR REPLACE FUNCTION public.homework_read(p_assignment uuid DEFAULT NULL::uuid, p_class uuid DEFAULT NULL::uuid, p_count_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with actor as (
    select auth.uid() as id, private.current_role() as role
  ), assignments as materialized (
    select a.*, c.class_name, c.active as class_active, actor.id as actor_id, actor.role as actor_role
    from actor cross join public.homework_assignments a
    join public.classes c on c.id = a.class_id
    where (p_assignment is null or a.id = p_assignment)
      and (p_class is null or a.class_id = p_class)
      and case when actor.role = 'student' then
        exists (
          select 1 from public.homework_recipients r where r.student_id = actor.id and r.assignment_id = a.id)
      else not p_count_only and private.homework_can_manage(a.class_id, a.owner_id) end
      and (not p_count_only or (a.archived_at is null and a.cancelled_at is null and c.active is true and exists (
        select 1 from public.homework_recipients r
        join public.student_class_memberships m on m.id = r.membership_id
        join public.profiles p on p.id = r.student_id and p.active is true and p.role = 'student'
        where r.assignment_id = a.id and r.student_id = actor.id and m.ended_at is null and m.class_id = a.class_id and m.student_id = r.student_id)))
  ), progress as (
    select a.id, r.student_id, p.display_name, p.active,
      (a.archived_at is null and a.cancelled_at is null) as live_scope,
      (p.active is true and p.role = 'student' and a.class_active is true and m.id is not null and m.ended_at is null and m.class_id = a.class_id and m.student_id = r.student_id) as current_eligible,
      case when a.actor_role <> 'student' then
        regexp_replace(substring(p.school_email from '^([0-9]+)@'), '^0+([0-9])', '\1')
      end as student_number,
      case when m.id is null then a.assigned_at else m.ended_at end as transferred_at, e.mission_count, e.completed_at,
      case
        when e.completed_at <= a.due_at then 'completed'
        when e.completed_at > a.due_at then 'completed_late'
        when least(statement_timestamp(), a.cancelled_at, a.archived_at) > a.due_at then 'overdue'
        when e.mission_count > 0 or exists (select 1 from private.homework_target_rounds tr where tr.assignment_id=a.id and tr.student_id=r.student_id and tr.started_at<=least(statement_timestamp(),a.cancelled_at,a.archived_at,m.ended_at)) then 'in_progress'
        else 'not_started'
      end as status
    from assignments a
    join public.homework_recipients r on r.assignment_id = a.id
      and (a.actor_role <> 'student' or r.student_id = a.actor_id)
    join public.profiles p on p.id = r.student_id
    left join public.student_class_memberships m on m.id = r.membership_id
    cross join lateral private.homework_assignment_progress(
       a.module, a.id, r.student_id, a.unit_number, a.pathway_id, a.mission_target, a.assigned_at,
      least(case when a.module='writing' then clock_timestamp() else statement_timestamp() end, a.cancelled_at, a.archived_at,
        case when m.id is null then a.assigned_at - interval '1 microsecond' else m.ended_at - interval '1 microsecond' end)
    ) e
  ), totals as (
    select id, bool_or(live_scope) as live_scope,
      count(*) as originally_assigned,
      count(*) filter (where not current_eligible) as excluded,
      count(*) filter (where not current_eligible and transferred_at is not null) as transferred,
      count(*) filter (where not current_eligible and transferred_at is null and active is not true) as inactive,
      count(*) filter (where not live_scope or current_eligible) as assigned,
      count(*) filter (where (not live_scope or current_eligible) and status = 'completed') as completed,
      count(*) filter (where (not live_scope or current_eligible) and status = 'completed_late') as completed_late,
      count(*) filter (where (not live_scope or current_eligible) and status = 'in_progress') as in_progress,
      count(*) filter (where (not live_scope or current_eligible) and status = 'not_started') as not_started,
      count(*) filter (where (not live_scope or current_eligible) and status = 'overdue') as overdue,
      jsonb_agg(case when live_scope then to_jsonb(progress) - 'id' - 'live_scope' else to_jsonb(progress) - 'id' - 'live_scope' - 'current_eligible' end order by display_name, student_id)
        filter (where p_assignment is not null or exists (select 1 from actor where role = 'student')) as students
    from progress group by id
  )
  select case when p_count_only then to_jsonb(coalesce(sum(t.in_progress + t.not_started + t.overdue), 0))
    else coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'class_id', a.class_id, 'class_name', a.class_name, 'module', a.module,
      'title', a.title, 'instructions', a.instructions, 'unit_number', a.unit_number,
      'pathway_id', a.pathway_id, 'mission_target', a.mission_target, 'assigned_at', a.assigned_at,
       'target_count',coalesce((select jsonb_array_length(i.context->'targets') from public.learning_interventions i where i.homework_assignment_id=a.id and i.context->>'targetScope'='exact-targets'),0),
      'writing_app', a.writing_app, 'writing_task', a.writing_task, 'writing_task_id', a.writing_task_id, 'writing_task_version', a.writing_task_version,
      'due_at', a.due_at, 'cancelled_at', a.cancelled_at, 'archived_at', a.archived_at,
      'summary', coalesce(s.summary,
        case when t.live_scope then to_jsonb(t) - 'id' - 'students' - 'live_scope'
             else to_jsonb(t) - 'id' - 'students' - 'live_scope' - 'originally_assigned' - 'excluded' - 'transferred' - 'inactive' end,
        jsonb_build_object('assigned',0,'completed',0,'completed_late',0,'in_progress',0,'not_started',0,'overdue',0)),
      'students', case when s.assignment_id is null then case when p_assignment is not null or a.actor_role = 'student' then coalesce(t.students,'[]'::jsonb) else t.students end
        when a.actor_role = 'student' then (
          select coalesce(jsonb_agg(entry.value), '[]'::jsonb)
          from jsonb_array_elements(s.students) entry(value)
          where entry.value ->> 'student_id' = a.actor_id::text
        )
        else s.students end
    ) order by a.due_at, a.id), '[]'::jsonb) end
  from assignments a left join totals t on t.id = a.id
  left join private.homework_archive_snapshots s on s.assignment_id = a.id
$function$;
commit;
