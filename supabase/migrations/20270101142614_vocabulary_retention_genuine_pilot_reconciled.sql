-- PROPOSED controlled production migration; do NOT run until approved.
-- Supersedes the two uninstalled 20261213 genuine candidates. The deployed
-- administrator sandbox is independent. No existing application table/trigger,
-- reward, assessment, homework or mastery writer is modified.
begin;
create table private.retention_genuine_control (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 activate_at timestamptz not null default timestamptz '2027-01-11 00:00:00+08'
);
insert into private.retention_genuine_control default values;
-- Owner-provisioned, time-limited acceptance namespace; there is no browser
-- grant RPC. Retain actor/class bindings after revocation for audit and isolation.
create table private.retention_acceptance_runs (
 id uuid primary key,
 enabled boolean not null default false,
 approval_reference text not null check(length(trim(approval_reference)) between 1 and 500),
 starts_at timestamptz not null,
 expires_at timestamptz not null check(expires_at>starts_at and expires_at<=starts_at+interval '24 hours')
);
create table private.retention_acceptance_actors (
 actor_id uuid primary key references auth.users(id),
 acceptance_id uuid not null references private.retention_acceptance_runs(id),
 enabled boolean not null default false,
 cohort_verifier boolean not null default false
);
create table private.retention_genuine_classes (
 class_id uuid primary key references public.classes(id),
 enabled boolean not null default false,
 start_day date not null,
 end_day date not null check(end_day>=start_day),
 school_days date[] not null default ARRAY[]::date[],
 acceptance_id uuid references private.retention_acceptance_runs(id)
);
create table private.retention_genuine_enrolments (
 student_id uuid primary key references public.profiles(id) on delete cascade,
 class_id uuid not null references private.retention_genuine_classes(class_id),
 membership_id uuid not null unique references public.student_class_memberships(id) on delete cascade,
 enabled boolean not null default false,
 approved_at timestamptz not null default clock_timestamp()
);
-- Reviewed exact definitions, accepted lexical forms and source revision.
-- No auto-generated approval; alternative spellings must be explicitly reviewed.
create table private.retention_genuine_prompts (
 occurrence_id text not null references public.vocabulary_unit_occurrences(occurrence_id),
 version integer not null check(version>0),
 sense_id text not null,
 item_revision timestamptz not null,
 occurrence_revision timestamptz not null,
 prompt text not null check(length(trim(prompt)) between 1 and 1000),
 canonical text not null check(length(trim(canonical)) between 1 and 200),
 accepted text[] not null check(cardinality(accepted) between 1 and 10 and canonical=any(accepted)),
 reviewed_at timestamptz not null default clock_timestamp(),
 enabled boolean not null default false,
 primary key(occurrence_id,version)
);
create unique index retention_genuine_prompt_enabled on private.retention_genuine_prompts(occurrence_id) where enabled;
create table private.retention_genuine_reviews (
 id uuid primary key default gen_random_uuid(),
 student_id uuid not null references public.profiles(id) on delete cascade,
 class_id uuid not null,
 membership_id uuid not null,
 school_day date not null,
 occurrence_id text not null,
 vocabulary_id text not null,
 sense_id text not null,
 unit_number integer not null,
 content_version integer not null,
 content_id text not null,
 prompt text not null,
 canonical text not null,
 accepted text[] not null,
 item_revision timestamptz not null,
 occurrence_revision timestamptz not null,
 qualifying_attempt uuid not null,
 qualifying_at timestamptz not null,
 issued_at timestamptz not null,
 prior_exposure_at timestamptz not null,
 stage integer not null check(stage between 0 and 5),
 attempt_id uuid unique,
 response text check(length(response)<=500),
 reviewed_at timestamptz,
 correct boolean,
 invalidated_at timestamptz,
 invalid_reason text,
 acceptance_id uuid references private.retention_acceptance_runs(id),
 unique(student_id,school_day,occurrence_id),
 unique(student_id,school_day,vocabulary_id,sense_id),
 check(qualifying_at<=prior_exposure_at and (prior_exposure_at<=issued_at or reviewed_at is not null)),
 check((attempt_id is null and response is null and reviewed_at is null and correct is null) or
       (attempt_id is not null and response is not null and reviewed_at is not null and correct is not null and reviewed_at>=issued_at and reviewed_at>=prior_exposure_at)),
 check((invalidated_at is null)=(invalid_reason is null)),
 check(not (reviewed_at is not null and invalidated_at is not null))
);
create index retention_genuine_class_day on private.retention_genuine_reviews(class_id,school_day,student_id);
create index retention_genuine_student_target on private.retention_genuine_reviews(student_id,occurrence_id,content_id,reviewed_at desc) where reviewed_at is not null;
-- Explicit browser boundary. The RPC functions below are the only public entry points.
alter table private.retention_acceptance_runs enable row level security;
alter table private.retention_acceptance_actors enable row level security;
revoke all on private.retention_acceptance_runs,private.retention_acceptance_actors from public,anon,authenticated,service_role;
alter table private.retention_genuine_control enable row level security;
alter table private.retention_genuine_classes enable row level security;
alter table private.retention_genuine_enrolments enable row level security;
alter table private.retention_genuine_prompts enable row level security;
alter table private.retention_genuine_reviews enable row level security;
revoke all on private.retention_genuine_control,private.retention_genuine_classes,private.retention_genuine_enrolments,private.retention_genuine_prompts,private.retention_genuine_reviews from public,anon,authenticated,service_role;

