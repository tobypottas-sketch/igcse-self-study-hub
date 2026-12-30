-- Candidate only: exercise in synthetic PostgreSQL CI before generating a deployable migration.
-- Existing archive snapshots and legacy historical summaries are preserved.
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
$function$
;

-- One indexed set-based aggregate per selected class, not N student queries.
create or replace function public.homework_mastered_count(
  p_class uuid, p_unit integer, p_pathway text, p_students uuid[] default null
)
returns integer language plpgsql stable security definer set search_path = '' as $$
declare v_count integer;
begin
  if not exists (
    select 1 from public.classes c where c.id=p_class and c.active is true
      and private.homework_can_manage(c.id, auth.uid())
  ) then raise exception 'Class is not available' using errcode='42501'; end if;
  select count(distinct cm.student_id)::integer into v_count
  from public.student_class_memberships cm
  join public.profiles p on p.id=cm.student_id and p.active is true and p.role='student'
  where cm.class_id=p_class and cm.ended_at is null
    and (p_students is null or cm.student_id=any(p_students))
    and exists (
      select 1 from public.vocabulary_set_members m
      where m.unit_number=p_unit and m.pathway_id=p_pathway
      group by m.set_number
      having count(*)=10 and count(distinct m.occurrence_id)=10
    )
    and not exists (
      select 1 from (
        select set_number from public.vocabulary_set_members
        where unit_number=p_unit and pathway_id=p_pathway
        group by set_number
        having count(*)=10 and count(distinct occurrence_id)=10
      ) published
      where not exists (
        select 1 from public.vocabulary_pathway_sets s
        where s.student_id=cm.student_id and s.unit_number=p_unit
          and s.pathway_id=p_pathway and s.set_number=published.set_number
          and s.status='maintain'
      ) and not exists (
        select 1 from public.vocabulary_adaptive_completions a
        where a.student_id=cm.student_id and a.unit_number=p_unit
          and a.pathway_id=p_pathway and a.set_number=published.set_number
          and a.classification='verified_accelerated'
          and private.vocabulary_adaptive_membership_is_current(a.challenge_id)
      )
    );
  return v_count;
end $$;
revoke all on function public.homework_mastered_count(uuid,integer,text,uuid[]) from public,anon,authenticated;
grant execute on function public.homework_mastered_count(uuid,integer,text,uuid[]) to authenticated;


-- One indexed set-based aggregate per selected class, not N student queries.
create or replace function public.homework_mastered_students(
  p_class uuid, p_unit integer, p_pathway text, p_students uuid[] default null
)
returns table(student_id uuid, mastered_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.classes c where c.id=p_class and c.active is true
      and private.homework_can_manage(c.id, auth.uid())
  ) then raise exception 'Class is not available' using errcode='42501'; end if;
  return query select distinct cm.student_id, (
    select case when count(*) = count(e.completed_at) then max(e.completed_at) else null end
    from (
      select published.set_number, greatest(
        (select max(s.completed_at) from public.vocabulary_pathway_sets s
         where s.student_id=cm.student_id and s.unit_number=p_unit and s.pathway_id=p_pathway
           and s.set_number=published.set_number and s.status='maintain'),
        (select max(a.verified_at) from public.vocabulary_adaptive_completions a
         where a.student_id=cm.student_id and a.unit_number=p_unit and a.pathway_id=p_pathway
           and a.set_number=published.set_number and a.classification='verified_accelerated'
           and private.vocabulary_adaptive_membership_is_current(a.challenge_id))
      ) as completed_at
      from public.vocabulary_set_members published
      where published.unit_number=p_unit and published.pathway_id=p_pathway
      group by published.set_number
      having count(*)=10 and count(distinct published.occurrence_id)=10
    ) e
  )
  from public.student_class_memberships cm
  join public.profiles p on p.id=cm.student_id and p.active is true and p.role='student'
  where cm.class_id=p_class and cm.ended_at is null
    and (p_students is null or cm.student_id=any(p_students))
    and exists (
      select 1 from public.vocabulary_set_members m
      where m.unit_number=p_unit and m.pathway_id=p_pathway
      group by m.set_number
      having count(*)=10 and count(distinct m.occurrence_id)=10
    )
    and not exists (
      select 1 from (
        select set_number from public.vocabulary_set_members
        where unit_number=p_unit and pathway_id=p_pathway
        group by set_number
        having count(*)=10 and count(distinct occurrence_id)=10
      ) published
      where not exists (
        select 1 from public.vocabulary_pathway_sets s
        where s.student_id=cm.student_id and s.unit_number=p_unit
          and s.pathway_id=p_pathway and s.set_number=published.set_number
          and s.status='maintain'
      ) and not exists (
        select 1 from public.vocabulary_adaptive_completions a
        where a.student_id=cm.student_id and a.unit_number=p_unit
          and a.pathway_id=p_pathway and a.set_number=published.set_number
          and a.classification='verified_accelerated'
          and private.vocabulary_adaptive_membership_is_current(a.challenge_id)
      )
    );
end $$;
revoke all on function public.homework_mastered_students(uuid,integer,text,uuid[]) from public,anon,authenticated;
grant execute on function public.homework_mastered_students(uuid,integer,text,uuid[]) to authenticated;

