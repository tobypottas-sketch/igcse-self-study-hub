create table public.homework_assignments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  class_id uuid not null references public.classes(id),
  owner_id uuid references public.profiles(id) on delete set null,
  module text not null default 'vocabulary' check (module = 'vocabulary'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  unit_number integer not null check (unit_number between 1 and 20),
  pathway_id text not null check (pathway_id in ('meaning','context','word_families','paraphrasing','precision_use','spelling_recall')),
  mission_target integer not null check (mission_target between 1 and 100),
  assigned_at timestamptz not null,
  due_at timestamptz not null check (due_at > assigned_at),
  cancelled_at timestamptz,
  archived_at timestamptz,
  unique (owner_id, request_id)
);

create table public.homework_recipients (
  assignment_id uuid not null references public.homework_assignments(id),
  student_id uuid not null references public.profiles(id) on delete cascade,
  membership_id uuid references public.student_class_memberships(id) on delete set null,
  added_at timestamptz not null default statement_timestamp(),
  primary key (assignment_id, student_id)
);

create table public.homework_audit (
  id bigint generated always as identity primary key,
  assignment_id uuid not null references public.homework_assignments(id),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('publish','edit','cancel','archive','add_recipients')),
  occurred_at timestamptz not null default statement_timestamp(),
  detail jsonb not null default '{}'
);

alter table public.homework_assignments enable row level security;
alter table public.homework_recipients enable row level security;
alter table public.homework_audit enable row level security;
revoke all on public.homework_assignments, public.homework_recipients, public.homework_audit from public, anon, authenticated;

create index homework_assignments_class_idx on public.homework_assignments(class_id, assigned_at desc);
create index homework_recipients_student_idx on public.homework_recipients(student_id, assignment_id);
create index homework_standard_evidence_idx on public.vocabulary_missions(student_id, unit_number, pathway_id, completed_at)
  where mission_kind = 'pathway';
create index homework_adaptive_evidence_idx on public.vocabulary_adaptive_completions(student_id, unit_number, pathway_id, verified_at);
create index homework_audit_assignment_idx on public.homework_audit(assignment_id, occurred_at);

create function private.homework_can_manage(p_class uuid, p_owner uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(private.current_role() = 'admin'
    or (p_owner = auth.uid() and private.teacher_has_class(p_class)), false)
$$;

create function private.homework_add_recipients(p_assignment uuid, p_class uuid, p_students uuid[])
returns integer language plpgsql set search_path = '' as $$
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
$$;

create function public.homework_publish(
  p_request uuid, p_class uuid, p_title text, p_instructions text,
  p_unit integer, p_pathway text, p_target integer, p_due timestamptz,
  p_students uuid[] default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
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
$$;

create function public.homework_manage(
  p_id uuid, p_action text, p_title text default null, p_instructions text default null,
  p_due timestamptz default null, p_students uuid[] default null
)
returns void language plpgsql security definer set search_path = '' as $$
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
      if v_assignment.cancelled_at is null and v_assignment.due_at >= statement_timestamp() then
        raise exception 'Archive after the deadline or cancel the assignment first' using errcode = '22023';
      end if;
      update public.homework_assignments set archived_at = clock_timestamp() where id = p_id;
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
$$;

-- Separate identity namespaces preserve both kinds of server-verified completion.
-- A verified accelerated challenge counts once when its Mastery settlement commits.
create function private.homework_vocabulary_progress(
  p_student uuid, p_unit integer, p_pathway text, p_target integer,
  p_start timestamptz, p_end timestamptz
)
returns table (mission_count integer, completed_at timestamptz)
language sql stable set search_path = '' as $$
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
$$;

create function public.homework_read(p_assignment uuid default null, p_class uuid default null, p_count_only boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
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
        when statement_timestamp() > a.due_at then 'overdue'
        when e.mission_count > 0 then 'in_progress'
        else 'not_started'
      end as status
    from assignments a
    join public.homework_recipients r on r.assignment_id = a.id
      and (a.actor_role <> 'student' or r.student_id = a.actor_id)
    join public.profiles p on p.id = r.student_id
    left join public.student_class_memberships m on m.id = r.membership_id
    cross join lateral private.homework_vocabulary_progress(
      r.student_id, a.unit_number, a.pathway_id, a.mission_target, a.assigned_at,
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
      'summary', to_jsonb(t) - 'id' - 'students', 'students', t.students
    ) order by a.due_at, a.id), '[]'::jsonb) end
  from assignments a left join totals t on t.id = a.id
$$;

create function public.homework_catalogue()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(units) order by unit_number), '[]')
  from (
    select o.unit_number, min(o.unit_title) as title, array_agg(distinct m.pathway_id) as pathways
    from public.vocabulary_unit_occurrences o
    join public.vocabulary_set_members m on m.unit_number = o.unit_number and m.occurrence_id = o.occurrence_id
    where o.active and o.status = 'live' and private.current_role() is not null
    group by o.unit_number
  ) units
$$;

create function public.homework_classes(p_class uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.class_name,
    'students', case when p_class is not null then (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name) order by p.display_name), '[]')
      from public.student_class_memberships m
      join public.profiles p on p.id = m.student_id and p.active and p.role = 'student'
      where m.class_id = c.id and m.ended_at is null and m.started_at <= statement_timestamp()
    ) end) order by c.class_name), '[]')
  from public.classes c where c.active and (p_class is null or c.id = p_class)
    and private.homework_can_manage(c.id, auth.uid())
$$;

revoke all on function private.homework_can_manage(uuid, uuid),
  private.homework_add_recipients(uuid, uuid, uuid[]),
  private.homework_vocabulary_progress(uuid, integer, text, integer, timestamptz, timestamptz)
from public, anon, authenticated;

revoke all on function public.homework_publish(uuid, uuid, text, text, integer, text, integer, timestamptz, uuid[]),
  public.homework_manage(uuid, text, text, text, timestamptz, uuid[]),
  public.homework_read(uuid, uuid, boolean), public.homework_classes(uuid), public.homework_catalogue() from public, anon, authenticated;
grant execute on function public.homework_publish(uuid, uuid, text, text, integer, text, integer, timestamptz, uuid[]),
  public.homework_manage(uuid, text, text, text, timestamptz, uuid[]),
  public.homework_read(uuid, uuid, boolean), public.homework_classes(uuid), public.homework_catalogue() to authenticated;
