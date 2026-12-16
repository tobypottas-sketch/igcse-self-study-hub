-- Disabled, additive infrastructure. No data backfill, deletion schedule or activation.
begin;
create table private.writing_retention_policy (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  approval_reference text,
  retention_mode text not null default 'pending' check(retention_mode in ('pending','enrolment','fixed_days')),
  retention_days integer check(retention_days between 1 and 3650),
  receipt_secret text,
  check(not enabled or (nullif(btrim(approval_reference),'') is not null and retention_mode<>'pending'
    and (retention_mode<>'fixed_days' or retention_days is not null) and length(receipt_secret)>=32 and receipt_secret is not null))
);
insert into private.writing_retention_policy(singleton) values(true);
alter table private.writing_retention_policy enable row level security;
revoke all on private.writing_retention_policy from public,anon,authenticated;

-- Existing submissions remain the canonical exact writing record. Only new explicitly submitted
-- versions receive metadata. No marks are invented for legacy rows.
create table private.writing_retained_versions (
  submission_id uuid primary key references public.student_writing_submissions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  class_id uuid not null references public.classes(id),
  request_id uuid not null,
  assignment_id uuid references public.homework_assignments(id),
  assessment_status text not null check(assessment_status in ('unassessed','partial','assessed')),
  ai_content integer check(ai_content between 0 and 6),
  ai_language integer check(ai_language between 0 and 9),
  ai_total integer generated always as (ai_content+ai_language) stored,
  ai_feedback jsonb,
  ai_provenance jsonb,
  condition text not null check(condition in ('practice_unknown','assisted')),
  unique(student_id, request_id),
  check((assessment_status='assessed' and ai_content is not null and ai_language is not null)
     or (assessment_status<>'assessed' and ai_content is null and ai_language is null)),
  check((assessment_status='unassessed' and ai_feedback is null and ai_provenance is null)
     or (assessment_status<>'unassessed' and ai_feedback is not null and ai_provenance is not null))
);
create index writing_retained_class_idx on private.writing_retained_versions(class_id,submission_id);
create index writing_retained_student_idx on private.writing_retained_versions(student_id,submission_id);
alter table private.writing_retained_versions enable row level security;
revoke all on private.writing_retained_versions from public,anon,authenticated;

-- Immutable event per exact version and authorised teacher. The existing staff notification UI
-- may read these via scoped RPC only. No writing or feedback in events.
create table private.writing_submission_events (
  submission_id uuid not null references private.writing_retained_versions(submission_id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  primary key(submission_id,teacher_id)
);
create index writing_event_teacher_idx on private.writing_submission_events(teacher_id,created_at desc);
alter table private.writing_submission_events enable row level security;
revoke all on private.writing_submission_events from public,anon,authenticated;

create table private.writing_teacher_reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references private.writing_retained_versions(submission_id) on delete cascade,
  teacher_id uuid not null references public.profiles(id),
  request_id uuid not null,
  content integer not null check(content between 0 and 6),
  language integer not null check(language between 0 and 9),
  total integer generated always as (content+language) stored,
  feedback text not null check(length(btrim(feedback)) between 1 and 4000),
  returned boolean not null,
  created_at timestamptz not null default now(),
  unique(teacher_id,request_id)
);
create index writing_reviews_version_idx on private.writing_teacher_reviews(submission_id,created_at desc);
alter table private.writing_teacher_reviews enable row level security;
revoke all on private.writing_teacher_reviews from public,anon,authenticated;

create function private.writing_retention_enabled() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled from private.writing_retention_policy where singleton),false)
$$;
revoke all on function private.writing_retention_enabled() from public,anon,authenticated;

create function public.writing_retention_status() returns boolean language sql stable security definer set search_path='' as $$
 select private.writing_retention_enabled() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and not p.must_change_password)
$$;
revoke all on function public.writing_retention_status() from public,anon;
grant execute on function public.writing_retention_status() to authenticated;

create function private.writing_actor(p_role text) returns uuid language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if not private.writing_retention_enabled() then raise exception 'WRITING_RETENTION_DISABLED' using errcode='42501'; end if;
 if actor is null or not exists(select 1 from public.profiles p where p.id=actor and p.active and not p.must_change_password
  and (p.role::text=p_role or (p_role='staff' and p.role::text in ('teacher','admin')))) then
  raise exception 'WRITING_ACCESS_DENIED' using errcode='42501'; end if;
 return actor;