-- Authenticated actor scope; exact membership, active profile, approved dates.
-- Only the four authorised classes; explicit class/learner rows still required.
create function private.retention_genuine_class_allowed(p_name text)
returns boolean language sql immutable set search_path='' as $$
 select regexp_replace(lower(p_name),'[^a-z0-9]','','g') in ('g9esl2','g9esl4','g10esl5','g11esl2')
$$;
-- Release/school approval gate remains false until an authorised operator arms it.
-- Private schedule uses server time only; no teacher action, cron or client clock.
create function private.retention_genuine_schedule_open(p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from private.retention_genuine_control where singleton and enabled and p_at>=activate_at)
$$;
-- Do not trust JWT claims supplied by the browser: check the current server-owned
-- Auth metadata AND an independently provisioned private actor binding.
-- A reserved identity may never enter the genuine namespace, even when revoked.
create function private.retention_identity_scope(p_actor uuid,p_acceptance uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select case when p_acceptance is null then
  not exists(select 1 from private.retention_acceptance_actors where actor_id=p_actor)
  and not exists(select 1 from auth.users u where u.id=p_actor and
   (coalesce(u.raw_app_meta_data,'{}'::jsonb) ? 'retention_acceptance_id' or
    lower(coalesce(u.email,'')) like '%@retention-acceptance.synthetic.invalid'))
 else exists(select 1 from private.retention_acceptance_actors a join auth.users u on u.id=a.actor_id
  where a.actor_id=p_actor and a.acceptance_id=p_acceptance
  and u.raw_app_meta_data->>'retention_acceptance_id'=p_acceptance::text
  and lower(u.email) like '%@retention-acceptance.synthetic.invalid')
 end
$$;
create function private.retention_scope_open(p_actor uuid,p_acceptance uuid,p_class_name text)
returns boolean language sql stable security invoker set search_path='' as $$
 select private.retention_identity_scope(p_actor,p_acceptance) and
 case when p_acceptance is null then
  private.retention_genuine_class_allowed(p_class_name) and private.retention_genuine_schedule_open(statement_timestamp())
 else
  p_class_name in ('Retention acceptance '||p_acceptance::text||' / A','Retention acceptance '||p_acceptance::text||' / B',
   'Retention acceptance '||p_acceptance::text||' / C','Retention acceptance '||p_acceptance::text||' / D')
  and exists(select 1 from private.retention_acceptance_runs r join private.retention_acceptance_actors a on a.acceptance_id=r.id
   where r.id=p_acceptance and a.actor_id=p_actor and a.enabled and r.enabled
   and statement_timestamp()>=r.starts_at and statement_timestamp()<r.expires_at)
 end
$$;
create function private.retention_genuine_eligible(p_student uuid,p_day date)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from private.retention_genuine_enrolments e
 join private.retention_genuine_classes pc on pc.class_id=e.class_id and pc.enabled
 join public.classes c on c.id=e.class_id and c.active
 join public.profiles p on p.id=e.student_id and p.active and not p.must_change_password and p.role::text='student'
 join public.student_class_memberships m on m.id=e.membership_id and m.student_id=e.student_id
  and m.class_id=e.class_id and m.ended_at is null and m.started_at<=statement_timestamp()
 where e.student_id=p_student and e.enabled and p_day between pc.start_day and pc.end_day
 and p_day=any(pc.school_days)
 and private.retention_scope_open(p_student,pc.acceptance_id,c.class_name))
