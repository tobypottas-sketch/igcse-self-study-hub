-- Compact evidence keeps exactly the fields read by isWordPathwayMastered.
do $$declare v jsonb;begin
 v:=public.merit_compact_pathways('{"meaning":{"stages":{"recognise":{"completed":true,"contentIds":["x"],"successes":3},"match":"bad"},"completedStages":["recognise"],"currentStage":"match"},"context":null,"spelling_recall":true}');
 if v is distinct from '{"meaning":{"stages":{"recognise":{"completed":true},"match":{}},"completedStages":["recognise"]},"context":null,"spelling_recall":true}'::jsonb then raise exception 'compact pathways %',v;end if;
 if public.merit_compact_pathways(null) is not null or public.merit_compact_pathways('[1]') is distinct from '[1]'::jsonb then raise exception 'compact passthrough';end if;
 if has_function_privilege('anon','public.read_fast_merit_inputs(boolean)','execute') then raise exception 'anon grant';end if;
end$$;
