-- Service constructs the batch from fresh, authorised eligibility results.
-- Recheck all proofs under the same locks before making any changes.
create function public.vocabulary_atomic_merit_confirm_batch(p_actor uuid,p_groups jsonb)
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
    if (public.vocabulary_atomic_merit_inputs(p_actor,student)->>'proof') is distinct from (g->>'proof') then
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
revoke all on function public.vocabulary_atomic_merit_confirm_batch(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.vocabulary_atomic_merit_confirm_batch(uuid,jsonb) to service_role;

create function public.vocabulary_atomic_merit_batch_inputs(p_actor uuid,p_students uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  result jsonb := '{}'::jsonb;
  student uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if coalesce(cardinality(p_students),0) not between 1 and 256 then
    raise exception 'Invalid merit selection' using errcode='22023';
  end if;
  for student in select distinct unnest(p_students) loop
    result := result || jsonb_build_object(student::text,public.vocabulary_atomic_merit_inputs(p_actor,student));
  end loop;
  return result;
end $$;
revoke all on function public.vocabulary_atomic_merit_batch_inputs(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.vocabulary_atomic_merit_batch_inputs(uuid,uuid[]) to service_role;
