-- Disposable PostgreSQL. Both students use the existing scoped proof functions.
begin;
update public.student_class_memberships set class_id=(
  select class_id from public.student_class_memberships
  where student_id='00000000-0000-0000-0000-000000000003' and ended_at is null
) where student_id='00000000-0000-0000-0000-000000000004' and ended_at is null;
set local request.jwt.claim.role='service_role';
do $$
declare
  actor constant uuid := '00000000-0000-0000-0000-000000000001';
  first_student constant uuid := '00000000-0000-0000-0000-000000000003';
  second_student constant uuid := '00000000-0000-0000-0000-000000000004';
  inputs jsonb;
  first_group jsonb;
  second_group jsonb;
  checked jsonb;
begin
  inputs := public.vocabulary_atomic_merit_batch_inputs(actor,array[first_student,second_student]);
  first_group := jsonb_build_object('studentId',first_student,'numbers',jsonb_build_array(1),'proof',inputs->first_student::text->>'proof');
  second_group := jsonb_build_object('studentId',second_student,'numbers',jsonb_build_array(1),'proof',inputs->second_student::text->>'proof');
  checked := public.vocabulary_atomic_merit_confirm_batch(actor,jsonb_build_array(first_group,second_group || '{"proof":"stale"}'::jsonb));
  if checked->>'changed' is distinct from 'true' or exists(select from public.vocabulary_merit_awards) then
    raise exception 'Stale multi-student proof had an effect';
  end if;
  checked := public.vocabulary_atomic_merit_confirm_batch(actor,jsonb_build_array(first_group,second_group));
  if checked->>'recordedCount' is distinct from '2' or (select count(*) from public.vocabulary_merit_awards)<>2 then
    raise exception 'Batch confirmation did not commit both selected records';
  end if;
  inputs := public.vocabulary_atomic_merit_batch_inputs(actor,array[first_student,second_student]);
  checked := public.vocabulary_atomic_merit_confirm_batch(actor,jsonb_build_array(
    first_group || jsonb_build_object('proof',inputs->first_student::text->>'proof'),
    second_group || jsonb_build_object('proof',inputs->second_student::text->>'proof')
  ));
  if checked->>'recordedCount' is distinct from '2' or (select count(*) from public.vocabulary_merit_awards)<>2 then
    raise exception 'Retry changed the award count';
  end if;
end $$;
rollback;