$$;
create function private.retention_genuine_staff_class(p_actor uuid,p_class uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.classes c join private.retention_genuine_classes pc on pc.class_id=c.id
 where c.id=p_class and c.active and pc.enabled
 and private.retention_scope_open(p_actor,pc.acceptance_id,c.class_name)
 and (statement_timestamp() at time zone 'Asia/Shanghai')::date>=pc.start_day
 and (exists(select 1 from public.profiles p where p.id=p_actor and p.active and not p.must_change_password
  and ((pc.acceptance_id is null and p.role::text='admin') or (p.role::text='teacher' and exists(
   select 1 from public.teacher_classes t where t.teacher_id=p.id and t.class_id=c.id))))
 -- A hosted cohort verifier must NOT have a Hub profile (especially not an
 -- administrator role with unrelated school-wide read permissions).
 or (pc.acceptance_id is not null and not exists(select 1 from public.profiles where id=p_actor)
  and exists(select 1 from private.retention_acceptance_actors a where a.actor_id=p_actor
   and a.acceptance_id=pc.acceptance_id and a.cohort_verifier and a.enabled))))

$$;
-- Same typed normalization as the Hub marker: NFKC, dashes/apostrophes,
-- terminal punctuation and whitespace. No edit distance, stem or paraphrase credit.
create function private.retention_genuine_normalize(v text) returns text
language sql immutable strict set search_path='' as $$
 select regexp_replace(regexp_replace(lower(translate(regexp_replace(normalize(v,NFKC),'^[[:space:]]+|[[:space:]]+$','','g'),
 '‐‑‒–—―−‘’ʼ','-------' || repeat(chr(39),3))), '[.!?,;:]+$', ''), '[[:space:]]+', ' ', 'g')
$$;
-- Version is bound to exact live item/sense and source timestamps. The prompt
-- author must use the published definition; no answer may appear in the cue.
create function private.retention_genuine_material()
returns table(occurrence_id text,vocabulary_id text,sense_id text,unit_number integer,
 version integer,content_id text,prompt text,canonical text,accepted text[],
 item_revision timestamptz,occurrence_revision timestamptz)
