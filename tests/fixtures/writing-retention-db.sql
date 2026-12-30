\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create schema auth;
create schema private;
create schema extensions;
create extension pgcrypto with schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table public.profiles(id uuid primary key,role text not null,display_name text,active boolean not null,must_change_password boolean not null default false);
create table public.classes(id uuid primary key,class_name text,active boolean);
create table public.teacher_classes(teacher_id uuid,class_id uuid,primary key(teacher_id,class_id));
create table public.student_class_memberships(id uuid primary key default gen_random_uuid(),student_id uuid,class_id uuid,started_at timestamptz default now(),ended_at timestamptz);
create table public.homework_assignments(id uuid primary key);
create table public.writing_exam_attempts(id uuid primary key default gen_random_uuid(),student_id uuid,app_key text,submitted_at timestamptz,deadline_at timestamptz);
create table public.student_writing_submissions(
 id uuid primary key default gen_random_uuid(), student_id uuid not null references public.profiles(id),app_key text not null,task text not null,response text not null,
 submitted_at timestamptz default now(),task_id text,task_version integer,submission_type text,parent_submission_id uuid,
 unique(id,student_id,app_key,task_id,task_version),
 foreign key(parent_submission_id,student_id,app_key,task_id,task_version) references public.student_writing_submissions(id,student_id,app_key,task_id,task_version),
 check((submission_type is null)=(task_id is null)),check((submission_type is not distinct from 'revision')=(parent_submission_id is not null))
);
grant usage on schema public,auth to authenticated;
insert into public.profiles(id,role,display_name,active) values
 ('00000000-0000-0000-0000-000000000001','student','Synthetic Student A',true),
 ('00000000-0000-0000-0000-000000000002','student','Synthetic Student B',true),
 ('00000000-0000-0000-0000-000000000003','teacher','Synthetic Teacher A',true),
 ('00000000-0000-0000-0000-000000000004','teacher','Synthetic Teacher B',true),
 ('00000000-0000-0000-0000-000000000005','admin','Synthetic Admin',true);
insert into public.classes values('10000000-0000-0000-0000-000000000001','Synthetic A',true),('10000000-0000-0000-0000-000000000002','Synthetic B',true);
insert into public.teacher_classes values ('00000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000002');
insert into public.student_class_memberships(student_id,class_id) values ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002');
