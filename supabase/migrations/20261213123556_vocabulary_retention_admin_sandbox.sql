-- Administrator-only synthetic review records. Never touches student retention,
-- vocabulary mastery, XP, homework, merits or activity_events.
create table private.vocabulary_retention_sandbox_reviews (
 admin_id uuid not null references public.profiles(id) on delete cascade,
 school_day date not null,
 occurrence_id text not null,
 review_id uuid not null default gen_random_uuid() unique,
 scheduled_at timestamptz not null,
 content_id text not null,
 content_version integer not null check(content_version=1),
 prompt_snapshot text not null,
 answer_snapshot text not null,
 attempt_id uuid unique,
 response_fingerprint text,
 correct boolean,
 reviewed_at timestamptz,
 next_due_at timestamptz,
 primary key(admin_id,school_day,occurrence_id),
 check((attempt_id is null)=(reviewed_at is null)),
 check((attempt_id is null)=(correct is null))
);
alter table private.vocabulary_retention_sandbox_reviews enable row level security;
revoke all on private.vocabulary_retention_sandbox_reviews from public,anon,authenticated;
create table private.vocabulary_retention_sandbox_rate (
 admin_id uuid primary key references public.profiles(id) on delete cascade,
 minute_key timestamptz not null,
 requests integer not null check(requests between 1 and 60)
);
alter table private.vocabulary_retention_sandbox_rate enable row level security;
revoke all on private.vocabulary_retention_sandbox_rate from public,anon,authenticated;

create function public.retention_sandbox_pilot_eligible(p_student uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.profiles where id=p_student and active and role::text='admin' and must_change_password is false)
$$;
create function private.retention_sandbox_catalogue_rows() returns table(occurrence_id text,term text,prompt text)
language sql immutable security invoker set search_path='' as $$
 values ('sandbox-01','congestion','A situation in which roads are crowded and traffic moves slowly.'),
 ('sandbox-02','commute','Travel regularly between home and work or school.'),
 ('sandbox-03','efficient','Achieving a result without wasting time, energy or resources.'),
 ('sandbox-04','reliable','Able to be trusted to work consistently.'),
 ('sandbox-05','sustainable','Able to continue without exhausting resources.'),
 ('sandbox-06','destination','The place to which someone is travelling.'),
 ('sandbox-07','accessible','Easy to reach, enter or use.'),
 ('sandbox-08','affordable','Reasonably priced; not too expensive.'),
 ('sandbox-09','alternative','Another option that can be chosen instead.'),
 ('sandbox-10','infrastructure','Basic systems and facilities needed for a society to operate.')