end $$;
revoke all on function private.writing_actor(text) from public,anon,authenticated;

create function private.writing_staff_can_read(p_actor uuid,p_version uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.writing_retained_versions v join public.profiles p on p.id=p_actor
   where v.submission_id=p_version and p.active and not p.must_change_password and
   (p.role::text='admin' or (p.role::text='teacher' and exists(select 1 from public.teacher_classes tc
   join public.student_class_memberships m on m.class_id=tc.class_id and m.student_id=v.student_id and m.ended_at is null
   join public.classes c on c.id=tc.class_id and c.active
   join public.profiles sp on sp.id=m.student_id and sp.active
   where tc.teacher_id=p_actor and tc.class_id=v.class_id))))
$$;
revoke all on function private.writing_staff_can_read(uuid,uuid) from public,anon,authenticated;

-- Read-only guard for Worker before any new receipt-enabled assessment.
create function public.writing_retention_feedback_allowed(p_app text) returns boolean language sql stable security definer set search_path='' as $$
 select private.writing_retention_enabled() and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role::text='student' and p.active and not p.must_change_password)
 and p_app in ('email_writing','review_writing','essay_writing')
 and not exists(select 1 from public.writing_exam_attempts a where a.student_id=auth.uid() and a.app_key=p_app and a.submitted_at is null and a.deadline_at>now())
$$;
revoke all on function public.writing_retention_feedback_allowed(text) from public,anon;
grant execute on function public.writing_retention_feedback_allowed(text) to authenticated;

