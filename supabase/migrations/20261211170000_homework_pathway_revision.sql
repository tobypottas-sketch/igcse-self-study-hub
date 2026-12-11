-- P0 homework recovery: scoped, server-issued revision evidence, without touching mastery or historical rewards.
create table if not exists private.homework_revision_cutover (
  singleton boolean primary key default true check (singleton),
  cutover_at timestamptz not null default clock_timestamp()
);
insert into private.homework_revision_cutover(singleton) values (true)
  on conflict (singleton) do nothing;

create table if not exists public.homework_revision_missions (
  mission_id uuid primary key references public.vocabulary_mission_starts(mission_id),
  assignment_id uuid not null references public.homework_assignments(id),
  student_id uuid not null references public.profiles(id),
  unit_number integer not null,
  pathway_id text not null,
  target_ids text[] not null check (array_length(target_ids, 1) = 10),
  started_at timestamptz not null default clock_timestamp(),
  unique (assignment_id, mission_id)
);
create index if not exists homework_revision_assignment_idx
  on public.homework_revision_missions(assignment_id, student_id, started_at);
alter table public.homework_revision_missions enable row level security;
revoke all on public.homework_revision_missions from public, anon, authenticated;

-- A revision is valid only when its ten saved, server-graded question attempts
-- concern precisely the ten occurrence IDs selected on the server at launch.
create or replace function private.homework_validate_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.homework_revision_missions;
  v_seen text[];
begin
  select * into v_revision from public.homework_revision_missions where mission_id = new.mission_id;
  if not found then return new; end if;
  if new.student_id <> v_revision.student_id or new.unit_number <> v_revision.unit_number
    or new.pathway_id <> v_revision.pathway_id or new.mission_kind <> 'pathway'
    or new.pathway_stage <> 'mastery' or new.practice_family <> 'homework_revision'
    or new.set_number is not null or new.completed_at < v_revision.started_at then
    raise exception 'Homework revision mission identity mismatch' using errcode = '23514';
  end if;
  select array_agg(distinct ae.metadata->>'occurrence_id' order by ae.metadata->>'occurrence_id')
    into v_seen
  from public.activity_events ae
  where ae.user_id = new.student_id and ae.event_type = 'question_attempt'
    and ae.metadata->>'mission_id' = new.mission_id::text;
  if v_seen is distinct from (
    select array_agg(id order by id) from unnest(v_revision.target_ids) id
  ) then
    raise exception 'Homework revision content does not match the assigned pathway' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.homework_validate_revision() from public, anon, authenticated;
drop trigger if exists homework_revision_validate on public.vocabulary_missions;
create trigger homework_revision_validate before insert on public.vocabulary_missions
  for each row execute function private.homework_validate_revision();

-- The server checks the assignment's recipient and that every published Set
-- is already in Maintain (or has a verified accelerated completion).
-- No caller can submit target words, mission IDs, mastery state, or a score.
create or replace function public.homework_start_revision(p_assignment uuid, p_new boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  select count(*) into v_count from (
    select m.mission_id from public.vocabulary_missions m
    where m.student_id=v_student and m.unit_number=v_assignment.unit_number
      and m.pathway_id=v_assignment.pathway_id
      and m.completed_at >= v_assignment.assigned_at
      and m.completed_at <= least(statement_timestamp(),
        coalesce(v_assignment.cancelled_at,'infinity'::timestamptz),
        coalesce(v_assignment.archived_at,'infinity'::timestamptz))
      and (
        m.set_number is not null or m.completed_at < (select cutover_at from private.homework_revision_cutover where singleton) or exists (
          select 1 from public.homework_revision_missions rm
          where rm.mission_id=m.mission_id and rm.assignment_id=p_assignment
        )
      )
    union all
    select c.challenge_id from public.vocabulary_adaptive_completions c
    where c.student_id=v_student and c.unit_number=v_assignment.unit_number
      and c.pathway_id=v_assignment.pathway_id and c.classification='verified_accelerated'
      and c.verified_at >= v_assignment.assigned_at
      and c.verified_at <= statement_timestamp()
  ) evidence;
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
end $$;
revoke all on function public.homework_start_revision(uuid,boolean) from public,anon,authenticated;
grant execute on function public.homework_start_revision(uuid,boolean) to authenticated;

-- Preserve the historical calculation before the cutover. New free pathway
-- attempts are not homework evidence unless assignment-linked and validated.
create or replace function private.homework_vocabulary_progress(
  p_assignment uuid,p_student uuid,p_unit integer,p_pathway text,p_target integer,
  p_start timestamptz,p_end timestamptz
)
returns table (mission_count integer,completed_at timestamptz)
language sql stable set search_path = '' as $$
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
$$;
revoke all on function private.homework_vocabulary_progress(uuid,uuid,integer,text,integer,timestamptz,timestamptz)
  from public,anon,authenticated;

-- Explicit assignment identity prevents cross-assignment credit for same-time tasks.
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
      'summary', to_jsonb(t) - 'id' - 'students', 'students', t.students
    ) order by a.due_at, a.id), '[]'::jsonb) end
  from assignments a left join totals t on t.id = a.id
$function$