$$;
create function public.retention_sandbox_rate_allow(p_student uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare minute_now timestamptz:=date_trunc('minute',statement_timestamp()); n integer;
begin
 if not public.retention_sandbox_pilot_eligible(p_student) then return false; end if;
 insert into private.vocabulary_retention_sandbox_rate(admin_id,minute_key,requests) values(p_student,minute_now,1)
 on conflict(admin_id) do update set minute_key=greatest(private.vocabulary_retention_sandbox_rate.minute_key,excluded.minute_key),
 requests=case when private.vocabulary_retention_sandbox_rate.minute_key<excluded.minute_key then 1 else private.vocabulary_retention_sandbox_rate.requests+1 end
 where private.vocabulary_retention_sandbox_rate.minute_key<excluded.minute_key or private.vocabulary_retention_sandbox_rate.requests<60
 returning requests into n;
 return n is not null;
end $$;
create function public.retention_sandbox_due_candidates(p_student uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('occurrence_id',r.occurrence_id,'active',true,'policy_version',1,
 'due_at',date_trunc('day',statement_timestamp() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') order by r.occurrence_id),'[]'::jsonb)
 from private.retention_sandbox_catalogue_rows() r
 where public.retention_sandbox_pilot_eligible(p_student) and not exists (
 select 1 from private.vocabulary_retention_sandbox_reviews a where a.admin_id=p_student and a.occurrence_id=r.occurrence_id
 and a.school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date and a.attempt_id is not null)
$$;
create function public.retention_sandbox_catalogue(p_student uuid,p_occurrence text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('occurrence',jsonb_build_object('occurrence_id',r.occurrence_id,'vocabulary_id',r.occurrence_id,'sense_id','s','active',true,'status','live'),
 'item',jsonb_build_object('vocabulary_id',r.occurrence_id,'term',r.term,'senses',jsonb_build_array(jsonb_build_object('senseId','s','meaning',r.prompt))))
 from private.retention_sandbox_catalogue_rows() r where r.occurrence_id=p_occurrence and public.retention_sandbox_pilot_eligible(p_student)
$$;
create function public.retention_sandbox_issue(p_student uuid,p_occurrence text,p_due timestamptz,p_content_id text,p_content_version integer,p_prompt text,p_answer text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a private.vocabulary_retention_sandbox_reviews%rowtype; day_key date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
 if not public.retention_sandbox_pilot_eligible(p_student) or p_due is distinct from (day_key::timestamp at time zone 'Asia/Shanghai')
 or p_content_version is distinct from 1 or p_content_id is null or p_content_id !~ '^[0-9a-f]{64}$'
 or not exists(select 1 from private.retention_sandbox_catalogue_rows() where occurrence_id=p_occurrence and term=p_answer and prompt=p_prompt) then return null; end if;
 insert into private.vocabulary_retention_sandbox_reviews(admin_id,school_day,occurrence_id,scheduled_at,content_id,content_version,prompt_snapshot,answer_snapshot)
 values(p_student,day_key,p_occurrence,p_due,p_content_id,p_content_version,p_prompt,p_answer)
 on conflict(admin_id,school_day,occurrence_id) do nothing;
 select * into a from private.vocabulary_retention_sandbox_reviews where admin_id=p_student and school_day=day_key and occurrence_id=p_occurrence;
 if a.attempt_id is not null or a.content_id is distinct from p_content_id then return null; end if;
 return to_jsonb(a)||jsonb_build_object('student_id',a.admin_id);
end $$;
create function public.retention_sandbox_assignment(p_student uuid,p_review uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select to_jsonb(a)||jsonb_build_object('student_id',a.admin_id) from private.vocabulary_retention_sandbox_reviews a
 where a.admin_id=p_student and a.review_id=p_review and public.retention_sandbox_pilot_eligible(p_student)
$$;
create function public.retention_sandbox_settle(p_student uuid,p_review uuid,p_attempt uuid,p_fingerprint text,p_content_id text,p_content_version integer,p_correct boolean,p_independent boolean,p_productive boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a private.vocabulary_retention_sandbox_reviews%rowtype; at_time timestamptz;
begin
 if not public.retention_sandbox_pilot_eligible(p_student) or p_attempt is null or p_fingerprint is null or p_correct is null or p_independent is distinct from true or p_productive is distinct from true then raise exception 'REVIEW_INELIGIBLE'; end if;
 select * into a from private.vocabulary_retention_sandbox_reviews where admin_id=p_student and review_id=p_review for update;
 if not found or a.content_id is distinct from p_content_id or a.content_version is distinct from p_content_version then raise exception 'REVIEW_BINDING_INVALID'; end if;
 if a.attempt_id is not null then
 if a.attempt_id is distinct from p_attempt or a.response_fingerprint is distinct from p_fingerprint then raise exception 'REVIEW_ALREADY_SETTLED'; end if;
 else
 at_time:=clock_timestamp();
 if a.school_day<>(at_time at time zone 'Asia/Shanghai')::date then raise exception 'REVIEW_EXPIRED'; end if;
 update private.vocabulary_retention_sandbox_reviews set attempt_id=p_attempt,response_fingerprint=p_fingerprint,correct=p_correct,reviewed_at=at_time,next_due_at=at_time+case when p_correct then interval '48 hours' else interval '24 hours' end where review_id=p_review returning * into a;
 end if;
 return jsonb_build_object('correct',a.correct,'outcome',case when a.correct then 'independent_success' else 'review_failure' end);
end $$;
revoke all on function public.retention_sandbox_pilot_eligible(uuid),public.retention_sandbox_rate_allow(uuid),public.retention_sandbox_due_candidates(uuid),public.retention_sandbox_catalogue(uuid,text),public.retention_sandbox_issue(uuid,text,timestamptz,text,integer,text,text),public.retention_sandbox_assignment(uuid,uuid),public.retention_sandbox_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean),private.retention_sandbox_catalogue_rows() from public,anon,authenticated;
grant usage on schema private to service_role;
grant select on public.profiles to service_role;
grant select,insert,update on private.vocabulary_retention_sandbox_reviews,private.vocabulary_retention_sandbox_rate to service_role;
grant execute on function public.retention_sandbox_pilot_eligible(uuid),public.retention_sandbox_rate_allow(uuid),public.retention_sandbox_due_candidates(uuid),public.retention_sandbox_catalogue(uuid,text),public.retention_sandbox_issue(uuid,text,timestamptz,text,integer,text,text),public.retention_sandbox_assignment(uuid,uuid),public.retention_sandbox_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean),private.retention_sandbox_catalogue_rows() to service_role;
