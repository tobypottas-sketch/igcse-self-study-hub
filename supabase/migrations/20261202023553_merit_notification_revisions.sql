-- Conditional notifier reads. Keep the original RPC available during rollout.
begin;
set local lock_timeout = '500ms';
create table private.merit_notification_revisions (
  student_id uuid not null,
  source text not null,
  revision uuid not null,
  primary key (student_id, source)
);
alter table private.merit_notification_revisions enable row level security;
revoke all on private.merit_notification_revisions from public, anon, authenticated;
grant select on private.merit_notification_revisions to authenticated;
create policy merit_notification_revision_staff on private.merit_notification_revisions
  for select to authenticated using (
    (select exists (select 1 from public.profiles actor
      where actor.id=auth.uid() and actor.active and not actor.must_change_password))
    and ((select private.current_role()) = 'admin'
      or ((select private.current_role()) = 'teacher'
        and (source = 'truncate' or private.teacher_can_access_student(student_id))))
  );

-- Only these triggers can mutate revisions. The marker is updated in the same
-- transaction as its evidence. Different students and evidence tables never
-- write the same row. TRUNCATE uses a separate administrative-only marker.
create function private.bump_merit_notification_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  old_student uuid;
  new_student uuid;
  affected uuid;
begin
  if tg_op = 'TRUNCATE' then
    insert into private.merit_notification_revisions values
      ('00000000-0000-0000-0000-000000000000', 'truncate', gen_random_uuid())
    on conflict (student_id, source) do update set revision=excluded.revision;
    return null;
  end if;

  if tg_op <> 'INSERT' then
    if tg_table_name = 'vocabulary_missions' then
      if old.outcome='pass' and old.mission_kind='pathway' and old.completed_at is not null then
        old_student := old.student_id;
      end if;
    elsif tg_table_name = 'vocabulary_unit_mastery' then
      if old.contextual_evidence ?| array['pathwayProgress','pathway_progress'] then
        old_student := old.student_id;
      end if;
    else
      old_student := old.student_id;
    end if;
  end if;

  if tg_op <> 'DELETE' then
    if tg_table_name = 'vocabulary_missions' then
      if new.outcome='pass' and new.mission_kind='pathway' and new.completed_at is not null then
        new_student := new.student_id;
      end if;
    elsif tg_table_name = 'vocabulary_unit_mastery' then
      if new.contextual_evidence ?| array['pathwayProgress','pathway_progress'] then
        new_student := new.student_id;
      end if;
    else
      new_student := new.student_id;
    end if;
  end if;

  for affected in
    select distinct id from unnest(array[old_student,new_student]) as members(id)
    where id is not null order by id
  loop
    insert into private.merit_notification_revisions values (affected,tg_table_name,gen_random_uuid())
    on conflict (student_id, source) do update set revision=excluded.revision;
  end loop;
  return null;
end;
$$;
revoke all on function private.bump_merit_notification_revision() from public, anon, authenticated;

create trigger merit_notification_mastery_insert_delete
after insert or delete on public.vocabulary_unit_mastery
for each row execute function private.bump_merit_notification_revision();
create trigger merit_notification_mastery_update
after update on public.vocabulary_unit_mastery for each row
when ((old.student_id,old.occurrence_id,old.contextual_evidence)
      is distinct from (new.student_id,new.occurrence_id,new.contextual_evidence))
execute function private.bump_merit_notification_revision();
create trigger merit_notification_missions
after insert or update or delete on public.vocabulary_missions
for each row execute function private.bump_merit_notification_revision();
create trigger merit_notification_awards
after insert or update or delete on public.vocabulary_merit_awards
for each row execute function private.bump_merit_notification_revision();
create trigger merit_notification_truncate after truncate on public.vocabulary_unit_mastery
for each statement execute function private.bump_merit_notification_revision();
create trigger merit_notification_truncate after truncate on public.vocabulary_missions
for each statement execute function private.bump_merit_notification_revision();
create trigger merit_notification_truncate after truncate on public.vocabulary_merit_awards
for each statement execute function private.bump_merit_notification_revision();

