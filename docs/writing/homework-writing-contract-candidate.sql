-- CANDIDATE ONLY. Do not apply before isolated DB and complete UI acceptance.
-- Compatible with vocabulary assignments; no existing records changed or deleted.
-- Genuine writing and writing homework remain disabled. No activation in this migration.
begin;
alter table private.writing_retention_policy add column homework_enabled boolean not null default false;
alter table private.writing_retention_policy add constraint writing_homework_requires_retention check(not homework_enabled or enabled);
-- Preserve the existing emergency retention kill switch: turning it off resets homework too.
-- Re-enabling retention later cannot silently re-enable writing homework.
create function private.writing_homework_reset_on_retention_disable() returns trigger language plpgsql set search_path='' as $$
begin
 if not new.enabled then new.homework_enabled:=false; end if;
 return new;
end $$;
revoke all on function private.writing_homework_reset_on_retention_disable() from public,anon,authenticated;
create trigger writing_homework_retention_kill_switch before update of enabled on private.writing_retention_policy
for each row execute function private.writing_homework_reset_on_retention_disable();
create function private.writing_homework_enabled() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled and homework_enabled from private.writing_retention_policy where singleton),false)
$$;
revoke all on function private.writing_homework_enabled() from public,anon,authenticated;
create function public.homework_writing_status() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(private.current_role()::text in ('student','teacher','admin'),false) and private.writing_homework_enabled()
$$;
revoke all on function public.homework_writing_status() from public,anon;
grant execute on function public.homework_writing_status() to authenticated;

alter table public.homework_assignments
 add column writing_app text,
 add column writing_task text,
 add column writing_task_id text,
 add column writing_task_version integer,
 alter column unit_number drop not null,
 alter column pathway_id drop not null,
 alter column mission_target drop not null,
 drop constraint homework_assignments_module_check;
alter table public.homework_assignments add constraint homework_assignment_module_payload_check check(
 (module='vocabulary' and unit_number is not null and pathway_id is not null and mission_target is not null
  and writing_app is null and writing_task is null and writing_task_id is null and writing_task_version is null)
 or (module='writing' and unit_number is null and pathway_id is null and mission_target is null
  and writing_app is not null and writing_app in ('email_writing','review_writing','essay_writing')
  and writing_task is not null and length(btrim(writing_task))>=10 and length(writing_task)<=12000
  and writing_task_id is not null and writing_task_id ~ '^[a-z0-9][a-z0-9_-]{0,79}$'
  and writing_task_version is not null and writing_task_version>=1)
);
create index writing_retained_assignment_student_idx on private.writing_retained_versions(assignment_id,student_id,submission_id) where assignment_id is not null;

