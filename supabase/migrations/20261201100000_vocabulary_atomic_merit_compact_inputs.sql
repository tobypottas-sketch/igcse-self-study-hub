-- Reuse precomputed readiness only when bound to the exact proof revision.
-- Stale/missing snapshots still use the canonical catalogue calculation.
create function public.vocabulary_atomic_merit_batch_inputs_v3(
  p_actor uuid, p_students uuid[]
) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_revision uuid; v_coverage jsonb; v_students jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if coalesce(cardinality(p_students),0) not between 1 and 256 then
    raise exception 'Invalid merit selection' using errcode='22023';
  end if;
  select r.revision,s.coverage into v_revision,v_coverage
    from public.merit_catalogue_revision r
    join public.merit_catalogue_snapshot s using (singleton,revision)
    where r.singleton and s.version='canonical-readiness-v1';
  if not found then
    return public.vocabulary_atomic_merit_batch_inputs_v2(p_actor,p_students);
  end if;

  select jsonb_object_agg(x.student::text,
    x.evidence || jsonb_build_object('proof',public.vocabulary_atomic_merit_proof(x.evidence,v_revision)))
    into v_students
  from (select s.student,public.vocabulary_atomic_merit_student_evidence(p_actor,s.student) evidence
        from (select distinct unnest(p_students) student) s) x;

  return jsonb_build_object(
    'catalogueRevision',v_revision,
    'coverageSnapshot',jsonb_build_object('version','canonical-readiness-v1','units',v_coverage),
    'students',v_students,
    'setMembers',coalesce((select jsonb_agg(jsonb_build_object(
      'unit_number',m.unit_number,'pathway_id',m.pathway_id,'set_number',m.set_number,
      'occurrence_id',m.occurrence_id) order by m.pathway_id,m.set_number,m.position)
      from public.vocabulary_set_members m where m.unit_number=4),'[]'::jsonb),
    'catalogue',jsonb_build_object(
      'occurrences',coalesce((select jsonb_agg(jsonb_build_object(
        'occurrence_id',o.occurrence_id,'unit_number',o.unit_number,'vocabulary_id',o.vocabulary_id)
        order by o.unit_number,o.position_in_unit,o.occurrence_id)
        from public.vocabulary_unit_occurrences o where o.active and o.status='live'),'[]'::jsonb),
      'items','[]'::jsonb,'contexts','[]'::jsonb,'activities','[]'::jsonb));
end $$;

revoke all on function public.vocabulary_atomic_merit_batch_inputs_v3(uuid,uuid[])
  from public,anon,authenticated;
grant execute on function public.vocabulary_atomic_merit_batch_inputs_v3(uuid,uuid[]) to service_role;
