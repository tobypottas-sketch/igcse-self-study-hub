
create schema auth; create schema private;
create role anon; create role authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,role text,active boolean,must_change_password boolean,display_name text,school_email text);
create table public.classes(id uuid primary key,class_name text,active boolean);
create table public.student_class_memberships(id uuid primary key,student_id uuid,class_id uuid,ended_at timestamptz);
create table public.homework_assignments(id uuid primary key,class_id uuid,owner_id uuid,module text,title text,instructions text,unit_number integer,pathway_id text,mission_target integer,assigned_at timestamptz,due_at timestamptz,cancelled_at timestamptz,archived_at timestamptz,writing_app text,writing_task text,writing_task_id text,writing_task_version integer);
create table public.homework_recipients(assignment_id uuid,student_id uuid,membership_id uuid,primary key(assignment_id,student_id));
create table public.learning_interventions(homework_assignment_id uuid,context jsonb);
create table private.homework_archive_snapshots(assignment_id uuid,summary jsonb,students jsonb);
create table private.homework_revision_cutover(singleton boolean,cutover_at timestamptz);
insert into private.homework_revision_cutover values(true,'2026-12-01');
create table public.homework_revision_missions(mission_id uuid primary key,assignment_id uuid,student_id uuid,unit_number integer,pathway_id text,target_ids text[],started_at timestamptz);
create table public.vocabulary_mission_starts(mission_id uuid primary key,student_id uuid,status text,started_at timestamptz);
create table public.vocabulary_missions(mission_id uuid primary key,student_id uuid,unit_number integer,pathway_id text,mission_kind text,mission_size integer,set_number integer,completed_at timestamptz);
create table public.vocabulary_set_members(unit_number integer,pathway_id text,set_number integer,occurrence_id text);
create table public.vocabulary_adaptive_completions(challenge_id uuid primary key,student_id uuid,unit_number integer,pathway_id text,classification text,verified_at timestamptz);
create table private.homework_target_rounds(id uuid primary key,assignment_id uuid,student_id uuid,round_number integer,started_at timestamptz);
create table private.homework_target_questions(round_id uuid,occurrence_id text,attempt_id uuid);
create table public.activity_events(id uuid primary key,attempt_id uuid unique,user_id uuid,class_id uuid,app_key text,event_type text,occurred_at timestamptz,metadata jsonb,score integer,max_score integer);
create table private.teacher_classes(teacher_id uuid,class_id uuid);
create function private.current_role() returns text language sql stable set search_path='' as $$select role from public.profiles where id=auth.uid() and active and not must_change_password$$;
create function private.teacher_has_class(p_class uuid) returns boolean language sql stable set search_path='' as $$select exists(select 1 from private.teacher_classes where teacher_id=auth.uid() and class_id=p_class)$$;
CREATE OR REPLACE FUNCTION private.homework_target_round_evidence(p_assignment uuid, p_student uuid, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(round_id uuid, round_number integer, completed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select r.id,r.round_number,
  case when count(*)=count(e.attempt_id) then max(e.occurred_at) end
 from private.homework_target_rounds r
 join private.homework_target_questions q on q.round_id=r.id
 join public.homework_assignments a on a.id=r.assignment_id
 left join public.activity_events e on e.attempt_id=q.attempt_id and e.user_id=r.student_id
   and e.app_key='vocabulary_paraphrase' and e.event_type='question_attempt'
   and e.occurred_at>=r.started_at and e.occurred_at<=p_end
   and e.metadata->>'occurrence_id'=q.occurrence_id
   and e.metadata->>'unit_number'=a.unit_number::text and e.metadata->>'pathway_id'=a.pathway_id
   and e.metadata->>'attempt_number'='1' and e.metadata->>'mission_id' is null
   and e.metadata->>'adaptive_challenge_id' is null and e.max_score=1 and e.score in (0,1)
 where r.assignment_id=p_assignment and r.student_id=p_student and r.started_at>=p_start and r.started_at<=p_end
 group by r.id,r.round_number
$function$;

CREATE OR REPLACE FUNCTION private.homework_can_manage(p_class uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(private.current_role() = 'admin'
    or (p_owner = auth.uid() and private.teacher_has_class(p_class)), false)
$function$;
CREATE OR REPLACE FUNCTION private.homework_vocabulary_progress(p_assignment uuid, p_student uuid, p_unit integer, p_pathway text, p_target integer, p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(mission_count integer, completed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with target_kind as (select exists(select 1 from public.learning_interventions
    where homework_assignment_id=p_assignment and context->>'targetScope'='exact-targets') as targeted), evidence as (
    select m.mission_id::text as id,m.completed_at
    from public.vocabulary_missions m
    join public.vocabulary_mission_starts s
      on s.mission_id=m.mission_id and s.student_id=m.student_id
      and s.status='completed'
    where not (select targeted from target_kind) and m.student_id=p_student and m.unit_number=p_unit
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
    where not (select targeted from target_kind) and c.student_id=p_student and c.unit_number=p_unit and c.pathway_id=p_pathway
      and c.classification='verified_accelerated'
      and c.verified_at>=p_start and c.verified_at<=p_end
  ), ordered as (select completed_at from evidence group by id,completed_at order by completed_at limit p_target)
  select count(*)::integer, case when count(*)=p_target then max(completed_at) end from ordered
  having not (select targeted from target_kind)
  union all
  select count(*)::integer,case when count(*)=p_target then max(completed_at) end
  from private.homework_target_round_evidence(p_assignment,p_student,p_start,p_end)
  where (select targeted from target_kind) and completed_at is not null and round_number<=p_target
  having (select targeted from target_kind)
$function$;
create function private.homework_assignment_progress(p_module text,p_assignment uuid,p_student uuid,p_unit int,p_pathway text,p_target int,p_start timestamptz,p_end timestamptz) returns table(mission_count int,completed_at timestamptz) language sql stable as $$select * from private.homework_vocabulary_progress(p_assignment,p_student,p_unit,p_pathway,p_target,p_start,p_end)$$;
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
