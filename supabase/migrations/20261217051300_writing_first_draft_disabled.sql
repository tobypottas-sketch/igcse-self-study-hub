-- Disabled first-draft capture, dependent on the writing homework contract (#948).
-- No backfill, new student activation, extra copy of writing, or deletion.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
alter table private.writing_retention_policy add column first_draft_enabled boolean not null default false;
alter table private.writing_retention_policy add constraint writing_capture_requires_homework
 check(not first_draft_enabled or (enabled and homework_enabled));
create function private.writing_capture_reset() returns trigger language plpgsql set search_path='' as $$
begin
 if not new.enabled or not new.homework_enabled then new.first_draft_enabled:=false; end if;
 return new;
end $$;
revoke all on function private.writing_capture_reset() from public,anon,authenticated;
create trigger writing_retention_z_capture_reset before update on private.writing_retention_policy
 for each row execute function private.writing_capture_reset();
create function private.writing_capture_enabled() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled and homework_enabled and first_draft_enabled from private.writing_retention_policy where singleton),false)
$$;
revoke all on function private.writing_capture_enabled() from public,anon,authenticated;
create function public.writing_first_draft_status() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(private.current_role()::text='student',false) and private.writing_capture_enabled()
$$;
revoke all on function public.writing_first_draft_status() from public,anon;
grant execute on function public.writing_first_draft_status() to authenticated;
create table private.writing_first_draft_sessions (
 id uuid primary key default gen_random_uuid(),
 student_id uuid not null references public.profiles(id),
 assignment_id uuid not null references public.homework_assignments(id),
 opened_at timestamptz not null default clock_timestamp(),
 request_id uuid,
 submission_id uuid unique references private.writing_retained_versions(submission_id),
 capture_id uuid unique,
 captured_at timestamptz,
 assessment_digest text check(assessment_digest ~ '^[0-9a-f]{64}$'),
 unique(student_id,assignment_id),
 check((submission_id is null and capture_id is null and captured_at is null and assessment_digest is null)
 or (submission_id is not null and capture_id is not null and request_id is not null and captured_at is not null and assessment_digest is not null))
);
alter table private.writing_first_draft_sessions enable row level security;
revoke all on private.writing_first_draft_sessions from public,anon,authenticated;
-- Check current eligibility, not just an old session. Does not attest external independence.
create function private.writing_capture_assignment(p_actor uuid,p_assignment uuid) returns public.homework_assignments
language plpgsql security definer set search_path='' as $$
declare a public.homework_assignments;
begin
 if not private.writing_capture_enabled() then raise exception 'WRITING_FIRST_DRAFT_DISABLED' using errcode='42501'; end if;
 select h.* into a from public.homework_assignments h
 join public.homework_recipients r on r.assignment_id=h.id and r.student_id=p_actor
 join public.student_class_memberships m on m.id=r.membership_id and m.student_id=p_actor and m.class_id=h.class_id
 join public.classes c on c.id=h.class_id and c.active
 where h.id=p_assignment and h.module='writing' and h.assigned_at<=statement_timestamp()
 and h.archived_at is null and h.cancelled_at is null and m.started_at<=statement_timestamp() and m.ended_at is null
 for share of h,m,c;
 if not found or exists(select 1 from public.writing_exam_attempts e where e.student_id=p_actor and e.app_key=a.writing_app and e.submitted_at is null and e.deadline_at>now()) then
  raise exception 'WRITING_CAPTURE_ACCESS_DENIED' using errcode='42501';
 end if;
 return a;
