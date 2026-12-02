-- V3.2c merit batch fix. The live catalogue was rebuilt (about 5.5 MB) for every
-- learner and again under the confirmation locks. It is now read once per request
-- and bound to each proof by merit_catalogue_revision, which statement triggers
-- rotate on every catalogue and Set membership change. The locked recheck reads
-- only the learner's own evidence and the revision row.

create or replace function public.vocabulary_atomic_merit_student_evidence(
  p_actor uuid, p_student uuid
) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_actor_role text; v_data jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select p.role::text into v_actor_role from public.profiles p
    where p.id=p_actor and p.active and not p.must_change_password
      and p.role in ('teacher','admin');
  if v_actor_role is null then
    raise exception 'Merit staff access denied' using errcode='42501';
  end if;
  if not exists(
    select 1 from public.student_class_memberships m
      join public.classes c on c.id=m.class_id and c.active
      join public.profiles s on s.id=m.student_id and s.active
        and s.role='student'
    where m.student_id=p_student and m.ended_at is null
      and (v_actor_role='admin' or exists(
        select 1 from public.teacher_classes tc where tc.teacher_id=p_actor
          and tc.class_id=m.class_id))
  ) then
    raise exception 'Student is outside teacher scope' using errcode='42501';
  end if;
  with student as materialized (
    select distinct on (s.id) s.id,s.display_name,c.class_name,
      c.merit_pathways_required
    from public.student_class_memberships m
      join public.profiles s on s.id=m.student_id and s.active and s.role='student'
      join public.classes c on c.id=m.class_id and c.active
    where s.id=p_student and m.ended_at is null
      and (v_actor_role='admin' or exists(
        select 1 from public.teacher_classes tc where tc.teacher_id=p_actor
          and tc.class_id=m.class_id))
    order by s.id,c.id
  )
  select jsonb_build_object(
    'students',coalesce((select jsonb_agg(to_jsonb(s)) from student s),'[]'::jsonb),
    'missions',coalesce((select jsonb_agg(to_jsonb(m) order by m.completed_at,m.mission_id)
      from public.vocabulary_missions m where m.student_id=p_student),'[]'::jsonb),
    'mastery',coalesce((select jsonb_agg(jsonb_build_object(
      'studentId',m.student_id,'occurrenceId',m.occurrence_id,
      'contextualEvidence',m.contextual_evidence) order by m.occurrence_id)
      from public.vocabulary_unit_mastery m
      where m.student_id=p_student),'[]'::jsonb),
    'awards',coalesce((select jsonb_agg(jsonb_build_object(
      'student_id',a.student_id,'merit_number',a.merit_number) order by a.merit_number)
      from public.vocabulary_merit_awards a where a.student_id=p_student),'[]'::jsonb),
    'adaptiveCompletions',coalesce((select jsonb_agg(
      jsonb_build_object('student_id',a.student_id,'unit_number',a.unit_number,
      'pathway_id',a.pathway_id,'set_number',a.set_number,
      'route_version',a.route_version,'classification',a.classification,
      'membership_snapshot',c.membership_snapshot) order by a.pathway_id,a.set_number)
      from public.vocabulary_adaptive_completions a
      join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id
      where a.student_id=p_student and c.status='completed_verified'),'[]'::jsonb)
  ) into v_data;
  return v_data;
end $$;

-- One statement, so the revision, Set members and catalogue share a snapshot.
create or replace function public.vocabulary_atomic_merit_catalogue_state()
returns jsonb language sql stable security definer set search_path = '' as $$
  with live as materialized (
    select * from public.vocabulary_unit_occurrences where active and status='live'
  )
  select jsonb_build_object(
    'catalogueRevision',r.revision,
    'setMembers',coalesce((select jsonb_agg(jsonb_build_object(
      'unit_number',m.unit_number,'pathway_id',m.pathway_id,
      'set_number',m.set_number,'occurrence_id',m.occurrence_id)
      order by m.pathway_id,m.set_number,m.position)
      from public.vocabulary_set_members m where m.unit_number=4),'[]'::jsonb),
    'catalogue',jsonb_build_object(
      'occurrences',coalesce((select jsonb_agg(to_jsonb(o)
        order by o.unit_number,o.position_in_unit,o.occurrence_id)
        from live o),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.vocabulary_id)
        from public.vocabulary_items i where i.status='live'
          and exists(select 1 from live o where o.vocabulary_id=i.vocabulary_id)),'[]'::jsonb),
      'contexts',coalesce((select jsonb_agg(to_jsonb(c) order by c.context_id)
        from public.vocabulary_contexts c join live o on o.occurrence_id=c.occurrence_id
        where c.status='live'),'[]'::jsonb),
      'activities',coalesce((select jsonb_agg(to_jsonb(a) order by a.activity_content_id)
        from public.vocabulary_unit_activities a where a.status='live'
          and exists(select 1 from live o where o.unit_number=a.unit_number)),'[]'::jsonb)))
  from public.merit_catalogue_revision r where r.singleton