language sql stable security invoker set search_path='' as $$
 select o.occurrence_id,o.vocabulary_id,o.sense_id,o.unit_number,r.version,
 encode(sha256(convert_to(jsonb_build_array(o.occurrence_id,o.sense_id,r.version,r.prompt,r.canonical,r.accepted,extract(epoch from r.item_revision),extract(epoch from r.occurrence_revision))::text,'UTF8')),'hex'),
 r.prompt,r.canonical,r.accepted,r.item_revision,r.occurrence_revision
 from private.retention_genuine_prompts r
 join public.vocabulary_unit_occurrences o on o.occurrence_id=r.occurrence_id and o.active and o.status='live' and o.sense_id=r.sense_id and o.updated_at=r.occurrence_revision
 join public.vocabulary_items i on i.vocabulary_id=o.vocabulary_id and i.status='live' and i.updated_at=r.item_revision and trim(i.term)=r.canonical
 where r.enabled and exists(select 1 from jsonb_array_elements(i.senses) s where s->>'senseId'=o.sense_id and trim(s->>'meaning')=r.prompt)
 and not exists(select 1 from unnest(r.accepted) a where a is null or private.retention_genuine_normalize(a)='' or
 position(private.retention_genuine_normalize(a) in private.retention_genuine_normalize(r.prompt))>0)
$$;
-- Only committed independently marked adaptive first attempts with the exact
-- reviewed current definition qualify. Unverified legacy records do not seed.
create function private.retention_genuine_seeds(p_student uuid,p_class uuid,p_member uuid,p_now timestamptz)
returns table(occurrence_id text,attempt_id uuid,qualifying_at timestamptz)
language sql stable security invoker set search_path='' as $$
 select distinct on (mat.occurrence_id) mat.occurrence_id,a.attempt_id,a.recorded_at
 from public.vocabulary_adaptive_attempts a
 join public.vocabulary_adaptive_challenges ch on ch.challenge_id=a.challenge_id and ch.student_id=a.student_id and ch.status='completed_verified' and not ch.assistance_used
 join public.vocabulary_adaptive_assignments q on q.question_id=a.question_id and q.challenge_id=a.challenge_id and q.stage='recall' and q.question_family='type_word_from_definition' and q.content_source='item'
 join private.retention_genuine_material() mat on mat.occurrence_id=q.occurrence_id
 join public.activity_events ev on ev.attempt_id=a.attempt_id and ev.user_id=a.student_id and ev.class_id=p_class and ev.app_key='vocabulary_paraphrase' and ev.event_type='question_attempt'
 join public.student_class_memberships m on m.id=p_member and m.student_id=p_student and m.class_id=p_class
 where a.student_id=p_student and a.correct and a.typed and not a.assisted
 and a.recorded_at>=greatest(m.started_at,mat.item_revision,mat.occurrence_revision) and a.recorded_at<=p_now
 and ev.metadata->>'occurrence_id'=mat.occurrence_id and ev.metadata->>'target_id'=mat.vocabulary_id
 and ev.metadata->>'question_type'='type_word_from_definition' and ev.metadata->>'outcome'='correct'
 and ev.metadata->>'attempt_number'='1' and ev.metadata->>'support_level'='none' and ev.metadata->>'retry_used'='false' and ev.metadata->>'recovery'='false'
 and q.prompt_fingerprint=encode(sha256(convert_to('recall|type_word_from_definition|'||mat.prompt,'UTF8')),'hex')
 and not exists(select 1 from public.vocabulary_adaptive_attempts earlier where earlier.challenge_id=a.challenge_id and earlier.question_id=a.question_id and earlier.sequence<a.sequence)
 order by mat.occurrence_id,a.recorded_at desc,a.attempt_id
$$;
-- Observed committed target exposure, not proof of absence of other encounters.
-- We read the existing evidence at allocation and settlement, never attach a
-- trigger/lock to normal vocabulary, homework, rewards or assessment writes.
create function private.retention_genuine_exposure(p_student uuid,p_vocab text,p_sense text,p_since timestamptz,p_now timestamptz)
returns timestamptz language sql stable security invoker set search_path='' as $$
 select greatest(p_since,coalesce((select max(ev.occurred_at)
 from public.activity_events ev join public.vocabulary_unit_occurrences o on o.occurrence_id=ev.metadata->>'occurrence_id' and o.vocabulary_id=ev.metadata->>'target_id'
 where ev.user_id=p_student and ev.app_key='vocabulary_paraphrase' and ev.event_type='question_attempt' and ev.attempt_id is not null
 and o.vocabulary_id=p_vocab and o.sense_id=p_sense and ev.occurred_at between p_since and p_now),p_since))
