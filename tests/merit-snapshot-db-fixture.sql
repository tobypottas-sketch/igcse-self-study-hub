-- Disposable PostgreSQL database only. Minimal representative schema, no production data.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
grant usage on schema auth to authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.profiles(id uuid primary key,role text,active boolean,must_change_password boolean,display_name text);
create table public.classes(id uuid primary key,active boolean,class_name text,merit_pathways_required int);
create table public.teacher_classes(teacher_id uuid,class_id uuid);
create table public.student_class_memberships(student_id uuid,class_id uuid,ended_at timestamptz);
create table public.vocabulary_unit_occurrences(occurrence_id text primary key,vocabulary_id text,unit_number int,position_in_unit int,active boolean,status text);
create table public.vocabulary_items(vocabulary_id text primary key,status text);
create table public.vocabulary_contexts(context_id text primary key,occurrence_id text,status text);
create table public.vocabulary_unit_activities(activity_content_id text primary key,unit_number int,status text);
create table public.vocabulary_missions(student_id uuid,unit_number int,pathway_id text,pathway_stage text,set_number int,completed_at timestamptz,mission_kind text,outcome text);
create table public.vocabulary_unit_mastery(student_id uuid,occurrence_id text,contextual_evidence jsonb);
create table public.vocabulary_merit_awards(student_id uuid,merit_number int);
grant select on all tables in schema public to authenticated,service_role;
insert into profiles values
 ('00000000-0000-0000-0000-000000000001','teacher',true,false,'T'),
 ('00000000-0000-0000-0000-000000000002','admin',true,false,'A'),
 ('00000000-0000-0000-0000-000000000003','student',true,false,'S1'),
 ('00000000-0000-0000-0000-000000000004','student',true,false,'S2');
insert into classes values ('10000000-0000-0000-0000-000000000001',true,'C1',2),('10000000-0000-0000-0000-000000000002',true,'C2',2);
insert into teacher_classes values ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
insert into student_class_memberships values ('00000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001',null),('00000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000002',null);
