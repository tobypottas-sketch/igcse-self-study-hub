-- NOT DEPLOYED. Optional payload reduction kept for reference; do not apply without approval.
-- Compact merit read: same scope, revision check and inputs as before, but each
-- mastery row keeps only the fields read by isWordPathwayMastered (completedStages,
-- completed_stages, stages.<id>.completed). Read-only; no learning-table changes.
set local lock_timeout = '500ms';
set local statement_timeout = '10s';

create or replace function public.merit_compact_pathways(p jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select case when jsonb_typeof(p) is distinct from 'object' then p else coalesce((
  select jsonb_object_agg(e.key, case when jsonb_typeof(e.value)='object' then jsonb_strip_nulls(jsonb_build_object(
    'completedStages', e.value->'completedStages',
    'completed_stages', e.value->'completed_stages',
    'stages', case when jsonb_typeof(e.value->'stages')='object' then (
      select coalesce(jsonb_object_agg(s.key, jsonb_build_object('completed', case when jsonb_typeof(s.value)='object' then s.value->'completed' end)),'{}')
      from jsonb_each(e.value->'stages') s) end)) else e.value end)
  from jsonb_each(p) e),'{}') end
$$;
revoke all on function public.merit_compact_pathways(jsonb) from public,anon;
grant execute on function public.merit_compact_pathways(jsonb) to authenticated,service_role;

create or replace function public.read_fast_merit_inputs(p_all boolean default false) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare actor_role text; result jsonb; inputs jsonb;
begin
 select p.role::text into actor_role from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password;
 if actor_role is null or actor_role not in ('teacher','admin') or p_all is null or (p_all and actor_role<>'admin') then
  raise exception 'Merit review access denied' using errcode='42501';
 end if;
 perform 1 from public.merit_catalogue_snapshot s join public.merit_catalogue_revision r on r.singleton=s.singleton and r.revision=s.revision
  where s.singleton and s.version='canonical-readiness-v1';
 if not found then return jsonb_build_object('state','stale'); end if;
 inputs := public.merit_review_inputs(p_all,null,false);
 inputs := inputs - 'catalogue' || jsonb_build_object(
  'mastery', coalesce((select jsonb_agg(jsonb_build_object('studentId',m->'studentId','occurrenceId',m->'occurrenceId',
     'contextualEvidence',jsonb_strip_nulls(jsonb_build_object(
       'pathwayProgress',public.merit_compact_pathways(m->'contextualEvidence'->'pathwayProgress'),
       'pathway_progress',public.merit_compact_pathways(m->'contextualEvidence'->'pathway_progress')))) order by ord)
   from jsonb_array_elements(inputs->'mastery') with ordinality as t(m,ord)),'[]'),
  'occurrences', coalesce((select jsonb_agg(jsonb_build_object('occurrence_id',o.occurrence_id,'unit_number',o.unit_number,'vocabulary_id',o.vocabulary_id) order by o.unit_number,o.position_in_unit,o.occurrence_id)
   from public.vocabulary_unit_occurrences o where o.active and o.status='live'),'[]'));
 select jsonb_build_object('state','ready','version',s.version,'revision',s.revision,'coverage',s.coverage,'inputs',inputs)
  into result from public.merit_catalogue_snapshot s join public.merit_catalogue_revision r on r.singleton=s.singleton and r.revision=s.revision
  where s.singleton and s.version='canonical-readiness-v1';
 return coalesce(result,jsonb_build_object('state','stale'));
end;
$$;
revoke all on function public.read_fast_merit_inputs(boolean) from public,anon;
grant execute on function public.read_fast_merit_inputs(boolean) to authenticated;