$$;
-- Lock only pilot rows and membership; no ordinary learning tables are written.
create function private.retention_genuine_lock(p_student uuid,p_day date)
returns private.retention_genuine_enrolments language plpgsql security invoker set search_path='' as $$
declare e private.retention_genuine_enrolments%rowtype; scope_id uuid;
begin
 perform 1 from private.retention_genuine_control where singleton for share;
 select * into e from private.retention_genuine_enrolments where student_id=p_student for update;
 if not found then raise exception 'REVIEW_NOT_ELIGIBLE' using errcode='42501'; end if;
 select acceptance_id into scope_id from private.retention_genuine_classes where class_id=e.class_id for share;
 if scope_id is not null then
  perform 1 from private.retention_acceptance_runs where id=scope_id and enabled
   and clock_timestamp()>=starts_at and clock_timestamp()<expires_at for share;
  if not found then raise exception 'REVIEW_NOT_ELIGIBLE' using errcode='42501'; end if;
  perform 1 from private.retention_acceptance_actors where actor_id=p_student and acceptance_id=scope_id for share;
  perform 1 from auth.users where id=p_student for share;
 end if;
 perform 1 from public.student_class_memberships where id=e.membership_id for share;
 perform 1 from public.profiles where id=p_student for share;
 perform 1 from public.classes where id=e.class_id for share;
 if not private.retention_genuine_eligible(p_student,p_day) then raise exception 'REVIEW_NOT_ELIGIBLE' using errcode='42501'; end if;
 return e;
