set local lock_timeout = '500ms';
set local statement_timeout = '10s';
-- Candidate migration: isolated merit coverage storage; no learning-table write triggers.
-- Apply only after isolated SQL tests. No existing functions are replaced.
create table public.merit_catalogue_revision (
 singleton boolean primary key default true check(singleton),
 revision uuid not null default gen_random_uuid()
);
insert into public.merit_catalogue_revision(singleton) values(true);
alter table public.merit_catalogue_revision enable row level security;
revoke all on public.merit_catalogue_revision from public,anon,authenticated;
grant select on public.merit_catalogue_revision to authenticated;
grant select,update on public.merit_catalogue_revision to service_role;
create policy merit_revision_staff_read on public.merit_catalogue_revision for select to authenticated
 using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and not p.must_change_password and p.role in ('teacher','admin')));

create table public.merit_catalogue_snapshot (
 singleton boolean primary key default true check(singleton),
 revision uuid not null,
 version text not null check(version='canonical-readiness-v1'),
 coverage jsonb not null check(jsonb_typeof(coverage)='object'),
 generated_at timestamptz not null default now()
);
alter table public.merit_catalogue_snapshot enable row level security;
revoke all on public.merit_catalogue_snapshot from public,anon,authenticated;
grant select on public.merit_catalogue_snapshot to authenticated;
grant select,insert,update on public.merit_catalogue_snapshot to service_role;
create policy merit_snapshot_staff_read on public.merit_catalogue_snapshot for select to authenticated
 using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and not p.must_change_password and p.role in ('teacher','admin')));

-- Only catalogue edits invalidate the snapshot. No triggers on missions,
-- mastery, awards, class memberships or any student learning tables.
create function public.invalidate_merit_catalogue() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
 update public.merit_catalogue_revision set revision=gen_random_uuid() where singleton;
 return null;
end;
$$;
revoke all on function public.invalidate_merit_catalogue() from public,anon,authenticated;
create trigger merit_catalogue_items_changed after insert or update or delete or truncate on public.vocabulary_items
 for each statement execute function public.invalidate_merit_catalogue();
create trigger merit_catalogue_occurrences_changed after insert or update or delete or truncate on public.vocabulary_unit_occurrences
 for each statement execute function public.invalidate_merit_catalogue();
create trigger merit_catalogue_contexts_changed after insert or update or delete or truncate on public.vocabulary_contexts
 for each statement execute function public.invalidate_merit_catalogue();
create trigger merit_catalogue_activities_changed after insert or update or delete or truncate on public.vocabulary_unit_activities
 for each statement execute function public.invalidate_merit_catalogue();

-- Single MVCC statement: export revision and the exact live catalogue together.
create function public.export_merit_catalogue() returns jsonb language sql stable security invoker set search_path='' as $$
 with live as materialized(select * from public.vocabulary_unit_occurrences where active and status='live')
 select jsonb_build_object('revision',r.revision,'catalogue',jsonb_build_object(
 'occurrences',coalesce((select jsonb_agg(to_jsonb(o) order by o.unit_number,o.position_in_unit,o.occurrence_id) from live o),'[]'),
 'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.vocabulary_id) from public.vocabulary_items i where i.status='live' and exists(select 1 from live o where o.vocabulary_id=i.vocabulary_id)),'[]'),
 'contexts',coalesce((select jsonb_agg(to_jsonb(c) order by c.context_id) from public.vocabulary_contexts c join live o on o.occurrence_id=c.occurrence_id where c.status='live'),'[]'),
 'activities',coalesce((select jsonb_agg(to_jsonb(a) order by a.activity_content_id) from public.vocabulary_unit_activities a where a.status='live' and exists(select 1 from live o where o.unit_number=a.unit_number)),'[]')))
 from public.merit_catalogue_revision r where r.singleton;
$$;
revoke all on function public.export_merit_catalogue() from public,anon,authenticated;
grant execute on function public.export_merit_catalogue() to service_role;

-- Trusted publisher only; reject an export invalidated while it was computed.
create function public.publish_merit_catalogue(p_revision uuid,p_version text,p_coverage jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if p_version is distinct from 'canonical-readiness-v1' or jsonb_typeof(p_coverage) is distinct from 'object' then
  raise exception 'Invalid coverage snapshot' using errcode='22023';
 end if;
 perform 1 from public.merit_catalogue_revision where singleton and revision=p_revision for share;
 if not found then return false; end if;
 insert into public.merit_catalogue_snapshot(singleton,revision,version,coverage)
 values(true,p_revision,p_version,p_coverage)
 on conflict(singleton) do update set revision=excluded.revision,version=excluded.version,coverage=excluded.coverage,generated_at=now();
 return true;
end;
$$;
revoke all on function public.publish_merit_catalogue(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.publish_merit_catalogue(uuid,text,jsonb) to service_role;

-- Read-only query. Staff scope is enforced by the existing invoker RPC and RLS.
-- One stable statement sees a consistent revision, snapshot and learner inputs.
create function public.read_fast_merit_inputs(p_all boolean default false) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare actor_role text; result jsonb;
begin
 select p.role::text into actor_role from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password;
 if actor_role is null or actor_role not in ('teacher','admin') or p_all is null or (p_all and actor_role<>'admin') then
  raise exception 'Merit review access denied' using errcode='42501';
 end if;
 select jsonb_build_object('state','ready','version',s.version,'coverage',s.coverage,
   'inputs',public.merit_review_inputs(p_all,null,false) || jsonb_build_object('occurrences',
   coalesce((select jsonb_agg(jsonb_build_object('occurrence_id',o.occurrence_id,'unit_number',o.unit_number,'vocabulary_id',o.vocabulary_id)) from public.vocabulary_unit_occurrences o where o.active and o.status='live'),'[]')))
 into result from public.merit_catalogue_snapshot s join public.merit_catalogue_revision r on r.singleton=s.singleton and r.revision=s.revision
 where s.singleton and s.version='canonical-readiness-v1';
 return coalesce(result,jsonb_build_object('state','stale'));
end;
$$;
revoke all on function public.read_fast_merit_inputs(boolean) from public,anon;
grant execute on function public.read_fast_merit_inputs(boolean) to authenticated;
