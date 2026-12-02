-- Disposable PostgreSQL. The shared-catalogue batch reader must produce the same
-- proofs as the single reader, and any catalogue or Set change must invalidate them.
begin;
set local request.jwt.claim.role='service_role';
do $$
declare
  actor constant uuid := '00000000-0000-0000-0000-000000000001';
  student constant uuid := '00000000-0000-0000-0000-000000000003';
  batch jsonb; single jsonb; proof text; checked jsonb; compact jsonb;
begin
  batch := public.vocabulary_atomic_merit_batch_inputs_v2(actor,array[student,student]);
  single := public.vocabulary_atomic_merit_inputs(actor,student);
  if jsonb_typeof(batch->'catalogue'->'occurrences') <> 'array' or (select count(*) from jsonb_object_keys(batch->'students')) <> 1
     or batch->'students'->student::text ? 'catalogue' then
    raise exception 'Batch reader did not share one catalogue';
  end if;
  proof := batch->'students'->student::text->>'proof';
  if proof is null or proof <> single->>'proof' or proof <> public.vocabulary_atomic_merit_current_proof(actor,student)
     or batch->'catalogue' <> single->'catalogue' or batch->'setMembers' <> single->'setMembers' then
    raise exception 'Batch and single readers disagree';
  end if;
  if (public.vocabulary_atomic_merit_batch_inputs(actor,array[student])->student::text->>'proof') <> proof then
    raise exception 'Legacy batch reader proof changed';
  end if;
  if public.vocabulary_atomic_merit_batch_inputs_v3(actor,array[student]) ? 'coverageSnapshot' then
    raise exception 'Missing coverage must use canonical full inputs';
  end if;
  if not public.publish_merit_catalogue((batch->>'catalogueRevision')::uuid,'canonical-readiness-v1','{}') then
    raise exception 'Fixture snapshot publication failed';
  end if;
  compact := public.vocabulary_atomic_merit_batch_inputs_v3(actor,array[student]);
  if compact->'coverageSnapshot'->>'version' is distinct from 'canonical-readiness-v1'
     or compact->'students' <> batch->'students'
     or compact->'setMembers' <> batch->'setMembers'
     or compact->'catalogue'->'contexts' is distinct from '[]'::jsonb then
    raise exception 'Compact inputs changed the proof or failed to omit catalogue detail';
  end if;
  begin
    perform public.vocabulary_atomic_merit_batch_inputs_v3(
      actor,array['00000000-0000-0000-0000-000000000004'::uuid]);
    raise exception 'Unassigned actor received compact merit evidence';
  exception when insufficient_privilege then null;
  end;
  update public.vocabulary_items set status=status;
  if public.vocabulary_atomic_merit_batch_inputs_v3(actor,array[student]) ? 'coverageSnapshot' then
    raise exception 'Stale coverage must use canonical full inputs';
  end if;
  if public.vocabulary_atomic_merit_current_proof(actor,student) = proof then
    raise exception 'Catalogue edit did not invalidate the proof';
  end if;
  checked := public.vocabulary_atomic_merit_confirm_batch(actor,jsonb_build_array(
    jsonb_build_object('studentId',student,'numbers',jsonb_build_array(1),'proof',proof)));
  if checked->>'changed' is distinct from 'true' or exists(select from public.vocabulary_merit_awards) then
    raise exception 'Stale catalogue proof had an effect';
  end if;
  proof := public.vocabulary_atomic_merit_current_proof(actor,student);
  update public.vocabulary_set_members set position=position where unit_number=4;
  if public.vocabulary_atomic_merit_current_proof(actor,student) = proof then
    raise exception 'Set membership edit did not invalidate the proof';
  end if;
  begin
    perform public.vocabulary_atomic_merit_batch_inputs_v2(actor,array[]::uuid[]);
    raise exception 'Empty selection accepted';
  exception when sqlstate '22023' then null;
  end;
end $$;
rollback;
begin;
do $$ begin
  if has_function_privilege('authenticated','public.vocabulary_atomic_merit_batch_inputs_v3(uuid,uuid[])','EXECUTE')
     or has_function_privilege('authenticated','public.vocabulary_atomic_merit_batch_inputs_v2(uuid,uuid[])','EXECUTE')
     or has_function_privilege('anon','public.vocabulary_atomic_merit_student_evidence(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.vocabulary_atomic_merit_current_proof(uuid,uuid)','EXECUTE') then
    raise exception 'Merit readers are executable outside the service role';
  end if;
end $$;
rollback;
