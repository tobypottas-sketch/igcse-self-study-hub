-- V3.2c: keep legacy standard mission RPC signature and response.
-- Historical verified challenge evidence survives curriculum edits, but it only
-- satisfies the currently published Set when its immutable target list matches
-- the complete current membership exactly.
create or replace function private.vocabulary_adaptive_membership_is_current(p_challenge uuid)
returns boolean language sql stable security definer set search_path='' as $adaptive_membership$
 select coalesce((
   select cardinality(c.membership_snapshot)=10
     and (select count(*)=10 and count(distinct m.occurrence_id)=10
          from public.vocabulary_set_members m
          where m.unit_number=c.unit_number and m.pathway_id=c.pathway_id
            and m.set_number=c.set_number)
     and array(select m.occurrence_id from public.vocabulary_set_members m
               where m.unit_number=c.unit_number and m.pathway_id=c.pathway_id
                 and m.set_number=c.set_number order by m.occurrence_id)
         = array(select x from unnest(c.membership_snapshot) as x order by x)
   from public.vocabulary_adaptive_challenges c where c.challenge_id=p_challenge
 ),false);
$adaptive_membership$;
revoke all on function private.vocabulary_adaptive_membership_is_current(uuid)
 from public,anon,authenticated;

-- Count authoritative adaptive completions when selecting the next standard Set.
create or replace function public.start_vocabulary_mission(
  p_unit_number integer,
  p_mission_kind text,
  p_pathway_id text default null,
  p_pathway_stage text default null,
  p_mission_phase text default 'stage',
  p_new boolean default false,
  p_set_progression boolean default false,
  p_set_number integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student uuid := (select auth.uid());
  v_row public.vocabulary_mission_starts;
  v_set public.vocabulary_pathway_sets;
  v_resumed boolean := false;
  v_progress boolean := coalesce(p_set_progression, false) and p_mission_kind = 'pathway';
  v_stage text := p_pathway_stage;
  v_phase text := coalesce(p_mission_phase, 'stage');
  v_next integer;
begin
  if v_student is null then
    raise exception 'Sign in to start a mission';
  end if;
  if p_unit_number is null or p_unit_number < 1 or p_unit_number > 20 then
    raise exception 'Invalid unit number';
  end if;
  if p_mission_kind not in ('pathway','mixed') then
    raise exception 'Invalid mission kind';
  end if;
  if v_phase not in ('stage','consolidate','recovery') then
    raise exception 'Invalid mission phase';
  end if;
  if p_set_number is not null and (p_set_number < 1 or p_set_number > 12) then
    raise exception 'Invalid Set number';
  end if;
  if p_mission_kind = 'pathway' and p_pathway_id is null then
    raise exception 'A pathway mission needs a pathway';
  end if;
  if p_mission_kind = 'pathway' and not v_progress and p_pathway_stage is null then
    raise exception 'A pathway mission needs a pathway and a stage';
  end if;
  if p_mission_kind = 'mixed' and (p_pathway_id is not null or p_pathway_stage is not null) then
    raise exception 'A mixed mission has no pathway or stage';
  end if;

  -- Serialise starts for one student so two tabs cannot both mint "the" open mission.
  perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || v_student::text, 0));

  if v_progress then
    -- The server decides the Set, the stage and the phase. The caller's stage and phase are ignored.
    select * into v_set from public.vocabulary_pathway_sets
    where student_id = v_student and unit_number = p_unit_number and pathway_id = p_pathway_id and status = 'active'
    order by set_number limit 1;
    if not found then
      -- Both completion routes count toward the next available set, without
      -- creating any artificial standard stage records.
      select candidate.set_number into v_next
      from generate_series(1,12) candidate(set_number)
      where (
        select count(*)=10 and count(distinct m.occurrence_id)=10
        from public.vocabulary_set_members m
        where m.unit_number=p_unit_number and m.pathway_id=p_pathway_id
          and m.set_number=candidate.set_number
      )
      -- Published Sets must form an uninterrupted 1..N ladder. Never skip a
      -- missing or partially published prerequisite when the catalogue changes.
      and not exists (
        select 1 from generate_series(1,candidate.set_number-1) prior(number)
        where not (
          select count(*)=10 and count(distinct previous.occurrence_id)=10
          from public.vocabulary_set_members previous
          where previous.unit_number=p_unit_number
            and previous.pathway_id=p_pathway_id
            and previous.set_number=prior.number
        )
      )
      and not exists (
        select 1 from public.vocabulary_pathway_sets s
        where s.student_id=v_student and s.unit_number=p_unit_number
          and s.pathway_id=p_pathway_id and s.set_number=candidate.set_number
          and s.status='maintain'
      ) and not exists (
        select 1 from public.vocabulary_adaptive_completions a
        where a.student_id=v_student and a.unit_number=p_unit_number
          and a.pathway_id=p_pathway_id and a.set_number=candidate.set_number
          and a.classification='verified_accelerated'
          and private.vocabulary_adaptive_membership_is_current(a.challenge_id)
      )
      order by candidate.set_number limit 1;
      if v_next is null then raise exception 'No further Set is available'; end if;
      if p_set_number is not null and p_set_number is distinct from v_next then
        raise exception 'No further Set is available';          -- never honour a requested Set beyond the server's first incomplete Set
      end if;
      if v_next > 12 then
        raise exception 'No further Set is available';
      end if;
      insert into public.vocabulary_pathway_sets (student_id, unit_number, pathway_id, set_number)
      values (v_student, p_unit_number, p_pathway_id, v_next)
      returning * into v_set;
    end if;
    v_stage := v_set.stage;
    v_phase := case v_set.phase when 'fresh' then 'stage' else v_set.phase end;

    -- A Set mission that is not exactly the Set's current step (an earlier stage, another Set, another phase) can no longer advance anything.
    update public.vocabulary_mission_starts
    set status = 'abandoned', ended_at = now()
    where student_id = v_student and unit_number = p_unit_number and mission_kind = 'pathway' and pathway_id = p_pathway_id
      and status = 'open' and set_number is not null
      and not (set_number = v_set.set_number and pathway_stage = v_stage and set_phase = v_set.phase);

    select * into v_row from public.vocabulary_mission_starts
    where student_id = v_student and unit_number = p_unit_number and mission_kind = 'pathway' and pathway_id = p_pathway_id
      and status = 'open' and set_number = v_set.set_number and pathway_stage = v_stage and set_phase = v_set.phase;
  else
    select * into v_row from public.vocabulary_mission_starts
    where student_id = v_student and unit_number = p_unit_number and mission_kind = p_mission_kind
      and coalesce(pathway_id, '') = coalesce(p_pathway_id, '') and coalesce(pathway_stage, '') = coalesce(p_pathway_stage, '')
      and set_number is null and status = 'open';
  end if;

  -- A mission nobody has touched for 12 hours is stale: record_vocabulary_mission refuses missions that old, so resuming it would strand
  -- the student's work. It is abandoned and a fresh mission is issued (same rule as an explicit NEW start).
  if found and v_row.last_resumed_at < now() - interval '12 hours' then
    p_new := true;
  end if;

  if found and not coalesce(p_new, false) then
    update public.vocabulary_mission_starts set last_resumed_at = now() where mission_id = v_row.mission_id returning * into v_row;
    v_resumed := true;                       -- same mission_id, same mission_seed
  else
    if found then                            -- an explicit NEW start abandons the open mission
      update public.vocabulary_mission_starts set status = 'abandoned', ended_at = now() where mission_id = v_row.mission_id;
    end if;
    insert into public.vocabulary_mission_starts (student_id, unit_number, mission_kind, pathway_id, pathway_stage, mission_phase, set_number, set_phase)
    values (v_student, p_unit_number, p_mission_kind, p_pathway_id, v_stage, v_phase,
            case when v_progress then v_set.set_number end, case when v_progress then v_set.phase end)
    returning * into v_row;                  -- id and seed come from the column defaults, i.e. from the server
  end if;

  return jsonb_build_object(
    'mission_id', v_row.mission_id, 'mission_seed', v_row.mission_seed, 'resumed', v_resumed,
    'mission_kind', v_row.mission_kind, 'pathway_id', v_row.pathway_id, 'pathway_stage', v_row.pathway_stage,
    'mission_phase', v_row.mission_phase, 'started_at', v_row.started_at,
    'set_number', v_row.set_number, 'set_phase', v_row.set_phase,
    'weak_target_ids', case when v_progress then to_jsonb(v_set.weak_target_ids) else '[]'::jsonb end
  );
