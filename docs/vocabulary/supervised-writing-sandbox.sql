-- Synthetic-only writing extension to the existing Assessment Centre sandbox.
-- Applied after the existing sandbox-parity SQL. No genuine writing retention,
-- class approval, activation, backfill, or deletion. No AI or external feedback.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
create table assessment_candidate.sandbox_writing_cycles(
 id uuid primary key default gen_random_uuid(),
 class_id uuid not null references assessment_candidate.sandbox_classes(id),
 title text not null check(length(title) between 1 and 200),
 app_key text not null check(app_key in ('email_writing','review_writing','essay_writing')),
 baseline_task text not null check(length(btrim(baseline_task)) between 10 and 12000),
 followup_task text not null check(length(btrim(followup_task)) between 10 and 12000 and lower(regexp_replace(btrim(followup_task),'\s+',' ','g'))<>lower(regexp_replace(btrim(baseline_task),'\s+',' ','g'))),
 duration_seconds integer not null check(duration_seconds between 60 and 3600),
 moderation_note text not null check(length(btrim(moderation_note)) between 10 and 1000),
 moderated_at timestamptz not null default clock_timestamp(),
 cohort uuid[] not null check(cardinality(cohort)>0),
 baseline_opened timestamptz,baseline_closed timestamptz,baseline_released timestamptz,
 followup_opened timestamptz,followup_closed timestamptz,followup_released timestamptz,
 check(followup_opened is null or baseline_released is not null)
);
create table assessment_candidate.sandbox_writing_attempts(
 id uuid primary key default gen_random_uuid(),
 cycle_id uuid not null references assessment_candidate.sandbox_writing_cycles(id),
 phase text not null check(phase in ('baseline','followup')),
 learner_id uuid not null references assessment_candidate.sandbox_learners(id),
 started_at timestamptz not null default clock_timestamp(),
 submitted_at timestamptz,
 request_id uuid,
 response text check(length(response)<=30000),
 content integer check(content between 0 and 6),
 language integer check(language between 0 and 9),
 supervised boolean,
 marked_at timestamptz,
 unique(cycle_id,phase,learner_id),
 check((submitted_at is null and response is null and request_id is null) or (submitted_at is not null and response is not null and request_id is not null)),
 check((marked_at is null and content is null and language is null and supervised is null) or (marked_at is not null and submitted_at is not null and content is not null and language is not null and supervised is not null))
);
alter table assessment_candidate.sandbox_writing_cycles enable row level security;
alter table assessment_candidate.sandbox_writing_attempts enable row level security;
revoke all on assessment_candidate.sandbox_writing_cycles,assessment_candidate.sandbox_writing_attempts from public,anon,authenticated;
-- The verified actor comes exclusively from the authenticated Edge Function. Only the existing
-- administrator-owned synthetic class scope is accepted; genuine classes,
-- students and retained-writing tables are never used by this operation.
create function public.assessment_candidate_writing_sandbox(p_actor uuid,p_class uuid,p_operation text,p_cycle uuid default null,p_learner uuid default null,p_phase text default null,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=p_actor; c assessment_candidate.sandbox_writing_cycles;
 a assessment_candidate.sandbox_writing_attempts; opened timestamptz; closed timestamptz; released timestamptz;
 deadline timestamptz; r uuid; result jsonb; mark_c integer; mark_l integer;
begin
 if actor is null or not public.assessment_candidate_sandbox_class_scope(actor,p_class) then raise exception 'ACCESS_DENIED' using errcode='42501'; end if;
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or length(p_payload::text)>70000 then raise exception 'INVALID_RESPONSE'; end if;
 if p_operation='create' then
  if p_payload->'moderated' is distinct from 'true'::jsonb
    or jsonb_typeof(p_payload->'duration') is distinct from 'number' or (p_payload->>'duration') !~ '^[0-9]+$' then raise exception 'INVALID_RESPONSE'; end if;
  insert into assessment_candidate.sandbox_writing_cycles(class_id,title,app_key,baseline_task,followup_task,duration_seconds,moderation_note,cohort)
  select p_class,btrim(p_payload->>'title'),p_payload->>'app',p_payload->>'baseline',p_payload->>'followup',(p_payload->>'duration')::integer,
   btrim(p_payload->>'note'),array_agg(l.id order by l.id) from assessment_candidate.sandbox_learners l where l.class_id=p_class
  returning id into r;
  return jsonb_build_object('id',r,'synthetic',true);
 elsif p_operation='list' then
  return coalesce((select jsonb_agg(to_jsonb(x)-'baseline_task'-'followup_task'-'cohort' order by x.moderated_at desc) from
   (select * from assessment_candidate.sandbox_writing_cycles where class_id=p_class order by moderated_at desc limit 100) x),'[]'::jsonb);
 elsif p_operation='learner-list' then
  if not exists(select 1 from assessment_candidate.sandbox_learners where id=p_learner and class_id=p_class) then raise exception 'ACCESS_DENIED'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'app',x.app_key,'phase',p.phase,
    'opened',p.opened,'closed',p.closed,'released',p.released,'duration',x.duration_seconds,
    'submitted',attempt.submitted_at is not null,'content',case when p.released is not null then attempt.content end,'language',case when p.released is not null then attempt.language end)
    order by x.moderated_at desc,p.phase)
   from (select * from assessment_candidate.sandbox_writing_cycles where class_id=p_class order by moderated_at desc limit 100) x
   cross join lateral (values ('baseline',x.baseline_opened,x.baseline_closed,x.baseline_released),('followup',x.followup_opened,x.followup_closed,x.followup_released)) p(phase,opened,closed,released)
   left join assessment_candidate.sandbox_writing_attempts attempt on attempt.cycle_id=x.id and attempt.phase=p.phase and attempt.learner_id=p_learner
   where x.class_id=p_class and p_learner=any(x.cohort) and p.opened is not null),'[]'::jsonb);
 end if;
 -- Serialize teacher transitions, first submission and marking for a cycle.
 select * into c from assessment_candidate.sandbox_writing_cycles where id=p_cycle and class_id=p_class for update;
 if not found then raise exception 'ACCESS_DENIED'; end if;
 if p_operation='impact' then
  -- Only immutable released teacher-confirmed marks, never writing text. The
  -- existing comparable-writing calculator excludes unverified supervision.
  return jsonb_build_object('synthetic',true,'cohort',to_jsonb(c.cohort),'released',c.baseline_released is not null and c.followup_released is not null,
   'records',coalesce((select jsonb_agg(jsonb_build_object('studentId',s.learner_id,'submissionId',s.id,'attemptId',s.id,
    'appKey',c.app_key,'comparisonGroup',c.id,'conditionsVersion','sandbox-supervised-v1:'||c.duration_seconds,'rubricVersion','cambridge-0511-6-9-v1',
    'taskId',c.id::text||':'||s.phase,'taskVersion',1,'condition','supervised_independent','supervisionVerified',s.supervised,'captureVerified',true,
    'moderatedComparable',true,'capturedAt',s.submitted_at,'submittedAt',s.submitted_at,'parentSubmissionId',null,
    'teacherMark',jsonb_build_object('source','teacher_confirmed','returned',true,'rubricVersion','cambridge-0511-6-9-v1','content',s.content,'language',s.language))
    order by s.submitted_at) from assessment_candidate.sandbox_writing_attempts s where s.cycle_id=c.id and s.marked_at is not null
    and ((s.phase='baseline' and c.baseline_released is not null) or (s.phase='followup' and c.followup_released is not null))),'[]'::jsonb));
 end if;
 if p_phase is null or p_phase not in ('baseline','followup') then raise exception 'INVALID_RESPONSE'; end if;
 if p_phase='baseline' then opened:=c.baseline_opened;closed:=c.baseline_closed;released:=c.baseline_released;
 else opened:=c.followup_opened;closed:=c.followup_closed;released:=c.followup_released;end if;
 deadline:=opened+make_interval(secs=>c.duration_seconds);
 if p_operation='open' then
  if opened is not null or (p_phase='followup' and c.baseline_released is null) then raise exception 'INVALID_TRANSITION'; end if;
  if p_phase='baseline' then update assessment_candidate.sandbox_writing_cycles set baseline_opened=clock_timestamp() where id=c.id;
  else update assessment_candidate.sandbox_writing_cycles set followup_opened=clock_timestamp() where id=c.id;end if;
  return jsonb_build_object('ok',true);
 elsif p_operation='close' then
  if opened is null or closed is not null then raise exception 'INVALID_TRANSITION';end if;
  if p_phase='baseline' then update assessment_candidate.sandbox_writing_cycles set baseline_closed=clock_timestamp() where id=c.id;
  else update assessment_candidate.sandbox_writing_cycles set followup_closed=clock_timestamp() where id=c.id;end if;
  return jsonb_build_object('ok',true);
 elsif p_operation='release' then
  if closed is null or released is not null or exists(select 1 from assessment_candidate.sandbox_writing_attempts where cycle_id=c.id and phase=p_phase and submitted_at is not null and marked_at is null) then raise exception 'INVALID_TRANSITION';end if;
  if p_phase='baseline' then update assessment_candidate.sandbox_writing_cycles set baseline_released=clock_timestamp() where id=c.id;
  else update assessment_candidate.sandbox_writing_cycles set followup_released=clock_timestamp() where id=c.id;end if;
  return jsonb_build_object('ok',true);
 elsif p_operation='review' then
  if closed is null then raise exception 'INVALID_TRANSITION';end if;
  return coalesce((select jsonb_agg(jsonb_build_object('learnerId',l.id,'name',l.label,'started',s.started_at,'submitted',s.submitted_at,'response',s.response,
   'content',s.content,'language',s.language,'supervised',s.supervised,'marked',s.marked_at) order by l.label)
   from assessment_candidate.sandbox_learners l left join assessment_candidate.sandbox_writing_attempts s on s.cycle_id=c.id and s.phase=p_phase and s.learner_id=l.id
   where l.class_id=p_class and l.id=any(c.cohort)),'[]'::jsonb);
 end if;
 if p_learner is null or not (p_learner=any(c.cohort)) or not exists(select 1 from assessment_candidate.sandbox_learners where id=p_learner and class_id=p_class) then raise exception 'ACCESS_DENIED'; end if;
 select * into a from assessment_candidate.sandbox_writing_attempts where cycle_id=c.id and phase=p_phase and learner_id=p_learner for update;
 if p_operation='begin' then
  if opened is null or closed is not null or clock_timestamp()>=deadline or a.submitted_at is not null then raise exception 'SESSION_CLOSED';end if;
  if a.id is null then insert into assessment_candidate.sandbox_writing_attempts(cycle_id,phase,learner_id) values(c.id,p_phase,p_learner) returning * into a;end if;
  return jsonb_build_object('attemptId',a.id,'task',case when p_phase='baseline' then c.baseline_task else c.followup_task end,
   'deadline',deadline,'serverNow',clock_timestamp(),'synthetic',true);
 elsif p_operation='submit' then
  if a.id is null or jsonb_typeof(p_payload->'response') is distinct from 'string' or length(btrim(p_payload->>'response'))<1 or length(p_payload->>'response')>30000 or p_payload->>'requestId' is null then raise exception 'INVALID_RESPONSE';end if;
  r:=(p_payload->>'requestId')::uuid;
  if a.submitted_at is not null then
   if a.request_id=r and a.response=p_payload->>'response' then return jsonb_build_object('submitted',true,'at',a.submitted_at);end if;
   raise exception 'REPLAY_CONFLICT';
  end if;
  if opened is null or closed is not null or clock_timestamp()>=deadline then raise exception 'SESSION_CLOSED';end if;
  update assessment_candidate.sandbox_writing_attempts set submitted_at=clock_timestamp(),request_id=r,response=p_payload->>'response' where id=a.id returning * into a;
  return jsonb_build_object('submitted',true,'at',a.submitted_at);
 elsif p_operation='mark' then
  if closed is null or released is not null or a.submitted_at is null or a.marked_at is not null
   or jsonb_typeof(p_payload->'content') is distinct from 'number' or jsonb_typeof(p_payload->'language') is distinct from 'number'
   or (p_payload->>'content') !~ '^[0-9]+$' or (p_payload->>'language') !~ '^[0-9]+$'
   or jsonb_typeof(p_payload->'supervised') is distinct from 'boolean' then raise exception 'INVALID_TRANSITION';end if;
  mark_c:=(p_payload->>'content')::integer;mark_l:=(p_payload->>'language')::integer;
  if mark_c not between 0 and 6 or mark_l not between 0 and 9 then raise exception 'INVALID_RESPONSE';end if;
  update assessment_candidate.sandbox_writing_attempts set content=mark_c,language=mark_l,supervised=(p_payload->>'supervised')::boolean,marked_at=clock_timestamp() where id=a.id;
  return jsonb_build_object('ok',true);
 end if;
 raise exception 'INVALID_RESPONSE';
end $$;
revoke all on function public.assessment_candidate_writing_sandbox(uuid,uuid,text,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.assessment_candidate_writing_sandbox(uuid,uuid,text,uuid,uuid,text,jsonb) to service_role;
commit;