-- Signed receipt is optional. HMAC covers exact UTF-8 task/response digests, verified student,
-- app, provenance, feedback and expiry. Only the Worker and private DB configuration hold key.
create function private.writing_verify_receipt(p_actor uuid,p_app text,p_task text,p_response text,p_receipt text,p_mac text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare claims jsonb; secret text; expected text;
begin
 if p_receipt is null and p_mac is null then return null; end if;
 if p_receipt is null or p_mac is null or length(p_receipt)>24000 or p_mac !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_WRITING_RECEIPT'; end if;
 select receipt_secret into secret from private.writing_retention_policy where singleton and enabled;
 if secret is null or length(secret)<32 then raise exception 'INVALID_WRITING_RECEIPT'; end if;
 expected:=encode(extensions.hmac(convert_to(p_receipt,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 if expected<>p_mac then raise exception 'INVALID_WRITING_RECEIPT'; end if;
 claims:=p_receipt::jsonb;
 if claims->>'version' is distinct from '1' or claims->>'studentId' is distinct from p_actor::text or claims->>'appKey' is distinct from p_app
 or claims->>'taskDigest' is distinct from encode(extensions.digest(convert_to(p_task,'UTF8'),'sha256'),'hex')
 or claims->>'responseDigest' is distinct from encode(extensions.digest(convert_to(p_response,'UTF8'),'sha256'),'hex')
 or (claims->>'expiresAt')::timestamptz<now() or (claims->>'assessedAt')::timestamptz>now()+interval '1 minute'
 or claims->>'expiresAt' is null or claims->>'assessedAt' is null
 or claims->>'rubricVersion' is null or claims->>'model' is null or claims->>'promptVersion' is null
 or jsonb_typeof(claims->'feedback') is distinct from 'object'
 or (claims->>'status') not in ('assessed','partial') or claims->>'status' is null then raise exception 'INVALID_WRITING_RECEIPT'; end if;
 if claims->>'status'='assessed' and (
  coalesce((claims->'feedback'->'scores'->>'content')::integer,-1) not between 0 and 6 or
  coalesce((claims->'feedback'->'scores'->>'language')::integer,-1) not between 0 and 9 or
  (claims->'feedback'->'scores'->>'total')::integer is distinct from
  ((claims->'feedback'->'scores'->>'content')::integer+(claims->'feedback'->'scores'->>'language')::integer)
 ) then raise exception 'INVALID_WRITING_RECEIPT'; end if;
 return claims;
end $$;
revoke all on function private.writing_verify_receipt(uuid,text,text,text,text,text) from public,anon,authenticated;

-- The server reconstructs the assessment text from the exact submitted sections.
-- Email names in the signature are intentionally masked before AI; the saved writing remains exact.
create function private.writing_section_text(p_app text,p_sections jsonb,p_exact text)
returns text language plpgsql immutable set search_path='' as $$
declare original text; assessed text; sig text; closing text; n integer; 
begin
 if p_sections is null then return p_exact; end if;
 if jsonb_typeof(p_sections)<>'array' then raise exception 'INVALID_WRITING_SECTIONS'; end if;
 n:=jsonb_array_length(p_sections);
 if n not between 1 and 30 or (p_app='email_writing' and n<>6) or (p_app='essay_writing' and n<>4)
 or exists(select 1 from jsonb_array_elements(p_sections) q(v) where jsonb_typeof(v)<>'string') then raise exception 'INVALID_WRITING_SECTIONS'; end if;
 select string_agg(v,chr(10)||chr(10) order by ord) into original
 from jsonb_array_elements_text(p_sections) with ordinality as q(v,ord) where v~'[^[:space:]]';
 if original is distinct from p_exact then raise exception 'INVALID_WRITING_SECTIONS'; end if;
 select string_agg(regexp_replace(v,'^[[:space:]]+|[[:space:]]+$','','g'),chr(10)||chr(10) order by ord) into assessed
 from jsonb_array_elements_text(p_sections) with ordinality as q(v,ord) where v~'[^[:space:]]' and (p_app<>'email_writing' or ord<>6);
 if p_app='email_writing' then
  sig:=p_sections->>5;
  if sig~'[^[:space:]]' then
   select regexp_replace(line,'^[[:space:]]+|[[:space:]]+$','','g') into closing
   from regexp_split_to_table(sig,E'\\r?\\n') with ordinality as q(line,ord)
   where regexp_replace(line,'^[[:space:]]+|[[:space:]]+$','','g') ~* '^((best|kind|warm|many)[[:space:]]+)?(wishes|regards|thanks)[[:space:]]*,$|^(yours|love|lots of love|cheers|see you soon|take care|speak soon|write soon|your friend)[[:space:]]*,$'
   order by ord limit 1;
   assessed:=concat_ws(chr(10)||chr(10),assessed,case when closing is null then '[Name]' else closing||chr(10)||'[Name]' end);
  end if;
 end if;
 return coalesce(assessed,'');
end $$;
revoke all on function private.writing_section_text(text,jsonb,text) from public,anon,authenticated;

create function public.writing_submit_version(p_request_id uuid,p_app text,p_task text,p_response text,
 p_task_id text default null,p_task_version integer default null,p_parent uuid default null,
 p_assignment uuid default null,p_receipt text default null,p_mac text default null,p_sections jsonb default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('student'); cls uuid; previous uuid; claims jsonb;
  sid uuid; existing public.student_writing_submissions%rowtype; parent_meta private.writing_retained_versions%rowtype;
begin
 if p_request_id is null or p_app not in ('email_writing','review_writing','essay_writing') or p_app is null
 or p_task is null or length(btrim(p_task))<1 or length(p_task)>12000
 or p_response is null or length(btrim(p_response))<1 or length(p_response)>30000
 or (p_task_id is null)<>(p_task_version is null) or (p_task_id is not null and p_task_id !~ '^[a-z0-9][a-z0-9_-]{0,79}$') or p_task_version<1 then raise exception 'INVALID_WRITING_SUBMISSION'; end if;
 if p_task_id is null then p_task_id:='custom_'||encode(extensions.digest(convert_to(p_task,'UTF8'),'sha256'),'hex'); p_task_version:=1; end if;
 -- Serialize retry on the exact student/request key; no global lock.
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_request_id::text,0));
 select v.submission_id into previous from private.writing_retained_versions v where v.student_id=actor and v.request_id=p_request_id;
 if previous is not null then
  select * into existing from public.student_writing_submissions where id=previous;
  if existing.app_key is distinct from p_app or existing.task is distinct from p_task or existing.response is distinct from p_response
     or existing.task_id is distinct from p_task_id or existing.task_version is distinct from p_task_version or existing.parent_submission_id is distinct from p_parent
     or (select assignment_id from private.writing_retained_versions where submission_id=previous) is distinct from p_assignment then raise exception 'WRITING_REQUEST_CONFLICT'; end if;
  return previous;
 end if;
 -- Refuse an in-progress protected writing exam; no practice submission or receipt bypass.
 if exists(select 1 from public.writing_exam_attempts a where a.student_id=actor and a.app_key=p_app and a.submitted_at is null and a.deadline_at>now()) then raise exception 'WRITING_EXAM_ACTIVE'; end if;
 select m.class_id into cls from public.student_class_memberships m join public.classes c on c.id=m.class_id and c.active
  where m.student_id=actor and m.ended_at is null order by m.started_at desc,m.id desc limit 1;
 if cls is null then raise exception 'WRITING_ACCESS_DENIED' using errcode='42501'; end if;
 -- Existing Homework Centre is vocabulary-only. Until a writing assignment contract is integrated,
 -- fail closed for assignment IDs rather than guessing completion from prompt matching.
 if p_assignment is not null then raise exception 'WRITING_ASSIGNMENT_NOT_SUPPORTED'; end if;
 if p_parent is not null then
  select * into parent_meta from private.writing_retained_versions where submission_id=p_parent and student_id=actor;
  if not found or parent_meta.assignment_id is distinct from p_assignment or not exists(select 1 from public.student_writing_submissions s
     where s.id=p_parent and s.app_key=p_app and s.task=p_task and s.task_id is not distinct from p_task_id and s.task_version is not distinct from p_task_version)
    then raise exception 'INVALID_WRITING_PARENT'; end if;
 end if;
 claims:=private.writing_verify_receipt(actor,p_app,p_task,private.writing_section_text(p_app,p_sections,p_response),p_receipt,p_mac);
 insert into public.student_writing_submissions(student_id,app_key,task,response,task_id,task_version,parent_submission_id,submission_type)
 values(actor,p_app,p_task,p_response,p_task_id,p_task_version,p_parent,case when p_parent is null then 'practice' else 'revision' end) returning id into sid;
 insert into private.writing_retained_versions(submission_id,student_id,class_id,request_id,assignment_id,assessment_status,ai_content,ai_language,ai_feedback,ai_provenance,condition)
 values(sid,actor,cls,p_request_id,p_assignment,coalesce(claims->>'status','unassessed'),
 case when claims->>'status'='assessed' then (claims->'feedback'->'scores'->>'content')::integer end,
 case when claims->>'status'='assessed' then (claims->'feedback'->'scores'->>'language')::integer end,
 claims->'feedback',claims-'feedback'-'studentId'-'taskDigest'-'responseDigest',
 case when claims is null then 'practice_unknown' else 'assisted' end);
 insert into private.writing_submission_events(submission_id,teacher_id)
 select sid,tc.teacher_id from public.teacher_classes tc join public.profiles p on p.id=tc.teacher_id and p.active and not p.must_change_password and p.role::text='teacher'
 where tc.class_id=cls on conflict do nothing;
 return sid;
end $$;
revoke all on function public.writing_submit_version(uuid,text,text,text,text,integer,uuid,uuid,text,text,jsonb) from public,anon;
grant execute on function public.writing_submit_version(uuid,text,text,text,text,integer,uuid,uuid,text,text,jsonb) to authenticated;

create function public.writing_staff_notifications(p_limit integer default 50,p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('staff');
begin
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc,q.submission_id),'[]'::jsonb) from (
 select ev.submission_id,ev.created_at,ev.read_at,v.class_id,c.class_name,s.app_key,p.display_name,
 v.assignment_id,v.student_id from private.writing_submission_events ev
 join private.writing_retained_versions v on v.submission_id=ev.submission_id
 join public.student_writing_submissions s on s.id=v.submission_id
 join public.classes c on c.id=v.class_id join public.profiles p on p.id=v.student_id
 where ev.teacher_id=actor and private.writing_staff_can_read(actor,v.submission_id)
 and (p_before is null or ev.created_at<p_before) order by ev.created_at desc,ev.submission_id limit greatest(1,least(coalesce(p_limit,50),100))) q);
end $$;
revoke all on function public.writing_staff_notifications(integer,timestamptz) from public,anon;
grant execute on function public.writing_staff_notifications(integer,timestamptz) to authenticated;

create function public.writing_ack_notification(p_submission uuid) returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('staff');
begin
 if not private.writing_staff_can_read(actor,p_submission) then raise exception 'WRITING_ACCESS_DENIED' using errcode='42501'; end if;
 update private.writing_submission_events set read_at=coalesce(read_at,now()) where submission_id=p_submission and teacher_id=actor;
end $$;
revoke all on function public.writing_ack_notification(uuid) from public,anon;
grant execute on function public.writing_ack_notification(uuid) to authenticated;

create function public.writing_save_review(p_submission uuid,p_request uuid,p_content integer,p_language integer,p_feedback text,p_return boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('staff'); rid uuid; previous private.writing_teacher_reviews%rowtype;
begin
 if not private.writing_staff_can_read(actor,p_submission) then raise exception 'WRITING_ACCESS_DENIED' using errcode='42501'; end if;
 if p_request is null or p_content is null or p_content not between 0 and 6 or p_language is null or p_language not between 0 and 9 or p_feedback is null or length(btrim(p_feedback)) not between 1 and 4000 or p_return is null then raise exception 'INVALID_WRITING_REVIEW'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_request::text,0));
 select * into previous from private.writing_teacher_reviews where teacher_id=actor and request_id=p_request;
 if found then
  if previous.submission_id<>p_submission or previous.content<>p_content or previous.language<>p_language or previous.feedback<>p_feedback or previous.returned<>p_return then raise exception 'WRITING_REQUEST_CONFLICT'; end if;
  return previous.id;
 end if;
 insert into private.writing_teacher_reviews(submission_id,teacher_id,request_id,content,language,feedback,returned)
 values(p_submission,actor,p_request,p_content,p_language,p_feedback,p_return) returning id into rid;
 return rid;