end;
$$;

revoke all on function public.start_vocabulary_mission(integer, text, text, text, text, boolean, boolean, integer) from public, anon;
grant execute on function public.start_vocabulary_mission(integer, text, text, text, text, boolean, boolean, integer) to authenticated;


-- Reject any direct standard set insert for an already verified accelerated set.
create or replace function private.vocabulary_adaptive_block_legacy_set()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:' || new.student_id::text,0));
 -- Release stale challenges before standard fallback; retain all attempt evidence.
 update public.vocabulary_adaptive_challenges
 set status='expired', settled_at=now(), updated_at=now()
 where student_id=new.student_id and unit_number=new.unit_number
   and pathway_id=new.pathway_id and set_number=new.set_number
   and status in ('open','recall_verified') and expires_at<=now();
 if exists (select 1 from public.vocabulary_adaptive_challenges c
   where c.student_id=new.student_id and c.unit_number=new.unit_number
     and c.pathway_id=new.pathway_id and c.set_number=new.set_number
     and (c.status in ('open','recall_verified') or
       (c.status='completed_verified' and
        private.vocabulary_adaptive_membership_is_current(c.challenge_id)))) then
   raise exception 'Adaptive challenge already in progress or verified';
 end if;
 return new;
end $$;
revoke all on function private.vocabulary_adaptive_block_legacy_set() from public,anon,authenticated;

