-- Independent V3.2c merit snapshot dependency, scope and exact Set tests.
-- The fixture contains two classes: teacher sees only the first, admin both.
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
do $$
declare v jsonb; student uuid:='00000000-0000-0000-0000-000000000003';
begin
 v:=public.read_fast_merit_inputs(false);
 if v->>'state' is distinct from 'stale' then
   raise exception 'Unpublished catalogue must be stale';
 end if;
 begin
   perform public.vocabulary_merit_scoped_inputs_v3(true);
   raise exception 'Teacher accessed all classes';
 exception when insufficient_privilege then null;
 end;
 v:=public.vocabulary_merit_scoped_inputs_v3(false);
 if jsonb_array_length(v->'students')<>1
    or v->'students'->0->>'id' is distinct from student::text
    or jsonb_array_length(v->'missions')<>3 then
   raise exception 'Teacher read is not correctly scoped';
 end if;
end $$;
reset request.jwt.claim.sub;
reset role;

insert into public.vocabulary_set_members
 (unit_number,pathway_id,set_number,position,occurrence_id)
 select 4,'meaning',1,n,'word_'||n from generate_series(1,10) n;
insert into public.vocabulary_adaptive_challenges
 (challenge_id,student_id,status,membership_snapshot)
 values('20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000003','completed_verified',
   array(select 'word_'||n from generate_series(1,10) n));
insert into public.vocabulary_adaptive_completions
 (challenge_id,student_id,unit_number,pathway_id,set_number,route_version,classification)
 values('20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000003',4,'meaning',1,1,'verified_accelerated');

insert into public.merit_catalogue_snapshot(singleton,revision,version,coverage)
 select true,r.revision,'canonical-readiness-v1','{}'::jsonb
 from public.merit_catalogue_revision r where r.singleton;

set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
do $$
declare v jsonb;
begin
 v:=public.read_fast_merit_inputs(false);
 if v->>'state' is distinct from 'ready'
    or jsonb_array_length(v->'inputs'->'adaptiveCompletions')<>1 then
   raise exception 'Valid exact Set completion missing from fast merit evidence';
 end if;
end $$;
reset request.jwt.claim.sub;
reset role;

-- A substituted word MUST invalidate the existing verification in the next read.
update public.vocabulary_set_members set occurrence_id='substitute'
 where unit_number=4 and pathway_id='meaning' and set_number=1 and position=10;

set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
do $$
declare v jsonb;
begin
 v:=public.vocabulary_merit_scoped_inputs_v3(false);
 if jsonb_array_length(v->'adaptiveCompletions')<>0 then
   raise exception 'Substituted target received an adaptive merit credit';
 end if;
 v:=public.read_fast_merit_inputs(false);
 if v->>'state' is distinct from 'stale' then
   raise exception 'Changed Set membership did not invalidate fast catalogue';
 end if;
end $$;
reset request.jwt.claim.sub;
reset role;

-- An administrator retains all-class scope; no teacher leakage.
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
do $$
declare v jsonb;
begin
 v:=public.vocabulary_merit_scoped_inputs_v3(true);
 if jsonb_array_length(v->'students')<>2 then
   raise exception 'Administrator all-class access regressed';
 end if;
end $$;
reset request.jwt.claim.sub;
reset role;

-- Verify that the secure route cannot be bypassed by direct authenticated SQL.
do $$
begin
 if has_table_privilege('authenticated',
   'public.vocabulary_merit_awards','INSERT') then
   raise exception 'Authenticated role may bypass atomic merit confirmation';
 end if;
 if has_function_privilege('authenticated',
   'public.vocabulary_atomic_merit_confirm(uuid,uuid,integer,text)','EXECUTE') then
   raise exception 'Authenticated role can call privileged award RPC';
 end if;
 if has_function_privilege('anon',
   'public.vocabulary_atomic_merit_inputs(uuid,uuid)','EXECUTE') then
   raise exception 'Anonymous role can read privileged award evidence';
 end if;
end $$;
