do $$
declare
  student constant uuid := '00000000-0000-4000-8000-000000000785';
  first_awards constant jsonb := '[{"category":"pathway_mastery","earning_key":"4:meaning","xp":125}]';
  later_awards constant jsonb := '[{"category":"mission","earning_key":"synthetic-mission","xp":20}]';
  application_role text;
begin
  insert into public.profiles(id) values (student);
  if vocabulary_xp_private.record_credits(student, first_awards) <> 1
     or vocabulary_xp_private.record_credits(student, first_awards) <> 0 then
    raise exception 'Retry duplicated pathway credit';
  end if;
  begin
    perform vocabulary_xp_private.record_credits(student,
      later_awards || '[{"category":"pathway_mastery","earning_key":"4:meaning","xp":126}]'::jsonb);
    raise exception 'Conflicting evidence was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Conflicting XP amount for existing earning identity' then raise; end if;
  end;
  if vocabulary_xp_private.record_credits(student, later_awards) <> 1 then
    raise exception 'Conflicting batch leaked credit';
  end if;
  if (select sum(xp) from vocabulary_xp_private.credits where student_id = student) <> 145 then
    raise exception 'Conflicting batch leaked credit or new evidence was lost';
  end if;
  foreach application_role in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(application_role, 'vocabulary_xp_private', 'USAGE')
       or has_function_privilege(application_role, 'vocabulary_xp_private.record_credits(uuid,jsonb)', 'EXECUTE')
       or has_table_privilege(application_role, 'vocabulary_xp_private.credits', 'INSERT') then
      raise exception 'Application role can reach the private recorder: %', application_role;
    end if;
  end loop;
end;
$$;
