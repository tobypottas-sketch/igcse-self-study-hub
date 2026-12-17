-- Use only after writing-retention-db.sql in a disposable test PostgreSQL database.
alter table public.profiles add column school_email text;
alter table public.homework_assignments
 add column request_id uuid not null, add column class_id uuid not null references public.classes(id),
 add column owner_id uuid references public.profiles(id), add column module text not null default 'vocabulary',
 add column title text not null, add column instructions text not null default '',
 add column unit_number integer not null check(unit_number between 1 and 20),
 add column pathway_id text not null check(pathway_id in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')),
 add column mission_target integer not null check(mission_target between 1 and 100),
 add column assigned_at timestamptz not null default now(), add column due_at timestamptz not null,
 add column cancelled_at timestamptz, add column archived_at timestamptz,
 add constraint homework_assignments_module_check check(module='vocabulary'),
 add unique(owner_id,request_id), add check(due_at>assigned_at);
alter table public.homework_assignments alter column id set default gen_random_uuid();
create table public.homework_recipients(assignment_id uuid references public.homework_assignments(id),student_id uuid references public.profiles(id),membership_id uuid references public.student_class_memberships(id),added_at timestamptz not null default now(),primary key(assignment_id,student_id));
create table public.homework_audit(assignment_id uuid,actor_id uuid,action text,detail jsonb);
create table private.homework_archive_snapshots(assignment_id uuid primary key,archived_at timestamptz,summary jsonb,students jsonb);
create table private.homework_deletion_receipts(assignment_id uuid,actor_id uuid);
create table public.homework_revision_missions(mission_id uuid,assignment_id uuid,student_id uuid,unit_number integer,pathway_id text,target_ids text[],started_at timestamptz);
create function private."current_role"() returns text language sql stable security definer set search_path='' as $$ select role from public.profiles where id=auth.uid() and active $$;
create function private.teacher_has_class(p_class uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.teacher_classes where teacher_id=auth.uid() and class_id=p_class) $$;
CREATE OR REPLACE FUNCTION private.homework_can_manage(p_class uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(private.current_role() = 'admin'
    or (p_owner = auth.uid() and private.teacher_has_class(p_class)), false)
$function$;
-- Exact deployed vocabulary evidence calculations, using synthetic table definitions. Full migration-chain verification remains mandatory.
-- Relevant synthetic tables for the exact deployed vocabulary progress functions.
create table public.vocabulary_missions(mission_id uuid,student_id uuid,unit_number integer,mission_kind text,pathway_id text,pathway_stage text,completed_at timestamptz,set_number integer);
create table public.vocabulary_mission_starts(mission_id uuid,student_id uuid,status text,unit_number integer,mission_kind text,pathway_id text,pathway_stage text);
create table public.vocabulary_adaptive_completions(challenge_id uuid,student_id uuid,unit_number integer,pathway_id text,classification text,verified_at timestamptz);
create table private.homework_revision_cutover(singleton boolean primary key,cutover_at timestamptz);
insert into private.homework_revision_cutover values(true,now()-interval '1 day');
create table public.vocabulary_set_members(unit_number integer,pathway_id text,occurrence_id uuid,set_number integer);
create table public.vocabulary_unit_occurrences(occurrence_id uuid,unit_number integer,active boolean,status text);
insert into public.vocabulary_set_members values(1,'meaning','40000000-0000-0000-0000-000000000001',1);
insert into public.vocabulary_unit_occurrences values('40000000-0000-0000-0000-000000000001',1,true,'live');
CREATE OR REPLACE FUNCTION private.homework_vocabulary_progress(p_student uuid, p_unit integer, p_pathway text, p_target integer, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(mission_count integer, completed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*)::integer, case when count(*) = p_target then max(e.completed_at) end
  from (
    select completed_at from (
      (select m.completed_at from public.vocabulary_missions m
       where m.student_id = p_student and m.unit_number = p_unit and m.mission_kind = 'pathway'
         and m.pathway_id = p_pathway and m.completed_at >= p_start and m.completed_at <= p_end
         and exists (
           select 1 from public.vocabulary_mission_starts s
           where s.mission_id = m.mission_id and s.student_id = m.student_id
             and s.status = 'completed' and s.unit_number = m.unit_number and s.mission_kind = m.mission_kind
             and s.pathway_id = m.pathway_id and s.pathway_stage = m.pathway_stage)
       order by m.completed_at limit p_target)
      union all
      (select c.verified_at from public.vocabulary_adaptive_completions c
       where c.student_id = p_student and c.unit_number = p_unit and c.pathway_id = p_pathway
         and c.classification = 'verified_accelerated' and c.verified_at >= p_start and c.verified_at <= p_end
       order by c.verified_at limit p_target)
    ) evidence
    order by completed_at limit p_target
  ) e
$function$
;
CREATE OR REPLACE FUNCTION private.homework_vocabulary_progress(p_assignment uuid, p_student uuid, p_unit integer, p_pathway text, p_target integer, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(mission_count integer, completed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with evidence as (
    select m.mission_id::text as id,m.completed_at
    from public.vocabulary_missions m
    join public.vocabulary_mission_starts s
      on s.mission_id=m.mission_id and s.student_id=m.student_id
      and s.status='completed'
    where m.student_id=p_student and m.unit_number=p_unit
      and m.mission_kind='pathway' and m.pathway_id=p_pathway
      and m.completed_at>=p_start and m.completed_at<=p_end
      and (m.set_number is not null
        or m.completed_at < (select cutover_at from private.homework_revision_cutover where singleton)
        or exists (select 1 from public.homework_revision_missions rm
          join public.homework_assignments a on a.id=rm.assignment_id
          where rm.assignment_id=p_assignment and rm.mission_id=m.mission_id and rm.student_id=p_student
            and rm.unit_number=p_unit and rm.pathway_id=p_pathway
            and a.assigned_at=p_start and rm.started_at>=p_start))
    union all
    select c.challenge_id::text,c.verified_at
    from public.vocabulary_adaptive_completions c
    where c.student_id=p_student and c.unit_number=p_unit and c.pathway_id=p_pathway
      and c.classification='verified_accelerated'
      and c.verified_at>=p_start and c.verified_at<=p_end
  ), ordered as (select completed_at from evidence group by id,completed_at order by completed_at limit p_target)
  select count(*)::integer, case when count(*)=p_target then max(completed_at) end from ordered
$function$
;
CREATE OR REPLACE FUNCTION private.homework_add_recipients(p_assignment uuid, p_class uuid, p_students uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_memberships uuid[];
  v_count integer;
begin
  select array_agg(m.id) into v_memberships
  from public.student_class_memberships m
  join public.profiles p on p.id = m.student_id and p.active and p.role = 'student'
  where m.class_id = p_class and m.ended_at is null
    and m.started_at <= statement_timestamp()
    and (p_students is null or m.student_id = any(p_students));
  if coalesce(cardinality(v_memberships), 0) = 0 or
     (p_students is not null and cardinality(v_memberships) <>
       (select count(distinct student) from unnest(p_students) as student)) or
     array_position(p_students, null) is not null then
    raise exception 'Select eligible students in this class' using errcode = '22023';
  end if;
  insert into public.homework_recipients (assignment_id, student_id, membership_id)
  select p_assignment, m.student_id, m.id
  from public.student_class_memberships m where m.id = any(v_memberships)
  on conflict (assignment_id, student_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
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
    cross join lateral private.homework_vocabulary_progress(
       a.id, r.student_id, a.unit_number, a.pathway_id, a.mission_target, a.assigned_at,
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
CREATE OR REPLACE FUNCTION public.homework_manage(p_id uuid, p_action text, p_title text DEFAULT NULL::text, p_instructions text DEFAULT NULL::text, p_due timestamp with time zone DEFAULT NULL::timestamp with time zone, p_students uuid[] DEFAULT NULL::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_assignment public.homework_assignments;
  v_detail jsonb := '{}';
  v_snapshot jsonb;
begin
  select * into v_assignment from public.homework_assignments where id = p_id
    and private.homework_can_manage(class_id, owner_id) for update;
  if not found then
    raise exception 'Assignment is unavailable' using errcode = '42501';
  end if;
  if v_assignment.archived_at is not null then
    if p_action = 'archive' then return; end if;
    raise exception 'Assignment is archived' using errcode = '22023';
  end if;
  case p_action
    when 'edit' then
      if v_assignment.cancelled_at is not null or p_due < v_assignment.due_at then
        raise exception 'Only deadline extensions are allowed on published assignments' using errcode = '22023';
      end if;
      v_detail := jsonb_build_object('previous_title', v_assignment.title,
        'previous_instructions', v_assignment.instructions, 'previous_due_at', v_assignment.due_at);
      update public.homework_assignments
      set title = coalesce(btrim(p_title), title), instructions = coalesce(p_instructions, instructions),
          due_at = coalesce(p_due, due_at)
      where id = p_id;
    when 'cancel' then
      if v_assignment.cancelled_at is not null then return; end if;
      update public.homework_assignments set cancelled_at = clock_timestamp() where id = p_id;
    when 'archive' then
      -- Capture live eligibility before marking closed; existing legacy archives are untouched.
      v_snapshot := public.homework_read(p_id)->0;
      update public.homework_assignments set archived_at = clock_timestamp() where id = p_id;
      -- Capture committed student evidence within the closure transaction.
      insert into private.homework_archive_snapshots (assignment_id, archived_at, summary, students)
      select p_id, (select archived_at from public.homework_assignments where id = p_id),
             v_snapshot -> 'summary', v_snapshot -> 'students'
      where v_snapshot is not null
      on conflict (assignment_id) do nothing;
      if not found then
        raise exception 'Could not preserve final homework results' using errcode = 'P0001';
      end if;
    when 'add_recipients' then
      if v_assignment.cancelled_at is not null or v_assignment.due_at <= statement_timestamp() or p_students is null
        or not exists (select 1 from public.classes where id = v_assignment.class_id and active) then
        raise exception 'Select students for an active assignment' using errcode = '22023';
      end if;
      v_detail := jsonb_build_object('recipients',
        private.homework_add_recipients(p_id, v_assignment.class_id, p_students));
    else
      raise exception 'Unknown assignment action' using errcode = '22023';
  end case;
  insert into public.homework_audit (assignment_id, actor_id, action, detail)
  values (p_id, auth.uid(), p_action, v_detail);
end
$function$;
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
  if v_assignment.archived_at is null and v_assignment.cancelled_at is null then
    raise exception 'Archive or cancel the assignment before deleting it' using errcode = '22023';
  end if;
  insert into private.homework_deletion_receipts (assignment_id, actor_id) values (p_id, auth.uid());
  delete from public.homework_audit where assignment_id = p_id;
  delete from public.homework_recipients where assignment_id = p_id;
  delete from public.homework_assignments where id = p_id;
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
  if v_assignment.id is null or v_recipient.assignment_id is null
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
revoke all on function public.homework_read(uuid,uuid,boolean),public.homework_manage(uuid,text,text,text,timestamptz,uuid[]),public.homework_delete(uuid),public.homework_start_revision(uuid,boolean),public.homework_publish(uuid,uuid,text,text,integer,text,integer,timestamptz,uuid[]) from public,anon;
grant execute on function public.homework_read(uuid,uuid,boolean),public.homework_manage(uuid,text,text,text,timestamptz,uuid[]),public.homework_delete(uuid),public.homework_start_revision(uuid,boolean),public.homework_publish(uuid,uuid,text,text,integer,text,integer,timestamptz,uuid[]) to authenticated;

-- Test the actual notification dispatch query using synthetic tables only.
create role service_role;
create table private.student_notification_receipts(student_id uuid,notification_key text,read_at timestamptz,primary key(student_id,notification_key));
-- Both exact vocabulary progress overloads were installed above.
