-- Run with ON_ERROR_STOP on the disposable fixture only.
do $$begin
 if has_function_privilege('authenticated','public.publish_merit_catalogue(uuid,text,jsonb)','execute') or has_function_privilege('anon','public.read_fast_merit_inputs(boolean)','execute') then raise exception 'bad grants';end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$begin
 if public.read_fast_merit_inputs(false)->>'state'<>'stale' then raise exception 'missing snapshot';end if;
 begin perform public.read_fast_merit_inputs(true);raise exception 'teacher accessed all';exception when insufficient_privilege then null;end;
end$$;
reset role;
set role service_role;
do $$declare r uuid;begin
 select revision into r from public.merit_catalogue_revision;
 if not public.publish_merit_catalogue(r,'canonical-readiness-v1','{}') then raise exception 'publish failed';end if;
end$$;
reset role;
set role authenticated;
do $$declare v jsonb;begin
 v:=public.read_fast_merit_inputs(false);
 if v->>'state'<>'ready' or jsonb_array_length(v->'inputs'->'students')<>1 then raise exception 'teacher scope';end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$begin if jsonb_array_length(public.read_fast_merit_inputs(true)->'inputs'->'students')<>2 then raise exception 'admin scope';end if;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
do $$begin
 begin perform public.read_fast_merit_inputs(false);raise exception 'student accessed staff RPC';exception when insufficient_privilege then null;end;
end$$;
reset role;
do $$declare old_revision uuid;begin
 select revision into old_revision from public.merit_catalogue_revision;
 insert into public.vocabulary_items values ('new','live');
 if public.publish_merit_catalogue(old_revision,'canonical-readiness-v1','{}') then raise exception 'stale publish accepted';end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$begin if public.read_fast_merit_inputs(false)->>'state'<>'stale' then raise exception 'stale coverage exposed';end if;end$$;
reset role;

-- Class Overview reads the same staff-only tables directly. Exercise the
-- grants and RLS policies separately from the security-definer merit RPC.
begin;
do $$begin
 if has_table_privilege('anon','public.merit_catalogue_revision','select')
 or has_table_privilege('anon','public.merit_catalogue_snapshot','select') then
  raise exception 'anonymous can read reporting coverage';
 end if;
end$$;
insert into public.profiles values
 ('00000000-0000-0000-0000-000000000005','teacher',false,false,'Inactive fixture'),
 ('00000000-0000-0000-0000-000000000006','teacher',true,true,'Reset fixture');
set local role authenticated;
do $$declare actor int; expected int; actual_revision int; actual_snapshot int;begin
 for actor in 1..6 loop
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||actor,false);
  expected:=case when actor in (1,2) then 1 else 0 end;
  select count(*) into actual_revision from public.merit_catalogue_revision;
  select count(*) into actual_snapshot from public.merit_catalogue_snapshot;
  if actual_revision<>expected or actual_snapshot<>expected then
   raise exception 'Incorrect catalogue visibility for fixture actor %',actor;
  end if;
 end loop;
end$$;
rollback;
