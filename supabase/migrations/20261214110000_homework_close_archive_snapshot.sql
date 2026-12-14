-- Homework closure: point-in-time results for new archives only; no legacy backfill.
create table if not exists private.homework_archive_snapshots (
 assignment_id uuid primary key references public.homework_assignments(id) on delete cascade,
 archived_at timestamptz not null,
 summary jsonb not null,
 students jsonb not null,
 constraint homework_snapshot_summary_object check (jsonb_typeof(summary) = 'object'),
 constraint homework_snapshot_students_array check (jsonb_typeof(students) = 'array')
);
revoke all on private.homework_archive_snapshots from public, anon, authenticated;
comment on table private.homework_archive_snapshots is
 'Immutable homework results captured within archive transaction. Prior archives are not backfilled.';
CREATE OR REPLACE FUNCTION public.homework_read(p_assignment uuid DEFAULT NULL::uuid, p_class uuid DEFAULT NULL::uuid, p_count_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with actor as (
    select auth.uid() as id, private.current_role() as role
  ), assignments as materialized (
    select a.*, c.class_name, actor.id as actor_id, actor.role as actor_role
    from actor cross join public.homework_assignments a
    join public.classes c on c.id = a.class_id
    where (p_assignment is null or a.id = p_assignment)
      and (p_class is null or a.class_id = p_class)
      and case when actor.role = 'student' then
        a.cancelled_at is null and exists (
          select 1 from public.homework_recipients r where r.student_id = actor.id and r.assignment_id = a.id)
      else not p_count_only and private.homework_can_manage(a.class_id, a.owner_id) end
      and (not p_count_only or (a.archived_at is null and exists (
        select 1 from public.homework_recipients r
        join public.student_class_memberships m on m.id = r.membership_id
        where r.assignment_id = a.id and r.student_id = actor.id and m.ended_at is null)))
  ), progress as (
    select a.id, r.student_id, p.display_name, p.active,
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
    select id, count(*) as assigned, count(*) filter (where status = 'completed') as completed,
      count(*) filter (where status = 'completed_late') as completed_late,
      count(*) filter (where status = 'in_progress') as in_progress,
      count(*) filter (where status = 'not_started') as not_started,
      count(*) filter (where status = 'overdue') as overdue,
      jsonb_agg(to_jsonb(progress) - 'id' order by display_name, student_id)
        filter (where p_assignment is not null or exists (select 1 from actor where role = 'student')) as students
    from progress group by id
  )
  select case when p_count_only then to_jsonb(coalesce(sum(t.in_progress + t.not_started + t.overdue), 0))
    else coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'class_id', a.class_id, 'class_name', a.class_name, 'module', a.module,
      'title', a.title, 'instructions', a.instructions, 'unit_number', a.unit_number,
      'pathway_id', a.pathway_id, 'mission_target', a.mission_target, 'assigned_at', a.assigned_at,
      'due_at', a.due_at, 'cancelled_at', a.cancelled_at, 'archived_at', a.archived_at,
      'summary', coalesce(s.summary, to_jsonb(t) - 'id' - 'students'),
      'students', case when s.assignment_id is null then t.students
        when a.actor_role = 'student' then (
          select coalesce(jsonb_agg(entry.value), '[]'::jsonb)
          from jsonb_array_elements(s.students) entry(value)
          where entry.value ->> 'student_id' = a.actor_id::text
        )
        else s.students end
    ) order by a.due_at, a.id), '[]'::jsonb) end
  from assignments a left join totals t on t.id = a.id
  left join private.homework_archive_snapshots s on s.assignment_id = a.id
$function$
;
CREATE OR REPLACE FUNCTION public.homework_manage(p_id uuid, p_action text, p_title text DEFAULT NULL::text, p_instructions text DEFAULT NULL::text, p_due timestamp with time zone DEFAULT NULL::timestamp with time zone, p_students uuid[] DEFAULT NULL::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_assignment public.homework_assignments;
  v_detail jsonb := '{}';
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
      update public.homework_assignments set archived_at = clock_timestamp() where id = p_id;
      -- Capture committed student evidence within the closure transaction.
      insert into private.homework_archive_snapshots (assignment_id, archived_at, summary, students)
      select p_id, (select archived_at from public.homework_assignments where id = p_id),
             item -> 'summary', item -> 'students'
      from jsonb_array_elements(public.homework_read(p_id)) as item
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
$function$
;