create function public.homework_publish_writing(p_request uuid,p_class uuid,p_title text,p_instructions text,
 p_app text,p_task text,p_task_id text,p_task_version integer,p_due timestamptz,p_students uuid[] default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('staff'); old public.homework_assignments%rowtype; new_id uuid; n integer;
begin
 if not private.writing_homework_enabled() then raise exception 'WRITING_HOMEWORK_DISABLED' using errcode='42501'; end if;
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
revoke all on function public.homework_publish_writing(uuid,uuid,text,text,text,text,text,integer,timestamptz,uuid[]) from public,anon;
grant execute on function public.homework_publish_writing(uuid,uuid,text,text,text,text,text,integer,timestamptz,uuid[]) to authenticated;

-- Preserve existing vocabulary calculation, use only exact durable assignment linkage for writing.
-- One or more versions complete one writing assignment; no marks required; never count prompt matches.
create function private.homework_assignment_progress(p_module text,p_assignment uuid,p_student uuid,p_unit integer,p_pathway text,p_target integer,p_start timestamptz,p_end timestamptz)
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
  return query select case when first_submission is null then 0 else 1 end,first_submission;
 else
  raise exception 'Unsupported homework module';
 end if;
end $$;
revoke all on function private.homework_assignment_progress(text,uuid,uuid,integer,text,integer,timestamptz,timestamptz) from public,anon,authenticated;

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
        when e.mission_count > 0 then 'in_progress'
        else 'not_started'
      end as status
    from assignments a
    join public.homework_recipients r on r.assignment_id = a.id
      and (a.actor_role <> 'student' or r.student_id = a.actor_id)
    join public.profiles p on p.id = r.student_id
    left join public.student_class_memberships m on m.id = r.membership_id
    cross join lateral private.homework_assignment_progress(
       a.module, a.id, r.student_id, a.unit_number, a.pathway_id, a.mission_target, a.assigned_at,
      least(statement_timestamp(), a.cancelled_at, a.archived_at,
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

CREATE OR REPLACE FUNCTION public.homework_publish(p_request uuid, p_class uuid, p_title text, p_instructions text, p_unit integer, p_pathway text, p_target integer, p_due timestamp with time zone, p_students uuid[] DEFAULT NULL::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
  v_count integer;
begin
  if not private.homework_can_manage(p_class, v_actor) or not exists (
    select 1 from public.classes where id = p_class and active
  ) then
    raise exception 'Class is unavailable' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('homework:' || v_actor::text || ':' || p_request::text, 0));
  select id into v_id from public.homework_assignments where owner_id = v_actor and request_id = p_request;
  if found then
    if not exists (select 1 from public.homework_assignments where id = v_id and module = 'vocabulary') then
      raise exception 'Homework request belongs to a different module' using errcode = '22023';
    end if;
    return v_id;
  end if;
  if not exists (
    select 1 from public.vocabulary_set_members m
    join public.vocabulary_unit_occurrences o on o.occurrence_id = m.occurrence_id and o.unit_number = m.unit_number
    where m.unit_number = p_unit and m.pathway_id = p_pathway and o.active and o.status = 'live'
  ) then
    raise exception 'Unit and pathway are unavailable' using errcode = '22023';
  end if;
  insert into public.homework_assignments
    (request_id, class_id, owner_id, title, instructions, unit_number, pathway_id, mission_target, assigned_at, due_at)
  values
    (p_request, p_class, v_actor, btrim(p_title), coalesce(p_instructions, ''), p_unit, p_pathway,
     p_target, clock_timestamp(), p_due)
  returning id into v_id;
  v_count := private.homework_add_recipients(v_id, p_class, p_students);
  insert into public.homework_audit (assignment_id, actor_id, action, detail)
  values (v_id, v_actor, 'publish', jsonb_build_object('recipients', v_count));
  return v_id;
end
$function$;

CREATE OR REPLACE FUNCTION public.homework_start_revision(p_assignment uuid, p_new boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_student uuid := auth.uid();
  v_assignment public.homework_assignments;
  v_recipient public.homework_recipients;
  v_total integer;
  v_mastered integer;
  v_set integer;
  v_mission jsonb;
  v_id uuid;
  v_existing public.homework_revision_missions;
  v_targets text[];
  v_count integer;
begin
  if v_student is null then raise exception 'Sign in to practise homework' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('homework_revision:' || v_student::text, 0));
  select * into v_assignment from public.homework_assignments where id=p_assignment;
  select * into v_recipient from public.homework_recipients
    where assignment_id=p_assignment and student_id=v_student;
  if v_assignment.id is null or v_assignment.module <> 'vocabulary' or v_recipient.assignment_id is null
    or v_assignment.cancelled_at is not null or v_assignment.archived_at is not null
    or v_assignment.assigned_at > statement_timestamp()
    or exists (
      select 1 from public.student_class_memberships cm
      where cm.id=v_recipient.membership_id and cm.ended_at is not null
    ) then
    raise exception 'Homework assignment is not available' using errcode='42501';
  end if;
  -- Share the exact idempotent evidence calculation with homework_read.
  select mission_count into v_count
  from private.homework_vocabulary_progress(p_assignment,v_student,
    v_assignment.unit_number,v_assignment.pathway_id,v_assignment.mission_target,
    v_assignment.assigned_at,statement_timestamp());
  if v_count >= v_assignment.mission_target then
    raise exception 'This homework is already complete' using errcode='22023';
  end if;
  select count(*) into v_total from (
    select set_number from public.vocabulary_set_members
    where unit_number=v_assignment.unit_number and pathway_id=v_assignment.pathway_id
    group by set_number having count(*)=10 and count(distinct occurrence_id)=10
  ) sets;
  if v_total = 0 then raise exception 'No published revision Sets exist' using errcode='22023'; end if;
  select count(*) into v_mastered from (
    select m.set_number from public.vocabulary_set_members m
    where m.unit_number=v_assignment.unit_number and m.pathway_id=v_assignment.pathway_id
    group by m.set_number having count(*)=10 and count(distinct m.occurrence_id)=10
      and (
        exists (select 1 from public.vocabulary_pathway_sets s
          where s.student_id=v_student and s.unit_number=v_assignment.unit_number
            and s.pathway_id=v_assignment.pathway_id and s.set_number=m.set_number
            and s.status='maintain')
        or exists (select 1 from public.vocabulary_adaptive_completions c
          where c.student_id=v_student and c.unit_number=v_assignment.unit_number
            and c.pathway_id=v_assignment.pathway_id and c.set_number=m.set_number
            and c.classification='verified_accelerated'
            and private.vocabulary_adaptive_membership_is_current(c.challenge_id))
      )
  ) mastered;
  if v_mastered <> v_total then
    raise exception 'Continue standard pathway missions before revision' using errcode='22023';
  end if;
  select rm.* into v_existing from public.homework_revision_missions rm
    join public.vocabulary_mission_starts s on s.mission_id=rm.mission_id
    where rm.assignment_id=p_assignment and rm.student_id=v_student and s.status='open'
    order by rm.started_at desc limit 1;
  if v_existing.mission_id is not null and not coalesce(p_new,false) then
    v_targets := v_existing.target_ids;
    v_mission := public.start_vocabulary_mission(v_assignment.unit_number,'pathway',
      v_assignment.pathway_id,'mastery','stage',false,false,null);
    if (v_mission->>'mission_id')::uuid <> v_existing.mission_id then
      raise exception 'Revision session changed; try again' using errcode='40001';
    end if;
  else
    -- Rotate through published Sets: the scope remains the assigned pathway.
    select set_number into v_set from (
      select set_number, row_number() over (order by set_number) as number
      from (select set_number from public.vocabulary_set_members
        where unit_number=v_assignment.unit_number and pathway_id=v_assignment.pathway_id
        group by set_number having count(*)=10 and count(distinct occurrence_id)=10) valid
    ) numbered
    where number=1+((select count(*) from public.homework_revision_missions
      where assignment_id=p_assignment and student_id=v_student) % v_total);
    select array_agg(occurrence_id order by position) into v_targets
    from public.vocabulary_set_members
    where unit_number=v_assignment.unit_number and pathway_id=v_assignment.pathway_id
      and set_number=v_set;
    if array_length(v_targets,1) <> 10 then
      raise exception 'Revision Set is not ready' using errcode='22023';
    end if;
    v_mission := public.start_vocabulary_mission(v_assignment.unit_number,'pathway',
      v_assignment.pathway_id,'mastery','stage',true,false,null);
    v_id := (v_mission->>'mission_id')::uuid;
    insert into public.homework_revision_missions
      (mission_id,assignment_id,student_id,unit_number,pathway_id,target_ids)
    values (v_id,p_assignment,v_student,v_assignment.unit_number,v_assignment.pathway_id,v_targets);
  end if;
  return v_mission || jsonb_build_object('target_ids',to_jsonb(v_targets),
    'assignment_id',p_assignment,'revision',true);
end $function$;

CREATE OR REPLACE FUNCTION public.homework_delete(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_assignment public.homework_assignments;
begin
  select * into v_assignment from public.homework_assignments
  where id = p_id and private.homework_can_manage(class_id, owner_id) for update;
  if not found then
    raise exception 'Assignment is unavailable' using errcode = '42501';
  end if;
  if v_assignment.module = 'writing' then
    raise exception 'Writing homework history must be preserved; archive instead' using errcode = '22023';
  end if;
  if v_assignment.archived_at is null and v_assignment.cancelled_at is null then
    raise exception 'Archive or cancel the assignment before deleting it' using errcode = '22023';
  end if;
  insert into private.homework_deletion_receipts (assignment_id, actor_id) values (p_id, auth.uid());
  delete from public.homework_audit where assignment_id = p_id;
  delete from public.homework_recipients where assignment_id = p_id;
  delete from public.homework_assignments where id = p_id;
end
$function$;

create or replace function public.writing_submit_version(p_request_id uuid,p_app text,p_task text,p_response text,
 p_task_id text default null,p_task_version integer default null,p_parent uuid default null,
 p_assignment uuid default null,p_receipt text default null,p_mac text default null,p_sections jsonb default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('student'); cls uuid; previous uuid; claims jsonb;
  sid uuid; existing public.student_writing_submissions%rowtype; parent_meta private.writing_retained_versions%rowtype;
begin
 if p_request_id is null or p_app not in ('email_writing','review_writing','essay_writing') or p_app is null
 or p_task is null or length(btrim(p_task))<1 or length(p_task)>12000
 or p_response is null or length(btrim(p_response))<1 or length(p_response)>30000
 or (p_task_id is null)<>(p_task_version is null) or (p_task_id is not null and p_task_id !~ '^[a-z0-9][a-z0-9_-]{0,79}$') or p_task_version<1 then raise exception 'INVALID_WRITING_SUBMISSION'; end if;
 if p_task_id is null then p_task_id:='custom_'||encode(extensions.digest(convert_to(p_task,'UTF8'),'sha256'),'hex'); p_task_version:=1; end if;
 -- Serialize retry on the exact student/request key; no global lock.
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_request_id::text,0));
 select v.submission_id into previous from private.writing_retained_versions v where v.student_id=actor and v.request_id=p_request_id;
 if previous is not null then
  select * into existing from public.student_writing_submissions where id=previous;
  if existing.app_key is distinct from p_app or existing.task is distinct from p_task or existing.response is distinct from p_response
     or existing.task_id is distinct from p_task_id or existing.task_version is distinct from p_task_version or existing.parent_submission_id is distinct from p_parent
     or (select assignment_id from private.writing_retained_versions where submission_id=previous) is distinct from p_assignment then raise exception 'WRITING_REQUEST_CONFLICT'; end if;
  return previous;
 end if;
 -- Refuse an in-progress protected writing exam; no practice submission or receipt bypass.
 if exists(select 1 from public.writing_exam_attempts a where a.student_id=actor and a.app_key=p_app and a.submitted_at is null and a.deadline_at>now()) then raise exception 'WRITING_EXAM_ACTIVE'; end if;
 if p_assignment is null then
  select m.class_id into cls from public.student_class_memberships m join public.classes c on c.id=m.class_id and c.active
   where m.student_id=actor and m.ended_at is null order by m.started_at desc,m.id desc limit 1;
 else
  if not private.writing_homework_enabled() then raise exception 'WRITING_ASSIGNMENT_NOT_SUPPORTED'; end if;
  -- The same lock as homework_manage serialises submission and archive/cancel.
  select a.class_id into cls from public.homework_assignments a
   join public.classes c on c.id=a.class_id and c.active
   join public.homework_recipients r on r.assignment_id=a.id and r.student_id=actor
   join public.student_class_memberships m on m.id=r.membership_id and m.student_id=actor and m.class_id=a.class_id
   where a.id=p_assignment and a.module='writing' and a.writing_app=p_app
     and a.writing_task=p_task and a.writing_task_id=p_task_id and a.writing_task_version=p_task_version
     and a.assigned_at<=statement_timestamp() and a.archived_at is null and a.cancelled_at is null
     and m.started_at<=statement_timestamp() and m.ended_at is null
   for share of a, m, c;
 end if;
 if cls is null then raise exception 'WRITING_ACCESS_DENIED' using errcode='42501'; end if;
 if p_parent is not null then
  select * into parent_meta from private.writing_retained_versions where submission_id=p_parent and student_id=actor;
  if not found or parent_meta.assignment_id is distinct from p_assignment or not exists(select 1 from public.student_writing_submissions s
     where s.id=p_parent and s.app_key=p_app and s.task=p_task and s.task_id is not distinct from p_task_id and s.task_version is not distinct from p_task_version)
    then raise exception 'INVALID_WRITING_PARENT'; end if;
 end if;
 claims:=private.writing_verify_receipt(actor,p_app,p_task,private.writing_section_text(p_app,p_sections,p_response),p_receipt,p_mac);
 insert into public.student_writing_submissions(student_id,app_key,task,response,task_id,task_version,parent_submission_id,submission_type)
 values(actor,p_app,p_task,p_response,p_task_id,p_task_version,p_parent,case when p_parent is null then 'practice' else 'revision' end) returning id into sid;
 insert into private.writing_retained_versions(submission_id,student_id,class_id,request_id,assignment_id,assessment_status,ai_content,ai_language,ai_feedback,ai_provenance,condition)
 values(sid,actor,cls,p_request_id,p_assignment,coalesce(claims->>'status','unassessed'),
 case when claims->>'status'='assessed' then (claims->'feedback'->'scores'->>'content')::integer end,
 case when claims->>'status'='assessed' then (claims->'feedback'->'scores'->>'language')::integer end,
 claims->'feedback',claims-'feedback'-'studentId'-'taskDigest'-'responseDigest',
 case when claims is null then 'practice_unknown' else 'assisted' end);
 insert into private.writing_submission_events(submission_id,teacher_id)
 select sid,tc.teacher_id from public.teacher_classes tc join public.profiles p on p.id=tc.teacher_id and p.active and not p.must_change_password and p.role::text='teacher'
 where tc.class_id=cls on conflict do nothing;
 return sid;
end $$;
commit;
