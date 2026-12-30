-- Assignment-linked short practice rounds. Ordinary ten-word mission, XP,
-- adaptive, Set and retention contracts are deliberately unchanged.
create table private.homework_target_rounds (
 id uuid primary key default gen_random_uuid(),
 assignment_id uuid not null references public.homework_assignments(id) on delete restrict,
 student_id uuid not null references public.profiles(id),
 round_number integer not null check(round_number between 1 and 100),
 started_at timestamptz not null default clock_timestamp(),
 unique(assignment_id,student_id,round_number)
);
create table private.homework_target_questions (
 round_id uuid not null references private.homework_target_rounds(id) on delete restrict,
 occurrence_id text not null,
 attempt_id uuid not null unique default gen_random_uuid(),
 primary key(round_id,occurrence_id)
);
alter table private.homework_target_rounds enable row level security;
alter table private.homework_target_questions enable row level security;
revoke all on private.homework_target_rounds,private.homework_target_questions from public,anon,authenticated;

-- Reserved attempt IDs cannot be consumed by a different account, scope,
-- closed assignment, standard mission or after membership transfer.
create function private.homework_target_attempt_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare q record;
begin
 if new.attempt_id is null then return new; end if;
 select r.student_id,r.assignment_id,r.started_at,t.occurrence_id into q
 from private.homework_target_questions t join private.homework_target_rounds r on r.id=t.round_id
 where t.attempt_id=new.attempt_id;
 if not found then return new; end if;
 if new.user_id is distinct from q.student_id or new.app_key is distinct from 'vocabulary_paraphrase'
 or new.event_type is distinct from 'question_attempt' or new.occurred_at<q.started_at
 or new.metadata->>'occurrence_id' is distinct from q.occurrence_id
 or new.metadata->>'attempt_number' is distinct from '1' or new.metadata->>'mission_id' is not null
 or new.metadata->>'adaptive_challenge_id' is not null or new.max_score is distinct from 1
 or new.score is null or new.score not in (0,1) or not exists(
  select 1 from public.homework_assignments a
  join public.homework_recipients h on h.assignment_id=a.id and h.student_id=q.student_id
  join public.student_class_memberships m on m.id=h.membership_id and m.student_id=q.student_id and m.class_id=a.class_id and m.ended_at is null
  join public.profiles p on p.id=q.student_id and p.active and p.role='student' and not p.must_change_password
  join public.classes c on c.id=a.class_id and c.active
  where a.id=q.assignment_id and a.cancelled_at is null and a.archived_at is null
  and new.metadata->>'unit_number'=a.unit_number::text and new.metadata->>'pathway_id'=a.pathway_id
 ) then raise exception 'Targeted practice attempt does not match the active assignment' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function private.homework_target_attempt_guard() from public,anon,authenticated;
create trigger homework_target_attempt_guard before insert on public.activity_events
 for each row execute function private.homework_target_attempt_guard();

