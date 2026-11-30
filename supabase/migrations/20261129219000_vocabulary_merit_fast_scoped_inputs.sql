-- V3.2c: make the fast merit read independent of PR #747's unmerged
-- merit_review_inputs RPC. Current adaptive membership must be exact.
-- Read-only scoped invoker function, never trusted for award confirmation.
create or replace function public.vocabulary_merit_scoped_inputs_v3(
 p_all boolean default false
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_role text; v_inputs jsonb;
begin
 select p.role::text into v_role from public.profiles p
 where p.id=v_actor and p.active and not p.must_change_password
   and p.role in ('teacher','admin');
 if v_role is null or p_all is null or (p_all and v_role<>'admin') then
   raise exception 'Merit review access denied' using errcode='42501';
 end if;
 with scoped as materialized (
   select distinct on (p.id)
     p.id,p.display_name,c.class_name,c.merit_pathways_required
   from public.student_class_memberships m
   join public.profiles p on p.id=m.student_id and p.active and p.role='student'
   join public.classes c on c.id=m.class_id and c.active
   where m.ended_at is null and (p_all or exists(
     select 1 from public.teacher_classes tc
     where tc.teacher_id=v_actor and tc.class_id=m.class_id))
   order by p.id,c.id
 ), live as materialized(
   select o.occurrence_id,o.unit_number,o.vocabulary_id
   from public.vocabulary_unit_occurrences o where o.active and o.status='live'
 )
 select jsonb_build_object(
   'students',coalesce((select jsonb_agg(to_jsonb(s) order by s.display_name,s.id)
      from scoped s),'[]'::jsonb),
   'assignedClassCount',(select count(*) from public.teacher_classes tc
     join public.classes c on c.id=tc.class_id and c.active
     where tc.teacher_id=v_actor),
   'missions',coalesce((select jsonb_agg(jsonb_build_object(
     'student_id',m.student_id,'unit_number',m.unit_number,
     'pathway_id',m.pathway_id,'pathway_stage',m.pathway_stage,
     'set_number',m.set_number,'completed_at',m.completed_at,
     'mission_kind',m.mission_kind,'outcome',m.outcome)
     order by m.student_id,m.completed_at,m.mission_id)
     from public.vocabulary_missions m join scoped s on s.id=m.student_id
     where m.outcome='pass' and m.mission_kind='pathway'
       and m.completed_at is not null),'[]'::jsonb),
   'mastery',coalesce((select jsonb_agg(jsonb_build_object(
     'studentId',m.student_id,'occurrenceId',m.occurrence_id,
     'contextualEvidence',m.contextual_evidence) order by m.student_id,m.occurrence_id)
     from public.vocabulary_unit_mastery m join scoped s on s.id=m.student_id
     join live o on o.occurrence_id=m.occurrence_id
     where m.contextual_evidence ?| array['pathwayProgress','pathway_progress']),'[]'::jsonb),
   'awards',coalesce((select jsonb_agg(jsonb_build_object(
     'student_id',a.student_id,'merit_number',a.merit_number)
     order by a.student_id,a.merit_number)
     from public.vocabulary_merit_awards a join scoped s on s.id=a.student_id),'[]'::jsonb),
   'adaptiveCompletions',coalesce((select jsonb_agg(jsonb_build_object(
     'student_id',a.student_id,'unit_number',a.unit_number,
     'pathway_id',a.pathway_id,'set_number',a.set_number,
     'route_version',a.route_version,'classification',a.classification,
     'membership_snapshot',c.membership_snapshot)
     order by a.student_id,a.pathway_id,a.set_number)
     from public.vocabulary_adaptive_completions a
     join scoped s on s.id=a.student_id
     join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id
     where a.classification='verified_accelerated' and c.status='completed_verified'
       and a.unit_number=4 and a.pathway_id in ('meaning','context')
       and a.route_version=1 and cardinality(c.membership_snapshot)=10
       and (select array_agg(m.occurrence_id order by m.occurrence_id)
            from public.vocabulary_set_members m
            where m.unit_number=a.unit_number and m.pathway_id=a.pathway_id
              and m.set_number=a.set_number)
           = (select array_agg(member order by member)
              from unnest(c.membership_snapshot) as words(member))
       and (select count(distinct member)
            from unnest(c.membership_snapshot) as words(member))=10
   ),'[]'::jsonb)
 ) into v_inputs;
 return v_inputs;
end $$;
revoke all on function public.vocabulary_merit_scoped_inputs_v3(boolean)
 from public,anon;
grant execute on function public.vocabulary_merit_scoped_inputs_v3(boolean)
 to authenticated;

-- Snapshot catalogue readiness remains version-checked, but the input source
-- now belongs to V3.2c rather than depending on PR #747's unmerged RPC.
create or replace function public.read_fast_merit_inputs(p_all boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb; v_inputs jsonb;
begin
 -- Do not read large roster evidence for an invalidated coverage snapshot.
 if not exists(select 1 from public.merit_catalogue_snapshot s
   join public.merit_catalogue_revision r
     on r.singleton=s.singleton and r.revision=s.revision
   where s.singleton and s.version='canonical-readiness-v1') then
   -- Still check staff authorisation before returning stale status.
   perform 1 from public.profiles p where p.id=auth.uid() and p.active
     and not p.must_change_password and p.role in ('teacher','admin')
     and (not p_all or p.role='admin');
   if not found or p_all is null then
     raise exception 'Merit review access denied' using errcode='42501';
   end if;
   return jsonb_build_object('state','stale');
 end if;
 v_inputs:=public.vocabulary_merit_scoped_inputs_v3(p_all);
 select jsonb_build_object(
   'state','ready','version',s.version,'coverage',s.coverage,
   'inputs',v_inputs || jsonb_build_object('occurrences',
     coalesce((select jsonb_agg(jsonb_build_object(
        'occurrence_id',o.occurrence_id,'unit_number',o.unit_number,
        'vocabulary_id',o.vocabulary_id))
       from public.vocabulary_unit_occurrences o
       where o.active and o.status='live'),'[]'::jsonb)))
 into v_result from public.merit_catalogue_snapshot s
 join public.merit_catalogue_revision r
   on r.singleton=s.singleton and r.revision=s.revision
 where s.singleton and s.version='canonical-readiness-v1';
 return coalesce(v_result,jsonb_build_object('state','stale'));
end $$;
revoke all on function public.read_fast_merit_inputs(boolean)
 from public,anon;
grant execute on function public.read_fast_merit_inputs(boolean)
 to authenticated;

-- A published Set membership change invalidates catalogue coverage too.
create trigger merit_catalogue_set_members_changed
 after insert or update or delete or truncate
 on public.vocabulary_set_members for each statement
 execute function public.invalidate_merit_catalogue();
