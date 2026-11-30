-- Fail-closed, stale-data, authorisation, and idempotency tests.
set request.jwt.claim.role='service_role';
do $$
declare
 actor uuid:='00000000-0000-0000-0000-000000000001';
 student uuid:='00000000-0000-0000-0000-000000000003';
 outside uuid:='00000000-0000-0000-0000-000000000004';
 proof text; actual jsonb;
begin
 begin
  perform public.vocabulary_atomic_merit_inputs(actor,outside);
  raise exception 'Out-of-class teacher was granted award evidence';
 exception when insufficient_privilege then null;
 end;
 proof:=public.vocabulary_atomic_merit_inputs(actor,student)->>'proof';
 if proof is null or length(proof)<>64 then
   raise exception 'Missing authoritative evidence proof';
 end if;
 -- A curriculum substitution between review and confirmation also invalidates
 -- the proof, even if no new student activity has been recorded.
 update public.vocabulary_set_members
   set occurrence_id='second_substitute'
   where unit_number=4 and pathway_id='meaning'
     and set_number=1 and position=10;
 actual:=public.vocabulary_atomic_merit_confirm(actor,student,1,proof);
 if actual->>'changed' is distinct from 'true' then
   raise exception 'Changed curriculum membership authorised an award';
 end if;
 if exists(select 1 from public.vocabulary_merit_awards where student_id=student) then
   raise exception 'Curriculum drift awarded merit';
 end if;
 proof:=public.vocabulary_atomic_merit_inputs(actor,student)->>'proof';
 -- Changing mission evidence invalidates the old award proof.
 insert into public.vocabulary_missions
 (student_id,unit_number,pathway_id,pathway_stage,set_number,completed_at,mission_kind,outcome)
 values(student,4,'meaning','recall',1,now(),'pathway','pass');
 actual:=public.vocabulary_atomic_merit_confirm(actor,student,1,proof);
 if actual->>'changed' is distinct from 'true' then
   raise exception 'Stale mission proof authorised an award';
 end if;
 if exists(select 1 from public.vocabulary_merit_awards where student_id=student) then
   raise exception 'Stale mission awarded merit';
 end if;
 proof:=public.vocabulary_atomic_merit_inputs(actor,student)->>'proof';
 actual:=public.vocabulary_atomic_merit_confirm(actor,student,1,proof);
 if actual->>'recorded' is distinct from 'true' then
   raise exception 'Confirmed merit not recorded';
 end if;
 if (select count(*) from public.vocabulary_merit_awards where student_id=student)<>1 then
   raise exception 'Incorrect merit count';
 end if;
 -- Retrying an old proof after an award must refuse a second write.
 actual:=public.vocabulary_atomic_merit_confirm(actor,student,1,proof);
 if actual->>'changed' is distinct from 'true' then
   raise exception 'Duplicate confirmation failed to revalidate';
 end if;
 proof:=public.vocabulary_atomic_merit_inputs(actor,student)->>'proof';
 actual:=public.vocabulary_atomic_merit_confirm(actor,student,1,proof);
 if actual->>'recorded' is distinct from 'true' or
    (select count(*) from public.vocabulary_merit_awards where student_id=student)<>1 then
   raise exception 'Idempotent replay changed merit count';
 end if;
 -- Switching class membership invalidates previously authorised scope.
 update public.student_class_memberships set ended_at=now() where student_id=student;
 begin
   perform public.vocabulary_atomic_merit_confirm(actor,student,2,proof);
   raise exception 'Transferred student still authorised';
 exception when insufficient_privilege then null;
 end;
end $$;
reset request.jwt.claim.role;
do $$
begin
 begin
   perform public.vocabulary_atomic_merit_inputs(
     '00000000-0000-0000-0000-000000000001',
     '00000000-0000-0000-0000-000000000003');
   raise exception 'Non-service request could inspect evidence';
 exception when insufficient_privilege then null;
 end;
end $$;