end $$;
-- Service-only endpoint; browser cannot pass another student's identity.
create function public.retention_genuine_queue(p_student uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare at_time timestamptz:=clock_timestamp(); day_key date;
 e private.retention_genuine_enrolments%rowtype; capacity integer; scope_id uuid;
begin
 day_key:=(at_time at time zone 'Asia/Shanghai')::date;
 e:=private.retention_genuine_lock(p_student,day_key);
 select acceptance_id into scope_id from private.retention_genuine_classes where class_id=e.class_id;
 at_time:=clock_timestamp();
 if day_key<>(at_time at time zone 'Asia/Shanghai')::date then raise exception 'REVIEW_DAY_CHANGED'; end if;
 -- Invalidated data never become a marked response; retain the allocation.
 update private.retention_genuine_reviews r set invalidated_at=at_time,invalid_reason='content_changed'
 where r.student_id=p_student and r.class_id=e.class_id and r.acceptance_id is not distinct from scope_id and r.school_day=day_key and r.reviewed_at is null and r.invalidated_at is null
 and not exists(select 1 from private.retention_genuine_material() mat where mat.occurrence_id=r.occurrence_id and mat.content_id=r.content_id);
 select 10-count(*) into capacity from private.retention_genuine_reviews where student_id=p_student and school_day=day_key;
 if capacity>0 then
 with candidates as materialized (
  select mat.*,s.attempt_id,s.qualifying_at,coalesce(last.stage,0) old_stage,last.reviewed_at,last.correct,
   private.retention_genuine_exposure(p_student,mat.vocabulary_id,mat.sense_id,greatest(s.qualifying_at,last.reviewed_at),at_time) exposure
  from private.retention_genuine_seeds(p_student,e.class_id,e.membership_id,at_time) s
  join private.retention_genuine_material() mat using(occurrence_id)
  left join lateral (select r.stage,r.reviewed_at,r.correct from private.retention_genuine_reviews r
   where r.student_id=p_student and r.class_id=e.class_id and r.acceptance_id is not distinct from scope_id and r.membership_id=e.membership_id and r.occurrence_id=mat.occurrence_id and r.content_id=mat.content_id
   and r.reviewed_at is not null order by r.reviewed_at desc limit 1) last on true
  where not exists(select 1 from private.retention_genuine_reviews r where r.student_id=p_student and r.school_day=day_key
   and r.vocabulary_id=mat.vocabulary_id and r.sense_id=mat.sense_id)
 ), due as (
  select *,case when reviewed_at is null then 0 when correct then least(old_stage+1,5) else 0 end next_stage from candidates
 ), eligible as (
  select distinct on(vocabulary_id,sense_id) * from due
  where exposure+interval '24 hours'<=at_time
  and (reviewed_at is null or reviewed_at+((array[1,2,4,7,14,28])[next_stage+1])*interval '24 hours'<=at_time)
  order by vocabulary_id,sense_id,exposure,occurrence_id
 )
 insert into private.retention_genuine_reviews(student_id,class_id,membership_id,school_day,occurrence_id,vocabulary_id,sense_id,unit_number,content_version,content_id,prompt,canonical,accepted,item_revision,occurrence_revision,qualifying_attempt,qualifying_at,issued_at,prior_exposure_at,stage,acceptance_id)
 select p_student,e.class_id,e.membership_id,day_key,occurrence_id,vocabulary_id,sense_id,unit_number,version,content_id,prompt,canonical,accepted,item_revision,occurrence_revision,attempt_id,qualifying_at,at_time,exposure,next_stage,scope_id
 from eligible order by exposure,occurrence_id limit capacity on conflict do nothing;
 end if;
 return (select jsonb_build_object('day',day_key,'questions',coalesce(jsonb_agg(jsonb_build_object('reviewId',id,'prompt',prompt,'questionType','type_word_from_definition') order by issued_at,id) filter(where reviewed_at is null and invalidated_at is null),'[]'),
 'completed',coalesce(jsonb_agg(jsonb_build_object('reviewId',id,'correct',correct,'outcome',case when correct then 'independent_success' else 'review_failure' end,'correctWord',canonical) order by reviewed_at,id) filter(where reviewed_at is not null),'[]'),
 'invalidated',count(*) filter(where invalidated_at is not null),'allocated',count(*))
 from private.retention_genuine_reviews where student_id=p_student and school_day=day_key and class_id=e.class_id and acceptance_id is not distinct from scope_id and membership_id=e.membership_id);
end $$;
create function public.retention_genuine_respond(p_student uuid,p_review uuid,p_attempt uuid,p_answer text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare at_time timestamptz:=clock_timestamp(); day_key date; e private.retention_genuine_enrolments%rowtype;
 r private.retention_genuine_reviews%rowtype; actual_exposure timestamptz; scope_id uuid;
begin
 if p_attempt is null or p_answer is null or length(p_answer)>500 or private.retention_genuine_normalize(p_answer)='' then raise exception 'REVIEW_ANSWER_INVALID'; end if;
 day_key:=(at_time at time zone 'Asia/Shanghai')::date;
 e:=private.retention_genuine_lock(p_student,day_key);
 select acceptance_id into scope_id from private.retention_genuine_classes where class_id=e.class_id;
 at_time:=clock_timestamp();
 if day_key<>(at_time at time zone 'Asia/Shanghai')::date then raise exception 'REVIEW_DAY_CHANGED'; end if;
 select * into r from private.retention_genuine_reviews where id=p_review and student_id=p_student and class_id=e.class_id and acceptance_id is not distinct from scope_id and membership_id=e.membership_id for update;
 if not found then raise exception 'REVIEW_NOT_FOUND' using errcode='42501'; end if;
 if r.reviewed_at is not null then
  if r.attempt_id is distinct from p_attempt or r.response is distinct from p_answer then raise exception 'REVIEW_ALREADY_SETTLED'; end if;
 elsif r.school_day<>day_key or r.invalidated_at is not null then return jsonb_build_object('error','REVIEW_EXPIRED');
 else
  -- Lock the exact reviewed definition and live catalogue revision while marking.
  perform 1 from private.retention_genuine_prompts where occurrence_id=r.occurrence_id and version=r.content_version for share;
  perform 1 from public.vocabulary_unit_occurrences where occurrence_id=r.occurrence_id for share;
  perform 1 from public.vocabulary_items where vocabulary_id=r.vocabulary_id for share;
  if not exists(select 1 from private.retention_genuine_material() mat where mat.occurrence_id=r.occurrence_id and mat.content_id=r.content_id) then
   update private.retention_genuine_reviews set invalidated_at=at_time,invalid_reason='content_changed' where id=r.id;
   return jsonb_build_object('error','REVIEW_CONTENT_CHANGED');
  end if;
  actual_exposure:=private.retention_genuine_exposure(p_student,r.vocabulary_id,r.sense_id,r.prior_exposure_at,at_time);
  if actual_exposure+interval '24 hours'>at_time then
   update private.retention_genuine_reviews set invalidated_at=at_time,invalid_reason='intervening_exposure' where id=r.id;
   return jsonb_build_object('error','REVIEW_EXPOSURE_CHANGED');
  end if;
  update private.retention_genuine_reviews set attempt_id=p_attempt,response=p_answer,reviewed_at=at_time,prior_exposure_at=actual_exposure,
   correct=exists(select 1 from unnest(r.accepted) a where private.retention_genuine_normalize(a)=private.retention_genuine_normalize(p_answer))
   where id=r.id returning * into r;
 end if;
 return jsonb_build_object('reviewId',r.id,'correct',r.correct,'outcome',case when r.correct then 'independent_success' else 'review_failure' end,'correctWord',r.canonical);
end $$;
-- Read-only visibility probe; no scheduling or evidence allocation.
create function public.retention_genuine_access() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('student',private.retention_genuine_eligible(auth.uid(),(statement_timestamp() at time zone 'Asia/Shanghai')::date),
 'classes',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.class_name) order by c.class_name)
 from private.retention_genuine_classes pc join public.classes c on c.id=pc.class_id where private.retention_genuine_staff_class(auth.uid(),c.id)),'[]'))