$$;

create or replace function public.vocabulary_atomic_merit_proof(p_evidence jsonb, p_revision uuid)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_revision::text||':'||p_evidence::text,'UTF8')),'hex')
$$;

create or replace function public.vocabulary_atomic_merit_current_proof(p_actor uuid, p_student uuid)
returns text language sql stable security definer set search_path = '' as $$
  select public.vocabulary_atomic_merit_proof(
    public.vocabulary_atomic_merit_student_evidence(p_actor,p_student),
    (select r.revision from public.merit_catalogue_revision r where r.singleton))
$$;

create or replace function public.vocabulary_atomic_merit_inputs(
  p_actor uuid, p_student uuid
) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_evidence jsonb; v_state jsonb;
begin
  v_evidence := public.vocabulary_atomic_merit_student_evidence(p_actor,p_student);
  v_state := public.vocabulary_atomic_merit_catalogue_state();
  return v_evidence || jsonb_build_object(
    'setMembers',v_state->'setMembers','catalogue',v_state->'catalogue',
    'catalogueRevision',v_state->'catalogueRevision',
    'proof',public.vocabulary_atomic_merit_proof(v_evidence,(v_state->>'catalogueRevision')::uuid));
end $$;

-- The catalogue appears once; each learner carries only their own evidence and proof.
create or replace function public.vocabulary_atomic_merit_batch_inputs_v2(
  p_actor uuid, p_students uuid[]
) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_state jsonb; v_revision uuid; v_students jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if coalesce(cardinality(p_students),0) not between 1 and 256 then
    raise exception 'Invalid merit selection' using errcode='22023';
  end if;
  v_state := public.vocabulary_atomic_merit_catalogue_state();
  v_revision := (v_state->>'catalogueRevision')::uuid;
  select jsonb_object_agg(x.student::text,
      x.evidence || jsonb_build_object('proof',public.vocabulary_atomic_merit_proof(x.evidence,v_revision)))
    into v_students
  from (select s.student,public.vocabulary_atomic_merit_student_evidence(p_actor,s.student) evidence
        from (select distinct unnest(p_students) student) s) x;
  return v_state || jsonb_build_object('students',v_students);
end $$;

create or replace function public.vocabulary_atomic_merit_confirm(
 p_actor uuid,p_student uuid,p_number integer,p_proof text
) returns jsonb language plpgsql volatile security definer
set search_path = '' as $$
declare v_current text; v_highest integer; v_recorded boolean;
begin
 if (select auth.role()) is distinct from 'service_role' then
   raise exception 'Service role required' using errcode='42501';
 end if;
 if p_number is null or p_number < 1 or p_number > 1000
   or p_proof is null or p_proof !~ '^[0-9a-f]{64}$' then
   raise exception 'Invalid merit confirmation' using errcode='22023';
 end if;
 if current_setting('transaction_isolation') <> 'read committed' then
   raise exception 'Read committed isolation required' using errcode='25001';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('vocabulary_merit:'||p_student::text,0)) then
   raise exception 'Merit confirmation is already in progress' using errcode='55P03';
 end if;
 -- No waiting behind classroom writes; caller can retry a lock conflict.
 -- The locks are acquired ONLY for the short proof-recheck/insert transaction.
 lock table public.profiles,public.student_class_memberships,public.classes,
   public.teacher_classes,public.vocabulary_unit_occurrences,
   public.vocabulary_items,public.vocabulary_contexts,
   public.vocabulary_unit_activities,public.vocabulary_missions,
   public.vocabulary_unit_mastery,public.vocabulary_adaptive_completions,
   public.vocabulary_adaptive_challenges,public.vocabulary_set_members
   in share mode nowait;
 lock table public.vocabulary_merit_awards in share row exclusive mode nowait;
 v_current:=public.vocabulary_atomic_merit_current_proof(p_actor,p_student);
 if v_current is distinct from p_proof then
   return jsonb_build_object('changed',true);
 end if;
 select coalesce(max(merit_number),0) into v_highest
 from public.vocabulary_merit_awards where student_id=p_student;
 if p_number>v_highest then
   insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
   values(p_student,p_number,p_actor)
   on conflict (student_id,merit_number) do nothing;
 end if;
 select exists(select 1 from public.vocabulary_merit_awards
   where student_id=p_student and merit_number=p_number) into v_recorded;
 return jsonb_build_object('changed',false,'recorded',v_recorded,
   'highestAwarded',(select coalesce(max(merit_number),0)
     from public.vocabulary_merit_awards where student_id=p_student));
