-- Disposable PostgreSQL-only candidate merit award harness.
-- Loaded after tests/merit-snapshot-db-fixture.sql, never production.
create function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claim.role',true),'')
$$;
alter table public.vocabulary_missions add column mission_id uuid not null default gen_random_uuid();
alter table public.vocabulary_merit_awards add column awarded_by uuid;
alter table public.vocabulary_merit_awards add column awarded_at timestamptz default now();
alter table public.vocabulary_merit_awards add primary key(student_id,merit_number);
create table public.vocabulary_adaptive_challenges(
 challenge_id uuid primary key,student_id uuid, status text,
 membership_snapshot text[] not null
);
create table public.vocabulary_adaptive_completions(
 challenge_id uuid primary key,student_id uuid,unit_number int,
 pathway_id text,set_number int,route_version int,classification text
);
create table public.vocabulary_set_members(
 unit_number int,pathway_id text,set_number int,position int,occurrence_id text
);
grant select on public.vocabulary_adaptive_challenges,
  public.vocabulary_adaptive_completions,public.vocabulary_set_members
  to authenticated,service_role;
grant insert on public.vocabulary_merit_awards to service_role;
insert into public.vocabulary_missions
 (student_id,unit_number,pathway_id,pathway_stage,set_number,completed_at,mission_kind,outcome)
 values
 ('00000000-0000-0000-0000-000000000003',4,'meaning','recognise',1,now(),'pathway','pass'),
 ('00000000-0000-0000-0000-000000000003',4,'meaning','match',1,now(),'pathway','pass'),
 ('00000000-0000-0000-0000-000000000003',4,'meaning','apply',1,now(),'pathway','pass');