end $$;
revoke all on function public.writing_save_review(uuid,uuid,integer,integer,text,boolean) from public,anon;
grant execute on function public.writing_save_review(uuid,uuid,integer,integer,text,boolean) to authenticated;

create function public.writing_version_detail(p_submission uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); role_name text; v private.writing_retained_versions%rowtype; s public.student_writing_submissions%rowtype;
begin
 if not private.writing_retention_enabled() then raise exception 'WRITING_RETENTION_DISABLED' using errcode='42501'; end if;
 select p.role::text into role_name from public.profiles p where p.id=actor and p.active and not p.must_change_password;
 select * into v from private.writing_retained_versions where submission_id=p_submission;
 if role_name is null or v.submission_id is null or not ((role_name='student' and v.student_id=actor) or (role_name in ('teacher','admin') and private.writing_staff_can_read(actor,p_submission))) then raise exception 'WRITING_ACCESS_DENIED' using errcode='42501'; end if;
 select * into s from public.student_writing_submissions where id=p_submission;
 return jsonb_build_object('submission',to_jsonb(s),'assessment',jsonb_build_object('status',v.assessment_status,'content',v.ai_content,'language',v.ai_language,'total',v.ai_total,'feedback',v.ai_feedback,'provenance',v.ai_provenance,'condition',v.condition),
 'reviews',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'content',r.content,'language',r.language,'total',r.total,'feedback',r.feedback,'returned',r.returned,'createdAt',r.created_at) order by r.created_at desc,r.id),'[]'::jsonb)
 from private.writing_teacher_reviews r where r.submission_id=p_submission and (role_name<>'student' or r.returned)));