end $$;

create or replace function public.vocabulary_atomic_merit_confirm_batch(p_actor uuid,p_groups jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  g jsonb;
  student uuid;
  merit int;
  highest int;
  recorded int := 0;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups) not between 1 and 256 then
    raise exception 'Invalid merit batch' using errcode='22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Read committed isolation required' using errcode='25001';
  end if;
  for g in select value from jsonb_array_elements(p_groups) order by value->>'studentId' loop
    student := (g->>'studentId')::uuid;
    if student is null or not pg_try_advisory_xact_lock(hashtextextended('vocabulary_merit:'||student::text,0)) then
      raise exception 'Merit confirmation already in progress' using errcode='55P03';
    end if;
  end loop;
  lock table public.profiles,public.student_class_memberships,public.classes,
    public.teacher_classes,public.vocabulary_unit_occurrences,public.vocabulary_items,
    public.vocabulary_contexts,public.vocabulary_unit_activities,public.vocabulary_missions,
    public.vocabulary_unit_mastery,public.vocabulary_adaptive_completions,
    public.vocabulary_adaptive_challenges,public.vocabulary_set_members in share mode nowait;
  lock table public.vocabulary_merit_awards in share row exclusive mode nowait;
  for g in select value from jsonb_array_elements(p_groups) loop
    student := (g->>'studentId')::uuid;
    if public.vocabulary_atomic_merit_current_proof(p_actor,student) is distinct from (g->>'proof') then
      return jsonb_build_object('changed',true);
    end if;
  end loop;
  for g in select value from jsonb_array_elements(p_groups) loop
    student := (g->>'studentId')::uuid;
    select coalesce(max(a.merit_number),0) into highest from public.vocabulary_merit_awards a where a.student_id=student;
    for merit in select value::int from jsonb_array_elements_text(g->'numbers') order by value::int loop
      if merit>highest then
        insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
        values(student,merit,p_actor) on conflict(student_id,merit_number) do nothing;
      end if;
      if not exists(select from public.vocabulary_merit_awards a where a.student_id=student and a.merit_number=merit) then
        raise exception 'Merit selection changed' using errcode='22023';
      end if;
      recorded := recorded + 1;
    end loop;
  end loop;
  return jsonb_build_object('ok',true,'recordedCount',recorded);
end $$;

-- The original batch reader rebuilt the catalogue per learner; it now reuses the shared reader.
create or replace function public.vocabulary_atomic_merit_batch_inputs(p_actor uuid,p_students uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  v := public.vocabulary_atomic_merit_batch_inputs_v2(p_actor,p_students);
  return (select jsonb_object_agg(s.key, s.value || jsonb_build_object(
      'setMembers',v->'setMembers','catalogue',v->'catalogue','catalogueRevision',v->'catalogueRevision'))
    from jsonb_each(v->'students') s);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.vocabulary_atomic_merit_student_evidence(uuid,uuid)',
    'public.vocabulary_atomic_merit_catalogue_state()',
    'public.vocabulary_atomic_merit_proof(jsonb,uuid)',
    'public.vocabulary_atomic_merit_current_proof(uuid,uuid)',
    'public.vocabulary_atomic_merit_inputs(uuid,uuid)',
    'public.vocabulary_atomic_merit_batch_inputs_v2(uuid,uuid[])',
    'public.vocabulary_atomic_merit_batch_inputs(uuid,uuid[])',
    'public.vocabulary_atomic_merit_confirm(uuid,uuid,integer,text)',
    'public.vocabulary_atomic_merit_confirm_batch(uuid,jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