-- Only service-committed vocabulary question_attempt rows match. Their
-- globally unique attempt IDs are reserved by this round, never by the client.
create function private.homework_target_round_evidence(p_assignment uuid,p_student uuid,p_start timestamptz,p_end timestamptz)
returns table(round_id uuid,round_number integer,completed_at timestamptz)
language sql stable set search_path='' as $$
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
$$;
revoke all on function private.homework_target_round_evidence(uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;

create function public.homework_start_target_round(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_assignment public.homework_assignments;
 v_context jsonb; v_round uuid; v_number integer; v_remaining jsonb; v_total integer;
begin
 if not exists(select 1 from public.profiles where id=v_actor and active and not must_change_password and role='student')
 then raise exception 'Homework unavailable' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('homework_target:'||p_assignment::text||':'||v_actor::text,0));
 select a.* into v_assignment from public.homework_assignments a
 join public.homework_recipients r on r.assignment_id=a.id and r.student_id=v_actor
 join public.student_class_memberships m on m.id=r.membership_id and m.student_id=v_actor and m.class_id=a.class_id and m.ended_at is null
 join public.classes c on c.id=a.class_id and c.active
 where a.id=p_assignment and a.cancelled_at is null and a.archived_at is null
 and a.assigned_at<=statement_timestamp() and a.module='vocabulary';
 if v_assignment.id is null then raise exception 'Homework unavailable' using errcode='42501'; end if;
 select context into v_context from public.learning_interventions where homework_assignment_id=p_assignment and context->>'targetScope'='exact-targets';
 if v_context is null then raise exception 'Targeted homework unavailable' using errcode='22023'; end if;
 -- Never silently substitute other words, including after catalogue edits.
 if jsonb_array_length(v_context->'targets') not between 1 and 20 or exists(
 select 1 from jsonb_array_elements(v_context->'targets') t where not exists(
  select 1 from public.vocabulary_unit_occurrences o join public.vocabulary_set_members m
  on m.occurrence_id=o.occurrence_id and m.unit_number=o.unit_number
  where o.occurrence_id=t->>'occurrenceId' and o.vocabulary_id=t->>'vocabularyId'
  and o.active and o.status='live' and m.unit_number=v_assignment.unit_number and m.pathway_id=v_assignment.pathway_id
 )) then raise exception 'Assigned vocabulary is no longer available' using errcode='22023'; end if;
 select round_id,round_number into v_round,v_number
 from private.homework_target_round_evidence(p_assignment,v_actor,v_assignment.assigned_at,statement_timestamp())
 where completed_at is null order by round_number limit 1;
 if v_round is null then
  select coalesce(max(round_number),0)+1 into v_number from private.homework_target_rounds where assignment_id=p_assignment and student_id=v_actor;
  if v_number>v_assignment.mission_target then return jsonb_build_object('complete',true); end if;
  insert into private.homework_target_rounds(assignment_id,student_id,round_number) values(p_assignment,v_actor,v_number) returning id into v_round;
  insert into private.homework_target_questions(round_id,occurrence_id)
  select v_round,t->>'occurrenceId' from jsonb_array_elements(v_context->'targets') t;
 end if;
 select count(*) into v_total from private.homework_target_questions where round_id=v_round;
 select coalesce(jsonb_agg(jsonb_build_object('occurrenceId',q.occurrence_id,'attemptId',q.attempt_id) order by q.occurrence_id),'[]')
 into v_remaining from private.homework_target_questions q
 where q.round_id=v_round and not exists(
  select 1 from public.activity_events e join private.homework_target_rounds r on r.id=q.round_id
  where e.attempt_id=q.attempt_id and e.user_id=v_actor and e.app_key='vocabulary_paraphrase'
  and e.event_type='question_attempt' and e.occurred_at>=r.started_at
  and e.metadata->>'occurrence_id'=q.occurrence_id and e.metadata->>'unit_number'=v_assignment.unit_number::text
  and e.metadata->>'pathway_id'=v_assignment.pathway_id and e.metadata->>'attempt_number'='1'
  and e.metadata->>'mission_id' is null and e.metadata->>'adaptive_challenge_id' is null
  and e.max_score=1 and e.score in (0,1));
 -- A mismatched committed attempt ID must not cause an endless resume.
 if exists(select 1 from jsonb_array_elements(v_remaining) t join public.activity_events e on e.attempt_id=(t->>'attemptId')::uuid)
 then raise exception 'Targeted practice evidence mismatch; contact your teacher' using errcode='22023'; end if;
 return jsonb_build_object('complete',false,'roundId',v_round,'roundNumber',v_number,'totalTargets',v_total,'remaining',v_remaining);
end $$;
revoke all on function public.homework_start_target_round(uuid) from public,anon,authenticated;
grant execute on function public.homework_start_target_round(uuid) to authenticated;

create or replace function private.homework_vocabulary_progress(
  p_assignment uuid,p_student uuid,p_unit integer,p_pathway text,p_target integer,
  p_start timestamptz,p_end timestamptz
)
returns table (mission_count integer,completed_at timestamptz)
language sql stable set search_path = '' as $$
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
$$;
revoke all on function private.homework_vocabulary_progress(uuid,uuid,integer,text,integer,timestamptz,timestamptz)
  from public,anon,authenticated;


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


-- Teacher acknowledgement is deliberately not an independent outcome judgment.
-- Genuine independent assessment activation is disabled, so the only
-- supported linked review conclusion is insufficient independent evidence.
create function public.homework_review_intervention(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.homework_assignments; s jsonb; v_id uuid; v_reviewed timestamptz;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and active and not must_change_password and role in ('teacher','admin'))
 then raise exception 'Assignment unavailable' using errcode='42501'; end if;
 select * into a from public.homework_assignments where id=p_assignment for update;
 if a.id is null or not private.homework_can_manage(a.class_id,a.owner_id) then raise exception 'Assignment unavailable' using errcode='42501'; end if;
 select id,reviewed_at into v_id,v_reviewed from public.learning_interventions where homework_assignment_id=p_assignment and context->>'source'='phase3c' for update;
 if v_id is null then raise exception 'Intervention unavailable' using errcode='22023'; end if;
 if v_reviewed is not null then return jsonb_build_object('reviewedAt',v_reviewed,'outcomeStatus','insufficient_follow_up_evidence'); end if;
 s:=public.homework_read(p_assignment)->0->'summary';
 if a.archived_at is null and a.cancelled_at is null and
 (coalesce((s->>'assigned')::integer,0)=0 or
  coalesce((s->>'completed')::integer,0)+coalesce((s->>'completed_late')::integer,0)<>(s->>'assigned')::integer)
 then raise exception 'Complete or close the assignment before reviewing' using errcode='22023'; end if;
 update public.learning_interventions set status='reviewed',outcome_status='insufficient_follow_up_evidence',
 reviewed_at=clock_timestamp(),updated_at=clock_timestamp(),
 outcome_summary=jsonb_build_object('reason','no_comparable_independent_evidence','practiceReviewed',true)
 where id=v_id returning reviewed_at into v_reviewed;
 return jsonb_build_object('reviewedAt',v_reviewed,'outcomeStatus','insufficient_follow_up_evidence');
end $$;
revoke all on function public.homework_review_intervention(uuid) from public,anon,authenticated;
grant execute on function public.homework_review_intervention(uuid) to authenticated;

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
  if exists(select 1 from public.learning_interventions where homework_assignment_id=p_assignment and context->>'targetScope'='exact-targets') then
    raise exception 'Open the assigned targeted practice round instead' using errcode='22023';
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

