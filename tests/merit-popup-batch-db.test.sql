-- Run only in a disposable database with a test auth.uid() implementation.
do $$ begin
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated;
\ir ../supabase/migrations/20261013101928_self_study_foundation.sql
\ir ../supabase/migrations/20261022120000_vocabulary_merit_awards.sql

insert into auth.users
select ('a0000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid from generate_series(1,11) n;
insert into public.profiles(id,role,display_name,school_email)
select id,case when right(id::text,2) in ('01','11') then 'teacher' else 'student' end::public.user_role,
  id::text,id::text || '@test.invalid' from auth.users;
insert into public.classes(id,class_name)
select ('b0000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'Class ' || n from generate_series(1,3) n;
insert into public.teacher_classes(teacher_id,class_id) values
 ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001'),
 ('a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002');
insert into public.student_class_memberships(student_id,class_id)
select id, ('b0000000-0000-4000-8000-' || lpad(
  (case when right(id::text,2)::int=10 then 3 when right(id::text,2)::int<6 then 1 else 2 end)::text,12,'0'))::uuid
from public.profiles where role='student';

set request.jwt.claim.sub='a0000000-0000-4000-8000-000000000001';
set role authenticated;
do $$
declare
  teacher constant uuid := 'a0000000-0000-4000-8000-000000000001';
  allowed constant uuid := 'a0000000-0000-4000-8000-000000000002';
  outside constant uuid := 'a0000000-0000-4000-8000-000000000010';
  affected int;
  started timestamptz;
begin
  started := clock_timestamp();
  insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
  select id,n,teacher from public.profiles cross join generate_series(1,8) n where role='student'
  on conflict(student_id,merit_number) do nothing;
  get diagnostics affected=row_count;
  if affected<>64 then raise exception 'Expected 64 confirmations, got %',affected; end if;
  raise notice '64-row confirmation took % ms inside disposable PostgreSQL', extract(epoch from clock_timestamp()-started)*1000;
  insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
  select id,n,teacher from public.profiles cross join generate_series(1,8) n where role='student'
  on conflict(student_id,merit_number) do nothing;
  get diagnostics affected=row_count;
  if affected<>0 then raise exception 'Retry created duplicate rows'; end if;
  begin
    insert into public.vocabulary_merit_awards(student_id,merit_number,awarded_by)
    values (allowed,9,teacher),(outside,1,teacher)
    on conflict(student_id,merit_number) do nothing;
    raise exception 'Out-of-class batch was accepted';
  exception when insufficient_privilege then null;
  end;
  if exists(select from public.vocabulary_merit_awards where merit_number=9) then
    raise exception 'Mixed permitted/denied batch partially committed';
  end if;
  perform set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000011',true);
  begin
    insert into public.vocabulary_merit_awards values (allowed,9,teacher,default)
      on conflict(student_id,merit_number) do nothing;
    raise exception 'Changed actor was accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

update public.profiles set active=false where id='a0000000-0000-4000-8000-000000000001';
set request.jwt.claim.sub='a0000000-0000-4000-8000-000000000001';
set role authenticated;
do $$ begin
  begin
    insert into public.vocabulary_merit_awards values
      ('a0000000-0000-4000-8000-000000000002',9,'a0000000-0000-4000-8000-000000000001',default)
      on conflict(student_id,merit_number) do nothing;
    raise exception 'Inactive teacher was accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.vocabulary_merit_awards)<>64 then
    raise exception 'Invalid write changed the set of stored awards';
  end if;
end $$;