create function public.read_conditional_merit_inputs(p_all boolean default false, p_revision text default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  catalogue jsonb;
  scope_revision text;
  roster jsonb;
  roster_ids uuid[];
  revision text;
  result jsonb;
begin
  select p.role::text into actor_role from public.profiles p
  where p.id=actor and p.active and not p.must_change_password and p.role in ('teacher','admin');
  if actor_role is null or p_all is null or (p_all and actor_role <> 'admin') then
    raise exception 'Merit review access denied' using errcode='42501';
  end if;

  -- Match the roster projection in vocabulary_merit_scoped_inputs_v3.
  -- Recompute authorisation and scope even when the evidence markers match.
  with assigned as materialized (
    select c.id from public.teacher_classes tc
    join public.classes c on c.id=tc.class_id and c.active
    where tc.teacher_id=actor
  ), scoped as materialized (
    select distinct on (p.id) p.id,p.display_name,c.id as class_id,c.class_name,c.merit_pathways_required
    from public.student_class_memberships m
    join public.profiles p on p.id=m.student_id and p.active and p.role='student'
    join public.classes c on c.id=m.class_id and c.active
    where m.ended_at is null and (p_all or exists(select 1 from assigned x where x.id=c.id))
    order by p.id,c.id
  )
  select
    encode(sha256(convert_to(jsonb_build_array('merit-scope-v1',actor,actor_role,p_all,
      (select jsonb_agg(id order by id) from assigned),
      jsonb_agg(jsonb_build_array(s.id,s.class_id) order by s.id)
    )::text,'UTF8')),'hex'),
    jsonb_agg(to_jsonb(s) order by s.id),
    array_agg(s.id)
  into scope_revision, roster, roster_ids
  from scoped s;

  -- Report a scope change before touching evidence. A subsequent timeout
  -- must not leave a prior roster visible after access changes.
  if p_revision ~ '^[0-9a-f]{64}[.][0-9a-f]{64}$'
    and split_part(p_revision,'.',1) <> scope_revision then
    return jsonb_build_object('state','scope_changed');
  end if;

  select jsonb_build_array(s.revision,s.version,s.coverage) into catalogue
  from public.merit_catalogue_snapshot s
  join public.merit_catalogue_revision r on r.singleton=s.singleton and r.revision=s.revision
  where s.singleton and s.version='canonical-readiness-v1';
  if catalogue is null then
    return jsonb_build_object('state','stale');
  end if;

  select scope_revision || '.' || encode(sha256(convert_to(jsonb_build_array(
    'merit-evidence-v1',catalogue,roster,
    (select jsonb_agg(jsonb_build_array(r.student_id,r.source,r.revision) order by r.student_id,r.source)
     from private.merit_notification_revisions r where r.student_id=any(roster_ids)
       and r.source<>'truncate'),
    (select r.revision from private.merit_notification_revisions r
      where r.student_id='00000000-0000-0000-0000-000000000000' and r.source='truncate'),
    -- Adaptive evidence is sparse. Hash its exact source rows directly so
    -- challenge corrections need no extra writes or same-student locks.
    (select jsonb_agg(jsonb_build_array(to_jsonb(a),c.status,c.membership_snapshot)
             order by a.challenge_id)
     from public.vocabulary_adaptive_completions a
     join public.vocabulary_adaptive_challenges c on c.challenge_id=a.challenge_id
     where a.student_id=any(roster_ids))
  )::text,'UTF8')),'hex') into revision;

  if revision = p_revision then
    return jsonb_build_object('state','unchanged','revision',revision);
  end if;

  result := public.read_fast_merit_inputs(p_all);
  if result->>'state' = 'ready' then
    return result || jsonb_build_object('revision',revision);
  end if;
  return result;
end;
$$;
revoke all on function public.read_conditional_merit_inputs(boolean,text) from public, anon;
grant execute on function public.read_conditional_merit_inputs(boolean,text) to authenticated;
commit;