$$;
-- Report returns genuine rows only; version is part of target identity. Current
-- membership boundary prevents a former class teacher reading a transferred learner.
-- No raw submissions, answer lists or private account details leave this RPC.
create function public.retention_genuine_class_report(p_class uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date; result jsonb; scope_id uuid;
begin
 if not private.retention_genuine_staff_class(auth.uid(),p_class) then raise exception 'RETENTION_CLASS_UNAVAILABLE' using errcode='42501'; end if;
 select acceptance_id into scope_id from private.retention_genuine_classes where class_id=p_class;
 with learners as materialized (
  select p.id,p.display_name,(e.enabled and pc.enabled and today between pc.start_day and pc.end_day and not p.must_change_password and m.started_at<=statement_timestamp() and private.retention_scope_open(p.id,pc.acceptance_id,(select class_name from public.classes where id=e.class_id))) eligible,e.membership_id
  from private.retention_genuine_enrolments e join private.retention_genuine_classes pc on pc.class_id=e.class_id join public.profiles p on p.id=e.student_id and p.active and p.role::text='student'
  join public.student_class_memberships m on m.id=e.membership_id and m.student_id=e.student_id and m.class_id=e.class_id and m.ended_at is null
  where e.class_id=p_class and private.retention_identity_scope(p.id,scope_id)
 ), rows as materialized (
  select r.* from private.retention_genuine_reviews r join learners l on l.id=r.student_id and l.membership_id=r.membership_id
  where r.class_id=p_class and r.acceptance_id is not distinct from scope_id and r.school_day between today-89 and today
 )
 select jsonb_build_object('schema','retention-genuine-v1','scope','genuine-class','acceptanceId',scope_id,'classId',p_class,'className',(select class_name from public.classes where id=p_class),'asOfDay',today,
 'learners',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',display_name,'eligible',eligible) order by display_name,id) from learners),'[]'),
 'records',coalesce((select jsonb_agg(jsonb_build_object('id',id,'learner',student_id,'occurrence',occurrence_id,'sense',sense_id,'content',content_id,'version',content_version,'term',canonical,'unit',unit_number,'schoolDay',school_day,'issuedAt',issued_at,'reviewedAt',reviewed_at,'correct',correct,
 'gapSeconds',case when reviewed_at is not null then floor(extract(epoch from reviewed_at-prior_exposure_at))::bigint else null end,
 'state',case when reviewed_at is not null then 'completed' when invalidated_at is not null then 'invalidated' when school_day<today then 'missed' else 'open' end) order by school_day,issued_at,id) from rows),'[]'))
 into result;
 return result;
end $$;
-- One server snapshot, same per-class auth checks and underlying report rows.
-- Never grant access to classes outside the authenticated teacher's scope.
create function public.retention_genuine_cohort_report()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare reports jsonb; result jsonb;
begin
 select coalesce(jsonb_agg(public.retention_genuine_class_report(c.id) order by c.id),'[]') into reports
 from private.retention_genuine_classes pc join public.classes c on c.id=pc.class_id
 where private.retention_genuine_staff_class(auth.uid(),c.id);
 if jsonb_array_length(reports)<2 or exists(select 1 from jsonb_array_elements(reports) r
  where (r->>'acceptanceId') is distinct from (reports->0->>'acceptanceId'))
 then raise exception 'RETENTION_COHORT_UNAVAILABLE' using errcode='42501'; end if;
 select jsonb_build_object('schema','retention-genuine-v1','scope','genuine-cohort',
 'classIds',(select jsonb_agg(r->>'classId' order by r->>'classId') from jsonb_array_elements(reports) r),
 'className',case when (reports->0->>'acceptanceId') is null then 'Authorised pilot cohort (' else 'Synthetic acceptance cohort (' end||jsonb_array_length(reports)||' classes)',
 'acceptanceId',reports->0->'acceptanceId',
 'asOfDay',(statement_timestamp() at time zone 'Asia/Shanghai')::date,
 'learners',coalesce((select jsonb_agg(l||jsonb_build_object('name',(l->>'name')||' · '||(r->>'className')) order by l->>'name',l->>'id') from jsonb_array_elements(reports) r cross join lateral jsonb_array_elements(r->'learners') l),'[]'),
 'records',coalesce((select jsonb_agg(v order by v->>'schoolDay',v->>'id') from jsonb_array_elements(reports) r cross join lateral jsonb_array_elements(r->'records') v),'[]')) into result;
 return result;
end $$;
revoke all on function private.retention_identity_scope(uuid,uuid),private.retention_scope_open(uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function private.retention_genuine_class_allowed(text),private.retention_genuine_schedule_open(timestamptz) from public,anon,authenticated,service_role;
revoke all on function private.retention_genuine_eligible(uuid,date),private.retention_genuine_staff_class(uuid,uuid),private.retention_genuine_normalize(text),private.retention_genuine_material(),private.retention_genuine_seeds(uuid,uuid,uuid,timestamptz),private.retention_genuine_exposure(uuid,text,text,timestamptz,timestamptz),private.retention_genuine_lock(uuid,date) from public,anon,authenticated,service_role;
revoke all on function public.retention_genuine_queue(uuid),public.retention_genuine_respond(uuid,uuid,uuid,text),public.retention_genuine_access(),public.retention_genuine_class_report(uuid),public.retention_genuine_cohort_report() from public,anon,authenticated,service_role;
grant execute on function public.retention_genuine_queue(uuid),public.retention_genuine_respond(uuid,uuid,uuid,text) to service_role;
grant execute on function public.retention_genuine_access(),public.retention_genuine_class_report(uuid),public.retention_genuine_cohort_report() to authenticated;
commit;