end $$;
revoke all on function private.writing_capture_assignment(uuid,uuid) from public,anon,authenticated;
create function public.writing_first_draft_begin(p_assignment uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('student'); sid uuid;
begin
 perform private.writing_capture_assignment(actor,p_assignment);
 perform pg_advisory_xact_lock(hashtextextended('draft:'||actor::text||':'||p_assignment::text,0));
 select id into sid from private.writing_first_draft_sessions where student_id=actor and assignment_id=p_assignment;
 if sid is not null then return sid; end if;
 -- Historical submissions are never reclassified as first drafts.
 if exists(select 1 from private.writing_retained_versions v where v.student_id=actor and v.assignment_id=p_assignment) then raise exception 'WRITING_PRIOR_SUBMISSION'; end if;
 insert into private.writing_first_draft_sessions(student_id,assignment_id) values(actor,p_assignment) returning id into sid;
 return sid;
end $$;
revoke all on function public.writing_first_draft_begin(uuid) from public,anon;
grant execute on function public.writing_first_draft_begin(uuid) to authenticated;

-- When enabled, exact new homework roots cannot bypass the capture RPC.
-- The server-only request reservation is set and consumed inside one transaction.
create function private.writing_capture_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if private.writing_capture_enabled() and new.assignment_id is not null and
 exists(select 1 from public.student_writing_submissions s where s.id=new.submission_id and s.parent_submission_id is null) then
  if new.assessment_status<>'unassessed' or not exists(select 1 from private.writing_first_draft_sessions d
   where d.student_id=new.student_id and d.assignment_id=new.assignment_id and d.request_id=new.request_id and d.submission_id is null)
  then raise exception 'WRITING_FIRST_DRAFT_REQUIRED' using errcode='42501'; end if;
 end if;
 return new;
end $$;
revoke all on function private.writing_capture_guard() from public,anon,authenticated;
create trigger writing_first_draft_guard before insert on private.writing_retained_versions
 for each row execute function private.writing_capture_guard();

create function public.writing_first_draft_capture(p_session uuid,p_request uuid,p_response text,p_sections jsonb default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('student'); d private.writing_first_draft_sessions; a public.homework_assignments;
 sid uuid; digest text; prior text;
begin
 if p_request is null or p_response is null or length(btrim(p_response))=0 or length(p_response)>30000 then raise exception 'INVALID_WRITING_SUBMISSION'; end if;
 select * into d from private.writing_first_draft_sessions where id=p_session and student_id=actor for update;
 if not found then raise exception 'WRITING_CAPTURE_ACCESS_DENIED' using errcode='42501'; end if;
 a:=private.writing_capture_assignment(actor,d.assignment_id);
 digest:=encode(extensions.digest(convert_to(private.writing_section_text(a.writing_app,p_sections,p_response),'UTF8'),'sha256'),'hex');
 if d.submission_id is not null then
  select response into prior from public.student_writing_submissions where id=d.submission_id and student_id=actor;
  if d.request_id is distinct from p_request or prior is distinct from p_response or d.assessment_digest is distinct from digest then
   raise exception 'WRITING_CAPTURE_CONFLICT'; end if;
 else
  if exists(select 1 from private.writing_retained_versions v where v.student_id=actor and v.assignment_id=d.assignment_id) then raise exception 'WRITING_PRIOR_SUBMISSION'; end if;
  update private.writing_first_draft_sessions set request_id=p_request where id=d.id;
  sid:=public.writing_submit_version(p_request,a.writing_app,a.writing_task,p_response,a.writing_task_id,a.writing_task_version,null,a.id,null,null,p_sections);
  update private.writing_first_draft_sessions set submission_id=sid,capture_id=gen_random_uuid(),captured_at=clock_timestamp(),assessment_digest=digest
   where id=d.id returning * into d;
 end if;
 return jsonb_build_object('submissionId',d.submission_id,'captureId',d.capture_id,'requestId',d.request_id,'sessionId',d.id,
  'assignmentId',d.assignment_id,'capturedAt',d.captured_at,'condition','pre_feedback_capture');
end $$;
revoke all on function public.writing_first_draft_capture(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.writing_first_draft_capture(uuid,uuid,text,jsonb) to authenticated;

-- Worker calls with the authenticated student JWT, before quota or AI processing.
-- The proof is not a mark or a guarantee that no external help was used.
create function public.writing_first_draft_feedback_allowed(p_capture uuid,p_session uuid,p_assignment uuid,p_app text,p_task text,p_task_id text,p_task_version integer,p_assessment_digest text)
 returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('student'); a public.homework_assignments;
begin
 a:=private.writing_capture_assignment(actor,p_assignment);
 return a.writing_app=p_app and a.writing_task=p_task and a.writing_task_id=p_task_id and a.writing_task_version=p_task_version
 and exists(select 1 from private.writing_first_draft_sessions d where d.student_id=actor and d.assignment_id=p_assignment
 and d.id=p_session and d.capture_id=p_capture and d.submission_id is not null and d.assessment_digest=p_assessment_digest);
end $$;
revoke all on function public.writing_first_draft_feedback_allowed(uuid,uuid,uuid,text,text,text,integer,text) from public,anon;
grant execute on function public.writing_first_draft_feedback_allowed(uuid,uuid,uuid,text,text,text,integer,text) to authenticated;
-- No historical relabelling or inferred scores. A bounded staff-only criterion record,
-- separate from comparable supervised attainment and from AI-estimated feedback.
create function public.writing_staff_criterion_history(p_class uuid,p_student uuid,p_from timestamptz,p_until timestamptz)
 returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('staff'); result jsonb;
begin
 if not private.writing_capture_enabled() then raise exception 'WRITING_FIRST_DRAFT_DISABLED' using errcode='42501'; end if;
 if p_class is null or p_student is null or p_from is null or p_until is null or p_from>=p_until or p_until-p_from>interval '366 days' then
  raise exception 'INVALID_WRITING_HISTORY_RANGE'; end if;
 -- Current authorised class/student only, including an empty history.
 if not exists(select 1 from public.student_class_memberships m join public.classes c on c.id=m.class_id and c.active
 join public.profiles p on p.id=m.student_id and p.active
 where m.class_id=p_class and m.student_id=p_student and m.ended_at is null
 and (exists(select 1 from public.profiles x where x.id=actor and x.role::text='admin') or
 exists(select 1 from public.teacher_classes tc where tc.teacher_id=actor and tc.class_id=m.class_id))) then
  raise exception 'WRITING_ACCESS_DENIED' using errcode='42501';
 end if;
 with bounded as (
 select s.id submission_id,s.app_key,s.task_id,s.task_version,s.submitted_at,
 case when s.parent_submission_id is not null then 'revision'
      when d.submission_id is not null then 'pre_feedback_capture'
      else v.condition end condition,
 case when latest.returned then latest.content end content,
 case when latest.returned then latest.language end language
 from private.writing_retained_versions v join public.student_writing_submissions s on s.id=v.submission_id
 left join private.writing_first_draft_sessions d on d.submission_id=v.submission_id
 left join lateral (select r.returned,r.content,r.language from private.writing_teacher_reviews r where r.submission_id=s.id
 order by r.created_at desc,r.id desc limit 1) latest on true
 where v.student_id=p_student and v.class_id=p_class and s.submitted_at>=p_from and s.submitted_at<p_until
 and private.writing_staff_can_read(actor,v.submission_id)
 order by s.submitted_at desc,s.id desc limit 101
 ), numbered as (select *,row_number() over(order by submitted_at desc,submission_id desc) rn from bounded)
 select jsonb_build_object('truncated',count(*)>100,'rows',coalesce(jsonb_agg(to_jsonb(numbered)-'rn' order by submitted_at,submission_id) filter(where rn<=100),'[]'::jsonb)) into result from numbered;
 return result;
end $$;
revoke all on function public.writing_staff_criterion_history(uuid,uuid,timestamptz,timestamptz) from public,anon;
grant execute on function public.writing_staff_criterion_history(uuid,uuid,timestamptz,timestamptz) to authenticated;

commit;
