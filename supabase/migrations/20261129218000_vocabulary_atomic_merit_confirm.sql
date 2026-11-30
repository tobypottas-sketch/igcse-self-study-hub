-- V3.2c candidate only. DO NOT deploy without final isolated concurrency and
-- PR #747 compatibility verification. All reads and awards are service-only.
-- Keep the production writer during staging. Its grant is revoked only by the
-- separately approved supabase/operations/vocabulary-atomic-merit-cutover.sql.

create or replace function public.vocabulary_atomic_merit_inputs(
  p_actor uuid, p_student uuid
) returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_actor_role text; v_data jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select p.role::text into v_actor_role from public.profiles p
    where p.id=p_actor and p.active and not p.must_change_password
      and p.role in ('teacher','admin');
  if v_actor_role is null then
    raise exception 'Merit staff access denied' using errcode='42501';
  end if;
  if not exists(
    select 1 from public.student_class_memberships m
      join public.classes c on c.id=m.class_id and c.active
      join public.profiles s on s.id=m.student_id and s.active
        and s.role='student'
    where m.student_id=p_student and m.ended_at is null
      and (v_actor_role='admin' or exists(
        select 1 from public.teacher_classes tc where tc.teacher_id=p_actor
          and tc.class_id=m.class_id))
  ) then
    raise exception 'Student is outside teacher scope' using errcode='42501';
  end if;
  with student as materialized (
    select distinct on (s.id) s.id,s.display_name,c.class_name,
      c.merit_pathways_required
    from public.student_class_memberships m
      join public.profiles s on s.id=m.student_id and s.active and s.role='student'
      join public.classes c on c.id=m.class_id and c.active
    where s.id=p_student and m.ended_at is null
      and (v_actor_role='admin' or exists(
        select 1 from public.teacher_classes tc where tc.teacher_id=p_actor
          and tc.class_id=m.class_id))
    order by s.id,c.id
  ), live as materialized (
    select * from public.vocabulary_unit_occurrences
    where active and status='live'
  )
  select jsonb_build_object(
    'students',coalesce((select jsonb_agg(to_jsonb(s)) from student s),'[]'::jsonb),
    'missions',coalesce((select jsonb_agg(to_jsonb(m) order by m.completed_at,m.mission_id)
      from public.vocabulary_missions m where m.student_id=p_student),'[]'::jsonb),
    'mastery',coalesce((select jsonb_agg(jsonb_build_object(
      'studentId',m.student_id,'occurrenceId',m.occurrence_id,
      'contextualEvidence',m.contextual_evidence) order by m.occurrence_id)
      from public.vocabulary_unit_mastery m
      where m.student_id=p_student),'[]'::jsonb),
    'awards',coalesce((select jsonb_agg(jsonb_build_object(
      'student_id',a.student_id,'merit_number',a.merit_number) order by a.merit_number)
      from public.vocabulary_merit_awards a where a.student_id=p_student),'[]'::jsonb),
    'adaptiveCompletions',coalesce((select jsonb_agg(
      jsonb_build_object('student_id',a.student_id,'unit_number',a.unit_number,
      'pathway_id',a.pathway_id,'set_number',a.set_number,
      'route_version',a.route_version,'classification',a.classification,
      'membership_snapshot',c.membership_snapshot) order by a.pathway_id,a.set_number)
      from public.vocabulary_adaptive_completions a
      join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id
      where a.student_id=p_student and c.status='completed_verified'),'[]'::jsonb),
    'setMembers',coalesce((select jsonb_agg(jsonb_build_object(
      'unit_number',m.unit_number,'pathway_id',m.pathway_id,
      'set_number',m.set_number,'occurrence_id',m.occurrence_id)
      order by m.pathway_id,m.set_number,m.position)
      from public.vocabulary_set_members m where m.unit_number=4),'[]'::jsonb),
    'catalogue',jsonb_build_object(
      'occurrences',coalesce((select jsonb_agg(to_jsonb(o)
        order by o.unit_number,o.position_in_unit,o.occurrence_id)
        from live o),'[]'::jsonb),
      'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.vocabulary_id)
        from public.vocabulary_items i where i.status='live'
          and exists(select 1 from live o where o.vocabulary_id=i.vocabulary_id)),'[]'::jsonb),
      'contexts',coalesce((select jsonb_agg(to_jsonb(c) order by c.context_id)
        from public.vocabulary_contexts c join live o on o.occurrence_id=c.occurrence_id
        where c.status='live'),'[]'::jsonb),
      'activities',coalesce((select jsonb_agg(to_jsonb(a) order by a.activity_content_id)
        from public.vocabulary_unit_activities a where a.status='live'
          and exists(select 1 from live o where o.unit_number=a.unit_number)),'[]'::jsonb)
    )
  ) into v_data;
  return v_data || jsonb_build_object('proof',
    encode(sha256(convert_to(v_data::text,'UTF8')),'hex'));
end $$;
revoke all on function public.vocabulary_atomic_merit_inputs(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.vocabulary_atomic_merit_inputs(uuid,uuid)
  to service_role;

create or replace function public.vocabulary_atomic_merit_confirm(
 p_actor uuid,p_student uuid,p_number integer,p_proof text
) returns jsonb language plpgsql volatile security definer
set search_path = '' as $$
declare v_current text; v_highest integer; v_recorded boolean;
begin
 if (select auth.role()) is distinct from 'service_role' then
   raise exception 'Service role required' using errcode='42501';
 end if;
 if p_number is null or p_number < 1 or p_number > 1000
   or p_proof is null or p_proof !~ '^[0-9a-f]{64}$' then
   raise exception 'Invalid merit confirmation' using errcode='22023';
 end if;
 if current_setting('transaction_isolation') <> 'read committed' then
   raise exception 'Read committed isolation required' using errcode='25001';
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('vocabulary_merit:'||p_student::text,0)) then
   raise exception 'Merit confirmation is already in progress' using errcode='55P03';
 end if;
 -- No waiting behind classroom writes; caller can retry a lock conflict.
 -- The locks are acquired ONLY for the short proof-recheck/insert transaction.
 lock table public.profiles,public.student_class_memberships,public.classes,
   public.teacher_classes,public.vocabulary_unit_occurrences,
   public.vocabulary_items,public.vocabulary_contexts,
   public.vocabulary_unit_activities,public.vocabulary_missions,
   public.vocabulary_unit_mastery,public.vocabulary_adaptive_completions,
   public.vocabulary_adaptive_challenges,public.vocabulary_set_members
   in share mode nowait;
 lock table public.vocabulary_merit_awards in share row exclusive mode nowait;
 v_current:=public.vocabulary_atomic_merit_inputs(p_actor,p_student)->>'proof';
 if v_current is distinct from p_proof then
   return jsonb_build_object('changed',true);
 end if;
 select coalesce(max(merit_number),0) into v_highest
 from public.vocabulary_merit_awards where student_id=p_student;
 if p_number>v_highest then
   insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
   values(p_student,p_number,p_actor)
   on conflict (student_id,merit_number) do nothing;
 end if;
 select exists(select 1 from public.vocabulary_merit_awards
   where student_id=p_student and merit_number=p_number) into v_recorded;
 return jsonb_build_object('changed',false,'recorded',v_recorded,
   'highestAwarded',(select coalesce(max(merit_number),0)
     from public.vocabulary_merit_awards where student_id=p_student));
end $$;
revoke all on function public.vocabulary_atomic_merit_confirm(uuid,uuid,integer,text)
  from public,anon,authenticated;
grant execute on function public.vocabulary_atomic_merit_confirm(uuid,uuid,integer,text)
  to service_role;
