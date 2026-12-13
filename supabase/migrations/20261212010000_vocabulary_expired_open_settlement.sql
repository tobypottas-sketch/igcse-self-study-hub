-- P0: recover an authoritatively complete, unchanged and still-open Set after local cache expiry.
-- No backfill. All original scoring, anti-tamper, award and membership triggers remain in force.
CREATE OR REPLACE FUNCTION public.record_vocabulary_mission(p_mission_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_student uuid := (select auth.uid());
  v_existing public.vocabulary_missions;
  v_start public.vocabulary_mission_starts;
  v_row public.vocabulary_missions;
  v_events integer;
  v_units integer;
  v_unit integer;
  v_sets integer;
  v_kinds integer;
  v_kind text;
  v_families integer;
  v_family text;
  v_sizes integer;
  v_pathways integer;
  v_pathway text;
  v_stages integer;
  v_stage text;
  v_targets integer;
  v_completed integer;
  v_score integer;
  v_best integer := 0;
  v_streak integer := 0;
  v_last timestamptz;
  r record;
begin
  if v_student is null then
    raise exception 'Sign in to record a mission';
  end if;
  if p_mission_id is null then
    raise exception 'Mission id is required';
  end if;

  select * into v_existing from public.vocabulary_missions
  where mission_id = p_mission_id and student_id = v_student;
  if found then
    return to_jsonb(v_existing) || jsonb_build_object('duplicate', true);
  end if;
  if exists (select 1 from public.vocabulary_missions where mission_id = p_mission_id) then
    raise exception 'Mission cannot be recorded';
  end if;

  drop table if exists pg_temp.mission_events;
  drop table if exists pg_temp.mission_targets;
  create temporary table pg_temp.mission_events on commit drop as
  select ae.id, ae.occurred_at, ae.set_id,
         (ae.metadata->>'unit_number')::integer as unit_number,
         ae.metadata->>'occurrence_id' as occurrence_id,
         (ae.metadata->>'attempt_number')::integer as attempt_number,
         ae.metadata->>'outcome' as outcome,
         coalesce((ae.metadata->>'recovery')::boolean, false) as recovery,
         ae.metadata->>'mission_kind' as mission_kind,
         ae.metadata->>'practice_family' as practice_family,
         (ae.metadata->>'mission_size')::integer as mission_size,
         ae.metadata->>'pathway_id' as pathway_id,
         ae.metadata->>'pathway_stage' as pathway_stage,
         row_number() over (order by ae.occurred_at, ae.id) as seq
  from public.activity_events ae
  where ae.user_id = v_student
    and ae.app_key = 'vocabulary_paraphrase'
    and ae.event_type = 'question_attempt'
    and ae.metadata->>'mission_id' = p_mission_id::text;

  select count(*), count(distinct unit_number), count(distinct set_id), count(distinct mission_kind),
         count(distinct practice_family), count(distinct mission_size), max(unit_number), max(mission_kind),
         max(practice_family), max(occurred_at), count(distinct occurrence_id)
    into v_events, v_units, v_sets, v_kinds, v_families, v_sizes, v_unit, v_kind, v_family, v_last, v_targets
  from pg_temp.mission_events;

  if v_events = 0 then raise exception 'No attempts were found for this mission'; end if;
  if v_events > 40 then raise exception 'Mission has too many attempts'; end if;
  if v_units <> 1 or v_sets <> 1 or v_kinds <> 1 or v_families <> 1 or v_sizes <> 1 then
    raise exception 'Mission attempts do not describe a single mission';
  end if;
  if exists (select 1 from pg_temp.mission_events where set_id <> 'unit-' || unit_number
                or attempt_number not in (1,2) or outcome not in ('correct','try_again')
                or occurrence_id !~ ('^u' || unit_number || '_')
                or mission_size <> 10) then
    raise exception 'Mission attempts are inconsistent';
  end if;

  if v_kind = 'pathway' then
    select count(distinct pathway_id), count(distinct pathway_stage), max(pathway_id), max(pathway_stage)
      into v_pathways, v_stages, v_pathway, v_stage
    from pg_temp.mission_events;
    if v_pathways <> 1 or v_stages <> 1 or v_pathway is null or v_stage is null then
      raise exception 'Pathway mission attempts must share one pathway and stage';
    end if;
  end if;

  -- A question finishes on a correct first attempt or on the second attempt. A target is complete on its first finishing
  -- question that was clean, or on any finishing question that was a recovery re-ask (same rules as the live mission).
  create temporary table pg_temp.mission_targets on commit drop as
  select distinct on (occurrence_id) occurrence_id, outcome
  from pg_temp.mission_events
  where (attempt_number = 1 and outcome = 'correct')
     or (attempt_number = 2 and recovery)
  order by occurrence_id, seq;

  select count(*), count(*) filter (where outcome = 'correct')
    into v_completed, v_score
  from pg_temp.mission_targets;

  if v_targets <> 10 or v_completed <> 10 then
    raise exception 'Mission is not complete: ten finished targets are required';
  end if;

  -- An expired browser cache is not evidence that a real completed mission should be lost.
  -- Delayed recovery is intentionally narrower than normal recording: only an unchanged, open,
  -- server-issued Set is eligible. Never reopen abandoned missions or bypass scoring/credit triggers.
  if v_last < now() - interval '12 hours' then
    perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || v_student::text, 0));
    select * into v_existing from public.vocabulary_missions where mission_id=p_mission_id and student_id=v_student;
    if found then return to_jsonb(v_existing) || jsonb_build_object('duplicate', true); end if;
    select * into v_start from public.vocabulary_mission_starts where mission_id=p_mission_id and student_id=v_student and status='open';
    if not found or v_start.set_number is null or v_kind <> 'pathway' or v_start.unit_number <> v_unit
       or v_start.pathway_id is distinct from v_pathway or v_start.pathway_stage is distinct from v_stage
       or exists (select 1 from pg_temp.mission_events e where e.occurred_at < v_start.started_at) or not exists (select 1 from public.profiles p where p.id=v_student and p.active and p.role='student') then
      raise exception 'Expired mission requires teacher review';
    end if;
    if not exists (select 1 from public.vocabulary_pathway_sets s where s.student_id=v_student and s.unit_number=v_unit and s.pathway_id=v_pathway and s.set_number=v_start.set_number and s.stage=v_stage and s.phase=v_start.set_phase and s.status='active')
       or exists (select 1 from public.vocabulary_missions m where m.student_id=v_student and m.unit_number=v_unit and m.pathway_id=v_pathway and m.set_number=v_start.set_number and m.pathway_stage=v_stage and (m.completed_at>=v_start.started_at or m.recorded_at>=v_start.started_at))
       or (select array_agg(t.occurrence_id order by t.occurrence_id) from pg_temp.mission_targets t) is distinct from
          (select array_agg(sm.occurrence_id order by sm.occurrence_id) from public.vocabulary_set_members sm where sm.unit_number=v_unit and sm.pathway_id=v_pathway and sm.set_number=v_start.set_number) then
      raise exception 'Expired mission requires teacher review';
    end if;
  end if;

  for r in select attempt_number, outcome from pg_temp.mission_events order by seq loop
    if r.attempt_number = 1 and r.outcome = 'correct' then
      v_streak := v_streak + 1;
      if v_streak > v_best then v_best := v_streak; end if;
    else
      v_streak := 0;
    end if;
  end loop;

  insert into public.vocabulary_missions (
    mission_id, student_id, unit_number, mission_kind, pathway_id, pathway_stage, practice_family,
    mission_size, score, stars, best_streak, completed_at
  ) values (
    p_mission_id, v_student, v_unit, v_kind,
    case when v_kind = 'pathway' then v_pathway end,
    case when v_kind = 'pathway' then v_stage end,
    v_family, 10, v_score,
    case when v_score >= 9 then 3 when v_score >= 7 then 2 when v_score >= 5 then 1 else 0 end,
    v_best, v_last
  )
  on conflict (mission_id) do nothing
  returning * into v_row;

  if v_row.mission_id is null then
    select * into v_row from public.vocabulary_missions where mission_id = p_mission_id and student_id = v_student;
    return to_jsonb(v_row) || jsonb_build_object('duplicate', true);
  end if;
  return to_jsonb(v_row) || jsonb_build_object('duplicate', false);
end;
$function$;
revoke all on function public.record_vocabulary_mission(uuid) from public, anon;
grant execute on function public.record_vocabulary_mission(uuid) to authenticated;