-- Scoped read surface: preserve the issue-time membership, not the mutable catalogue.
create or replace view public.vocabulary_verified_adaptive_evidence
with (security_invoker=true) as
select a.student_id,a.unit_number,a.pathway_id,a.set_number,a.route_version,
 a.classification,a.verified_at,a.challenge_id,c.membership_snapshot
from public.vocabulary_adaptive_completions a
join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id
 and c.student_id=a.student_id and c.unit_number=a.unit_number
 and c.pathway_id=a.pathway_id and c.set_number=a.set_number
 and c.route_version=a.route_version
where c.status='completed_verified' and a.classification='verified_accelerated';
revoke all on public.vocabulary_verified_adaptive_evidence from public,anon,authenticated;
grant select on public.vocabulary_verified_adaptive_evidence to authenticated,service_role;

-- Integrate with existing snapshot only when its dependency is installed.
DO $install$ BEGIN
IF to_regprocedure('public.read_fast_merit_inputs(boolean)') IS NOT NULL THEN
EXECUTE $definition$
create or replace function public.read_fast_merit_inputs(p_all boolean default false) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare actor_role text; result jsonb;
begin
 select p.role::text into actor_role from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password;
 if actor_role is null or actor_role not in ('teacher','admin') or p_all is null or (p_all and actor_role<>'admin') then
  raise exception 'Merit review access denied' using errcode='42501';
 end if;
 select jsonb_build_object('state','ready','version',s.version,'coverage',s.coverage,
   'inputs',public.merit_review_inputs(p_all,null,false) || jsonb_build_object('occurrences',
   coalesce((select jsonb_agg(jsonb_build_object('occurrence_id',o.occurrence_id,'unit_number',o.unit_number,'vocabulary_id',o.vocabulary_id)) from public.vocabulary_unit_occurrences o where o.active and o.status='live'),'[]')))
 into result from public.merit_catalogue_snapshot s join public.merit_catalogue_revision r on r.singleton=s.singleton and r.revision=s.revision
 where s.singleton and s.version='canonical-readiness-v1';
 if result is not null then
  result := jsonb_set(result,'{inputs,adaptiveCompletions}',
    coalesce((select jsonb_agg(to_jsonb(a) order by a.student_id,a.pathway_id,a.set_number)
      from public.vocabulary_verified_adaptive_evidence a
      where exists(select 1 from jsonb_array_elements(result->'inputs'->'students') s
         where s->>'id'=a.student_id::text)),'[]'::jsonb),true);
 end if;
 return coalesce(result,jsonb_build_object('state','stale'));
end;
$$;

$definition$;
END IF;
END $install$;