end $$;
revoke all on function public.writing_version_detail(uuid) from public,anon;
grant execute on function public.writing_version_detail(uuid) to authenticated;

-- Bounded overviews contain metadata only; exact writing is retrieved per version.
create function public.writing_staff_versions(p_class uuid default null,p_student uuid default null,p_app text default null,
 p_task_id text default null,p_from timestamptz default null,p_until timestamptz default null,p_status text default null,
 p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('staff');
begin
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.submitted_at desc,q.submission_id desc),'[]'::jsonb) from (
 select v.submission_id,v.student_id,p.display_name,v.class_id,c.class_name,s.app_key,s.task_id,s.task_version,s.submitted_at,
 s.parent_submission_id,v.assignment_id,v.assessment_status,v.ai_content,v.ai_language,v.ai_total,
 case when latest.id is null then case when s.parent_submission_id is null then 'unreviewed' else 'resubmitted' end
      when latest.returned then 'returned' else 'reviewed' end as review_status
 from private.writing_retained_versions v join public.student_writing_submissions s on s.id=v.submission_id
 join public.profiles p on p.id=v.student_id join public.classes c on c.id=v.class_id
 left join lateral (select r.id,r.returned from private.writing_teacher_reviews r where r.submission_id=v.submission_id order by r.created_at desc,r.id desc limit 1) latest on true
 where private.writing_staff_can_read(actor,v.submission_id)
 and (p_class is null or v.class_id=p_class) and (p_student is null or v.student_id=p_student) and (p_app is null or s.app_key=p_app)
 and (p_task_id is null or s.task_id=p_task_id) and (p_from is null or s.submitted_at>=p_from) and (p_until is null or s.submitted_at<p_until)
 and (p_before is null or (s.submitted_at,v.submission_id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 and (p_status is null or p_status=(case when latest.id is null then case when s.parent_submission_id is null then 'unreviewed' else 'resubmitted' end when latest.returned then 'returned' else 'reviewed' end))
 order by s.submitted_at desc,v.submission_id desc limit greatest(1,least(coalesce(p_limit,30),100))) q);
end $$;
revoke all on function public.writing_staff_versions(uuid,uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid,integer) from public,anon;
grant execute on function public.writing_staff_versions(uuid,uuid,text,text,timestamptz,timestamptz,text,timestamptz,uuid,integer) to authenticated;

create function public.writing_student_versions(p_app text default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('student');
begin
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.submitted_at desc,q.submission_id desc),'[]'::jsonb) from (
 select v.submission_id,s.app_key,s.task_id,s.task_version,s.submitted_at,s.parent_submission_id,v.assessment_status,v.ai_content,v.ai_language,v.ai_total,
 exists(select 1 from private.writing_teacher_reviews r where r.submission_id=v.submission_id and r.returned) as has_returned_feedback
 from private.writing_retained_versions v join public.student_writing_submissions s on s.id=v.submission_id where v.student_id=actor
 and (p_app is null or s.app_key=p_app) and (p_before is null or (s.submitted_at,v.submission_id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 order by s.submitted_at desc,v.submission_id desc limit greatest(1,least(coalesce(p_limit,30),100))) q);
end $$;
revoke all on function public.writing_student_versions(text,timestamptz,uuid,integer) from public,anon;
grant execute on function public.writing_student_versions(text,timestamptz,uuid,integer) to authenticated;

-- No automatic deletion. An explicitly authorised admin may delete only a new retained
-- version; legacy records are not eligible and parent versions with children are protected.
create table private.writing_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null unique,
  actor_id uuid not null,
  approval_reference text not null check(length(btrim(approval_reference)) between 1 and 200),
  deleted_at timestamptz not null default now()
);
alter table private.writing_deletion_audit enable row level security;
revoke all on private.writing_deletion_audit from public,anon,authenticated;
create function public.writing_delete_retained_version(p_submission uuid,p_approval text)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.writing_actor('admin');
begin
 if p_approval is null or length(btrim(p_approval)) not between 1 and 200 then raise exception 'RETENTION_APPROVAL_REQUIRED'; end if;
 perform 1 from private.writing_retained_versions where submission_id=p_submission for update;
 if not found then raise exception 'WRITING_RETAINED_VERSION_NOT_FOUND'; end if;
 if exists(select 1 from public.student_writing_submissions where parent_submission_id=p_submission) then raise exception 'WRITING_VERSION_HAS_CHILDREN'; end if;
 insert into private.writing_deletion_audit(submission_id,actor_id,approval_reference) values(p_submission,actor,p_approval);
 delete from public.student_writing_submissions where id=p_submission;
end $$;
revoke all on function public.writing_delete_retained_version(uuid,text) from public,anon;
grant execute on function public.writing_delete_retained_version(uuid,text) to authenticated;
commit;
