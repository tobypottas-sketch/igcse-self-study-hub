-- Disposable fixture only. Never run against a live project.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema private;
create table public.profiles(id uuid primary key,role text not null,active boolean not null,must_change_password boolean not null default false,display_name text not null default 'Synthetic learner');
create table public.classes(id uuid primary key,active boolean not null);
create table public.student_class_memberships(student_id uuid,class_id uuid,ended_at timestamptz,started_at timestamptz not null default '2020-01-01');
create table public.teacher_classes(teacher_id uuid,class_id uuid);
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.test_actor',true),'')::uuid $$;
create table public.vocabulary_items(vocabulary_id text primary key,term text,senses jsonb,status text);
create table public.vocabulary_unit_occurrences(occurrence_id text primary key,vocabulary_id text,sense_id text,active boolean,status text);
create table public.activity_events(attempt_id uuid unique,user_id uuid,app_key text,event_type text,occurred_at timestamptz,metadata jsonb);
create table public.vocabulary_adaptive_challenges(challenge_id uuid primary key,student_id uuid,assistance_used boolean,status text);
create table public.vocabulary_adaptive_attempts(attempt_id uuid primary key,student_id uuid,challenge_id uuid,correct boolean,typed boolean,assisted boolean);
\ir ../../supabase/migrations/20261213123342_vocabulary_retention_pilot_foundation.sql
\ir ../../supabase/migrations/20261213123556_vocabulary_retention_admin_sandbox.sql
\ir ../../supabase/migrations/20261213124200_vocabulary_retention_teacher_analytics.sql
\ir ../../docs/vocabulary/retention-phase3d-sandbox-report.sql
\ir ../../docs/vocabulary/retention-phase3d-dashboard-correction.sql
\ir ../../docs/vocabulary/retention-phase3d-class-report.sql
do $$
declare
 a uuid:='00000000-0000-4000-8000-000000000001';
 b uuid:='00000000-0000-4000-8000-000000000002';
 c uuid:='00000000-0000-4000-8000-000000000003';
 attempt uuid:='00000000-0000-4000-8000-000000000004';
 h text:=repeat('a',64);
 d timestamptz:=clock_timestamp()-interval '2 days';
 r jsonb; rid uuid; result jsonb;
begin
 insert into public.profiles values(a,'student',true),(b,'student',true);
 insert into public.classes values(c,true);
 insert into public.student_class_memberships values(a,c,null),(b,c,null);
 insert into public.vocabulary_items values('v','sustainable','[{"senseId":"s","meaning":"Able to continue without exhausting resources."}]','live');
 insert into public.vocabulary_unit_occurrences values('o','v','s',true,'live');
 insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source) values(a,'o',d,d-interval '1 day',attempt,'historical');
 if public.retention_pilot_eligible(a) then raise exception 'pilot default must be off'; end if;
 insert into private.vocabulary_retention_pilot values(a,true),(b,true);
 if jsonb_array_length(public.retention_due_candidates(a))<>1 then raise exception 'due queue wrong'; end if;
 if jsonb_array_length(public.retention_due_candidates(b))<>0 then raise exception 'cross student queue'; end if;
 if public.retention_catalogue(b,'o') is not null then raise exception 'cross student content'; end if;
 r:=public.retention_issue(a,'o',d,h,1,'Able to continue without exhausting resources.','sustainable');
 if r is null then raise exception 'assignment absent'; end if;
 rid:=(r->>'review_id')::uuid;
 if public.retention_issue(a,'o',d,h,1,'Able to continue without exhausting resources.','sustainable') is distinct from r then raise exception 'assignment replay changed'; end if;
 if public.retention_assignment(b,rid) is not null then raise exception 'cross student assignment'; end if;
 result:=public.retention_settle(a,rid,attempt,'digest',h,1,true,true,true);
 if result->>'outcome' is distinct from 'independent_success' then raise exception 'wrong result'; end if;
 if public.retention_settle(a,rid,attempt,'digest',h,1,true,true,true) is distinct from result then raise exception 'settlement replay changed'; end if;
 if (select count(*) from private.vocabulary_retention_evidence)<>1 then raise exception 'duplicate evidence'; end if;
 if (select stage from private.vocabulary_retention_state where student_id=a and occurrence_id='o')<>1 then raise exception 'stage wrong'; end if;
 if jsonb_array_length(public.retention_due_candidates(a))<>0 then raise exception 'settled item still due'; end if;
 begin
 perform public.retention_settle(a,rid,c,'other',h,1,true,true,true);
 raise exception 'expected conflicting replay rejection';
 exception when others then if sqlerrm<>'REVIEW_ALREADY_SETTLED' then raise; end if; end;
 begin
 perform public.retention_settle(b,rid,c,'other',h,1,true,true,true);
 raise exception 'expected cross student rejection';
 exception when others then if sqlerrm not in ('REVIEW_BINDING_INVALID','REVIEW_DAILY_SLOT_REQUIRED') then raise; end if; end;
 if has_function_privilege('anon','public.retention_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean)','EXECUTE')
 or has_function_privilege('authenticated','public.retention_catalogue(uuid,text)','EXECUTE')
 or not has_function_privilege('service_role','public.retention_settle(uuid,uuid,uuid,text,text,integer,boolean,boolean,boolean)','EXECUTE') then raise exception 'migration role privileges incorrect'; end if;
 if has_table_privilege('authenticated','private.vocabulary_retention_evidence','SELECT') then raise exception 'evidence exposed'; end if;
 update private.vocabulary_retention_pilot set enabled=false where student_id=a;
 if public.retention_assignment(a,rid) is not null then raise exception 'revoked pilot access'; end if;
end $$;
select 'retention SQL candidate scenario passed' as result;

-- A student with eleven due targets receives at most ten daily slots.
do $$
declare b uuid:='00000000-0000-4000-8000-000000000002'; d timestamptz:=clock_timestamp()-interval '2 days'; h text:=repeat('b',64); r jsonb; i integer;
begin
 for i in 1..11 loop
 insert into public.vocabulary_unit_occurrences values('cap-'||i,'v','s',true,'live');
 insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source)
 values(b,'cap-'||i,d,d-interval '1 day',gen_random_uuid(),'historical');
 r:=public.retention_issue(b,'cap-'||i,d,h,1,'Able to continue without exhausting resources.','sustainable');
 if (i<=10 and r is null) or (i=11 and r is not null) then raise exception 'daily allocation boundary failed: %',i; end if;
 end loop;
 if public.retention_issue(b,'cap-1',d,h,1,'Able to continue without exhausting resources.','sustainable') is null then raise exception 'existing slot not resumable'; end if;
 if (select count(*) from private.vocabulary_retention_daily_slots where student_id=b)<>10 then raise exception 'slot replay consumed capacity'; end if;
 if jsonb_array_length(public.retention_due_candidates(b))<>10 then raise exception 'daily queue includes unallocated target'; end if;
end $$;

-- Ordinary attempts update the observed exposure timestamp, not the due schedule.
do $$
declare b uuid:='00000000-0000-4000-8000-000000000002';
 d timestamptz; exposure timestamptz:=clock_timestamp()-interval '1 minute';
begin
 select due_at into d from private.vocabulary_retention_state where student_id=b and occurrence_id='cap-1';
 insert into public.activity_events values(gen_random_uuid(),b,'vocabulary_paraphrase','question_attempt',exposure,'{"occurrence_id":"cap-1","target_id":"v"}');
 if (select last_exposure_at from private.vocabulary_retention_state where student_id=b and occurrence_id='cap-2')<>exposure then raise exception 'same-sense exposure not tracked'; end if;
 if (select due_at from private.vocabulary_retention_state where student_id=b and occurrence_id='cap-1')<>d then raise exception 'ordinary exposure changed due date'; end if;
 insert into public.activity_events values(gen_random_uuid(),b,'vocabulary_paraphrase','question_attempt',exposure-interval '1 day','{"occurrence_id":"cap-1","target_id":"v"}');
 if (select last_exposure_at from private.vocabulary_retention_state where student_id=b and occurrence_id='cap-1')<>exposure then raise exception 'older event moved exposure backwards'; end if;
end $$;

-- Historical seed is conservative, fixed-cutoff, pilot-only, sense-deduplicated,
-- and does not fabricate review evidence.
do $$
declare st uuid:='00000000-0000-4000-8000-000000000088';
 challenge uuid:=gen_random_uuid(); attempt uuid:=gen_random_uuid();
 cutoff timestamptz:=clock_timestamp()-interval '1 hour';
 meta jsonb:='{"occurrence_id":"seed-o","target_id":"seed-v","question_type":"type_word_from_definition","outcome":"correct","attempt_number":1,"support_level":"none","retry_used":false,"recovery":false}';
begin
 insert into public.profiles values(st,'student',true);
 insert into public.student_class_memberships values(st,'00000000-0000-4000-8000-000000000003',null);
 insert into public.vocabulary_items values('seed-v','commute','[]','live');
 insert into public.vocabulary_unit_occurrences values('seed-o','seed-v','s',true,'live'),('seed-o2','seed-v','s',true,'live');
 insert into public.activity_events values(attempt,st,'vocabulary_paraphrase','question_attempt',cutoff-interval '2 days',meta);
 if private.retention_seed_historical(st,cutoff)<>0 then raise exception 'seeded nonpilot'; end if;
 insert into private.vocabulary_retention_pilot values(st,true);
 if private.retention_seed_historical(st,cutoff)<>0 then raise exception 'seeded unverified legacy attempt'; end if;
 insert into public.vocabulary_adaptive_challenges values(challenge,st,false,'completed_verified');
 insert into public.vocabulary_adaptive_attempts values(attempt,st,challenge,true,true,true);
 if private.retention_seed_historical(st,cutoff)<>0 then raise exception 'seeded assisted attempt'; end if;
 update public.vocabulary_adaptive_attempts set assisted=false where attempt_id=attempt;
 insert into public.activity_events values(gen_random_uuid(),st,'vocabulary_paraphrase','question_attempt',cutoff+interval '30 minutes',meta||'{"occurrence_id":"seed-o2"}');
 if private.retention_seed_historical(st,cutoff)<>1 then raise exception 'qualifying historical evidence not seeded'; end if;
 if private.retention_seed_historical(st,cutoff)<>0 then raise exception 'seed replay changed state'; end if;
 if not exists(select 1 from private.vocabulary_retention_state where student_id=st and seed_attempt_id=attempt and seed_source='historical' and seed_cutoff=cutoff and last_review_at is null and last_exposure_at=cutoff+interval '30 minutes') then raise exception 'seed provenance or exposure missing'; end if;
 if exists(select 1 from private.vocabulary_retention_assignments where student_id=st) then raise exception 'seed fabricated review'; end if;
end $$;

-- Durable rate cap; check denial without consuming a new slot or evidence.
do $$
declare st uuid:='00000000-0000-4000-8000-000000000088'; i integer;
begin
 for i in 1..60 loop
 if not public.retention_rate_allow(st) then raise exception 'unexpected rate rejection'; end if;
 end loop;
 if public.retention_rate_allow(st) then raise exception 'rate cap bypassed'; end if;
 update private.vocabulary_retention_rate set minute_key=minute_key-interval '1 minute' where student_id=st;
 if not public.retention_rate_allow(st) then raise exception 'rate window did not roll over'; end if;
end $$;

-- Browser roles cannot call the admin sandbox RPCs, and students cannot
-- use them even via the trusted service adapter.
do $$
begin
 if has_function_privilege('authenticated','public.retention_sandbox_catalogue(uuid,text)','EXECUTE') or has_table_privilege('authenticated','private.vocabulary_retention_sandbox_reviews','SELECT') then raise exception 'sandbox exposed'; end if;
 if public.retention_sandbox_pilot_eligible('00000000-0000-4000-8000-000000000002') then raise exception 'student eligible for admin sandbox'; end if;
end $$;

-- Simulated China-day rollover: a prior-day allocation cannot authorize a new
-- response until it is allocated again. The next day has its own ten slots.
do $$
declare b uuid:='00000000-0000-4000-8000-000000000002'; rid uuid; d timestamptz; h text:=repeat('b',64);
begin
 if ('2026-12-13 15:59:59+00'::timestamptz at time zone 'Asia/Shanghai')::date<>'2026-12-13'::date
 or ('2026-12-13 16:00:00+00'::timestamptz at time zone 'Asia/Shanghai')::date<>'2026-12-14'::date then raise exception 'China midnight conversion failed'; end if;
 select review_id into rid from private.vocabulary_retention_assignments where student_id=b and occurrence_id='cap-1';
 select due_at into d from private.vocabulary_retention_state where student_id=b and occurrence_id='cap-1';
 update private.vocabulary_retention_daily_slots set school_day=school_day-1 where student_id=b;
 begin
 perform public.retention_settle(b,rid,gen_random_uuid(),'digest',h,1,true,true,true);
 raise exception 'old slot was accepted';
 exception when others then if sqlerrm<>'REVIEW_DAILY_SLOT_REQUIRED' then raise; end if; end;
 if (public.retention_issue(b,'cap-1',d,h,1,'Able to continue without exhausting resources.','sustainable')->>'review_id')::uuid is distinct from rid then raise exception 'rollover did not resume assignment'; end if;
 if (select count(*) from private.vocabulary_retention_daily_slots where student_id=b and school_day=(clock_timestamp() at time zone 'Asia/Shanghai')::date)<>1 then raise exception 'new day did not allocate exactly one slot'; end if;
 delete from public.profiles where id=b;
 if exists(select 1 from private.vocabulary_retention_state where student_id=b) or exists(select 1 from private.vocabulary_retention_assignments where student_id=b) or exists(select 1 from private.vocabulary_retention_daily_slots where student_id=b) then raise exception 'account deletion did not cascade'; end if;
end $$;
-- Live seed only adopts qualifying completed adaptive evidence after allowlisting.
do $$
declare st uuid:='00000000-0000-4000-8000-000000000087'; ch uuid:=gen_random_uuid(); att uuid:=gen_random_uuid();
begin
 insert into public.profiles values(st,'student',true);
 insert into public.student_class_memberships values(st,'00000000-0000-4000-8000-000000000003',null);
 insert into private.vocabulary_retention_pilot(student_id,enabled,enabled_at) values(st,true,clock_timestamp()-interval '2 days');
 insert into public.vocabulary_adaptive_challenges values(ch,st,false,'open');
 insert into public.activity_events values(att,st,'vocabulary_paraphrase','question_attempt',clock_timestamp()-interval '1 day','{"occurrence_id":"seed-o","target_id":"seed-v","question_type":"type_word_from_definition","outcome":"correct","attempt_number":1,"support_level":"none","retry_used":false,"recovery":false}');
 insert into public.vocabulary_adaptive_attempts values(att,st,ch,true,true,false);
 if public.retention_seed_live(st)<>0 then raise exception 'live seed accepted unfinished challenge'; end if;
 update public.vocabulary_adaptive_challenges set status='completed_verified' where challenge_id=ch;
 if public.retention_seed_live(st)<>1 or public.retention_seed_live(st)<>0 then raise exception 'live seed replay failed'; end if;
 if not exists(select 1 from private.vocabulary_retention_state where student_id=st and seed_source='live' and last_review_at is null) then raise exception 'live provenance wrong'; end if;
end $$;

-- Class report uses genuine evidence only and honors assigned-class access.
do $$
declare teacher uuid:='00000000-0000-4000-8000-000000000086'; outsider uuid:='00000000-0000-4000-8000-000000000085'; class_id uuid:='00000000-0000-4000-8000-000000000003'; report jsonb;
begin
 insert into public.profiles values(teacher,'teacher',true),(outsider,'teacher',true);
 insert into public.teacher_classes values(teacher,class_id);
 update private.vocabulary_retention_pilot set enabled=true where student_id='00000000-0000-4000-8000-000000000001';
 perform set_config('app.test_actor',teacher::text,true);
 report:=public.vocabulary_retention_class_report(class_id,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day',true);
 if report->>'attempts'<>'1' or report->>'correct'<>'1' or report->>'participating'<>'1' then raise exception 'report denominators wrong: %',report; end if;
 perform set_config('app.test_actor',outsider::text,true);
 begin
 perform public.vocabulary_retention_class_report(class_id,clock_timestamp()-interval '1 day',clock_timestamp()+interval '1 day',false);
 raise exception 'unassigned teacher gained access';
 exception when sqlstate '42501' then null; end;
 if has_function_privilege('anon','public.vocabulary_retention_class_report(uuid,timestamptz,timestamptz,boolean)','EXECUTE') then raise exception 'anonymous report access'; end if;
end $$;

-- Phase 3D: exact elapsed seconds at every interval edge, and isolated
-- synthetic administrator reporting over server-owned completed receipts.
do $$
declare
 a uuid:='00000000-0000-4000-8000-000000000071';
 b uuid:='00000000-0000-4000-8000-000000000072';
 d date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
 h text:=repeat('a',64); r jsonb; n integer; boundary numeric;
 gaps numeric[]:=array[0,86400,259200,604800,1209600,2419200,4838400];
begin
 for n in 1..7 loop
  boundary:=gaps[n];
  if private.retention_observed_bucket(boundary)<>n-1
   or (n>1 and private.retention_observed_bucket(boundary-0.000001)<>n-2)
  then raise exception 'interval edge %',n; end if;
 end loop;
 if private.retention_observed_bucket(-1) is not null or private.retention_observed_bucket(null) is not null then raise exception 'invalid gap'; end if;
 insert into public.profiles(id,role,active) values(a,'admin',true),(b,'admin',true);
 -- Every bucket has one successful and one failed recall, with genuine elapsed
 -- timestamps relative to a preceding completed synthetic snapshot.
 for n in 1..7 loop
  for j in 1..2 loop
   -- use preceding day for zero-duration bucket but keep actual timestamps
   -- one second apart around China midnight, not arbitrary day-number subtraction.
   insert into private.vocabulary_retention_sandbox_reviews(admin_id,school_day,occurrence_id,scheduled_at,content_id,content_version,prompt_snapshot,answer_snapshot,attempt_id,response_fingerprint,correct,reviewed_at,next_due_at)
   values(a,d-1-greatest(1,ceil(gaps[n]/86400)::int),'bucket-'||n||'-'||j,(d-1-greatest(1,ceil(gaps[n]/86400)::int))::timestamp at time zone 'Asia/Shanghai',h,1,'Synthetic definition','word-'||n||'-'||j,gen_random_uuid(),'previous',true,
    ((d-1)::timestamp at time zone 'Asia/Shanghai')-greatest(1,gaps[n])*interval '1 second',
    ((d-1)::timestamp at time zone 'Asia/Shanghai')-greatest(1,gaps[n])*interval '1 second'+interval '1 day'),
   (a,d-1,'bucket-'||n||'-'||j,(d-1)::timestamp at time zone 'Asia/Shanghai',h,1,'Synthetic definition','word-'||n||'-'||j,gen_random_uuid(),'current',j=1,
    (d-1)::timestamp at time zone 'Asia/Shanghai',((d-1)::timestamp at time zone 'Asia/Shanghai')+interval '1 day');
  end loop;
 end loop;
 insert into private.vocabulary_retention_sandbox_reviews(admin_id,school_day,occurrence_id,scheduled_at,content_id,content_version,prompt_snapshot,answer_snapshot)
 values(a,d-1,'missed',(d-1)::timestamp at time zone 'Asia/Shanghai',h,1,'Not completed','do-not-leak-missed'),
 (a,d,'open',d::timestamp at time zone 'Asia/Shanghai',h,1,'Not completed','do-not-leak-open'),
 (b,d,'other',d::timestamp at time zone 'Asia/Shanghai',h,1,'Not completed','other-admin-secret');
 -- Revised content must not inherit a comparable interval.
 insert into private.vocabulary_retention_sandbox_reviews(admin_id,school_day,occurrence_id,scheduled_at,content_id,content_version,prompt_snapshot,answer_snapshot,attempt_id,response_fingerprint,correct,reviewed_at)
 values(a,d-2,'changed',(d-2)::timestamp at time zone 'Asia/Shanghai',h,1,'Old','old',gen_random_uuid(),'old',true,(d-2)::timestamp at time zone 'Asia/Shanghai'),
 (a,d-1,'changed',(d-1)::timestamp at time zone 'Asia/Shanghai',repeat('b',64),1,'New','new',gen_random_uuid(),'new',false,(d-1)::timestamp at time zone 'Asia/Shanghai');
 perform set_config('app.test_actor',a::text,true);
 r:=public.retention_sandbox_report();
 if r->>'allocated'<>'32' or r->>'attempts'<>'30' or r->>'correct'<>'22' or r->>'failures'<>'8'
 or r->>'knownIntervals'<>'14' or r->>'unknownIntervals'<>'16' or r->>'missed'<>'1' or r->>'open'<>'1'
 then raise exception 'report reconciliation %',r; end if;
 if exists(select 1 from jsonb_array_elements(r->'intervals') i where i->>'attempts'<>'2' or i->>'correct'<>'1' or i->>'failures'<>'1') then raise exception 'interval distribution %',r; end if;
 if r::text like '%do-not-leak%' or r::text like '%other-admin-secret%' then raise exception 'unanswered prompt disclosure'; end if;
 perform set_config('app.test_actor',b::text,true);
 if public.retention_sandbox_report()->>'allocated'<>'1' then raise exception 'cross-admin report'; end if;
 perform set_config('app.test_actor','00000000-0000-4000-8000-000000000086',true);
 begin perform public.retention_sandbox_report(); raise exception 'nonadmin report access'; exception when sqlstate '42501' then null; end;
 if has_function_privilege('anon','public.retention_sandbox_report()','EXECUTE') or has_table_privilege('authenticated','private.vocabulary_retention_sandbox_reviews','SELECT') then raise exception 'report privilege leak'; end if;
end $$;

-- Real candidate scheduler + settlement against isolated synthetic class:
-- seven completed reviews, one missed prior slot, one open slot; exact
-- failed current targets are the only follow-up evidence.
do $$
declare st uuid:='00000000-0000-4000-8000-000000000073';
 teacher uuid:='00000000-0000-4000-8000-000000000074';
 klass uuid:='00000000-0000-4000-8000-000000000075';
 at_time timestamptz:=clock_timestamp(); h text:=repeat('a',64);
 d date:=(at_time at time zone 'Asia/Shanghai')::date;
 gaps integer[]:=array[1,86401,259201,604801,1209601,2419201,4838401];
 i integer; target text; r jsonb; rid uuid;
begin
 insert into public.profiles(id,role,active) values(st,'student',true),(teacher,'teacher',true);
 insert into public.classes values(klass,true);
 insert into public.teacher_classes values(teacher,klass);
 insert into public.student_class_memberships(student_id,class_id,ended_at) values(st,klass,null);
 insert into private.vocabulary_retention_pilot(student_id,enabled) values(st,true);
 insert into public.vocabulary_items values('phase3d-v','retain','[{"senseId":"s","meaning":"Keep in memory."}]','live');
 for i in 1..8 loop
  target:='phase3d-'||i;
  insert into public.vocabulary_unit_occurrences values(target,'phase3d-v','s',true,'live');
  insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source)
  values(st,target,at_time-interval '1 day',at_time-coalesce(gaps[i],86401)*interval '1 second',gen_random_uuid(),'historical');
  r:=public.retention_issue(st,target,at_time-interval '1 day',h,1,'Keep in memory.','retain');
  if r is null then raise exception 'fixture issue failed'; end if;
  rid:=(r->>'review_id')::uuid;
  if i=2 then insert into private.vocabulary_retention_daily_slots values(st,d-1,rid); end if;
  if i<=7 then perform public.retention_settle(st,rid,gen_random_uuid(),'digest',h,1,i%2=1,true,true); end if;
 end loop;
 perform set_config('app.test_actor',teacher::text,true);
 r:=public.vocabulary_retention_class_report(klass,at_time-interval '2 days',at_time+interval '1 day',true);
 if r->>'allocated'<>'9' or r->>'attempts'<>'7' or r->>'correct'<>'4' or r->>'failures'<>'3'
 or r->>'missed'<>'1' or r->>'open'<>'1' or jsonb_array_length(r->'followUp')<>3
 then raise exception 'real candidate report reconciliation: %',r; end if;
 if exists(select 1 from jsonb_array_elements(r->'intervals') item where item->>'attempts'<>'1') then raise exception 'real candidate interval reconciliation'; end if;
 -- Changing the existing content preserves historical failure but excludes it
 -- from current exact-target follow-up.
 update public.vocabulary_items set senses='[{"senseId":"s","meaning":"Revised definition."}]' where vocabulary_id='phase3d-v';
 r:=public.vocabulary_retention_class_report(klass,at_time-interval '2 days',at_time+interval '1 day',true);
 if r->>'failures'<>'3' or jsonb_array_length(r->'followUp')<>0 then raise exception 'revision follow-up not invalidated'; end if;
end $$;

-- Independent reconciliation against persisted synthetic opportunities; use a
-- correlated prior completed row, not the dashboard's window calculation.
do $$
declare r jsonb; admin uuid:='00000000-0000-4000-8000-000000000071'; expected record; i integer; n integer; c integer;
begin
 perform set_config('app.test_actor',admin::text,true);
 r:=public.retention_sandbox_dashboard();
 select count(*) allocated,count(correct) attempts,count(*) filter(where correct) successes,
 count(*) filter(where correct is null and offset_seconds=0) open,
 count(*) filter(where correct is null and offset_seconds<0) missed,
 count(distinct learner) learners into expected from private.retention_dashboard_fixture;
 if expected.allocated<1000 or expected.learners<>20 or expected.open=0 or expected.missed=0 or
 (r->>'allocated')::int<>expected.allocated or (r->>'attempts')::int<>expected.attempts or
 (r->>'correct')::int<>expected.successes or (r->>'open')::int<>expected.open or
 (r->>'missed')::int<>expected.missed or jsonb_array_length(r->'students')<>20
 then raise exception 'fictional report counts mismatch'; end if;
 for i in 0..6 loop
 with independently_observed as (
 select f.correct,f.offset_seconds-(select max(p.offset_seconds) from private.retention_dashboard_fixture p
 where p.learner=f.learner and p.target=f.target and p.correct is not null and p.offset_seconds<f.offset_seconds) gap
 from private.retention_dashboard_fixture f where f.correct is not null)
 select count(*),count(*) filter(where correct) into n,c from independently_observed
 where private.retention_observed_bucket(gap::numeric)=i;
 if n<5 or (r->'intervals'->i->>'attempts')::int<>n or (r->'intervals'->i->>'correct')::int<>c then raise exception 'fixture interval % mismatch',i; end if;
 end loop;
 if (r->>'unknownIntervals')::int<=0 or not exists(select 1 from jsonb_array_elements(r->'students') s where (s->>'known')::int<3)
 or not exists(select 1 from jsonb_array_elements(r->'pairs') p where (p->>'recurring')::boolean)
 or not exists(select 1 from jsonb_array_elements(r->'pairs') p where (p->>'recovered')::boolean)
 or exists(select 1 from jsonb_array_elements(r->'pairs') p where (p->>'known_failures')::int<2 and ((p->>'recurring')::boolean or (p->>'recovered')::boolean))
 then raise exception 'missing evidence scenarios'; end if;
 if (r->'preview'->>'allocated')::int<>32 then raise exception 'administrator interactive preview lost'; end if;
 perform set_config('app.test_actor','00000000-0000-4000-8000-000000000072',true);
 if (public.retention_sandbox_dashboard()->'preview'->>'allocated')::int<>1 then raise exception 'cross-admin private preview'; end if;
 perform set_config('app.test_actor','00000000-0000-4000-8000-000000000086',true);
 begin perform public.retention_sandbox_dashboard(); raise exception 'nonadmin fixture access'; exception when sqlstate '42501' then null; end;
 if has_table_privilege('authenticated','private.retention_dashboard_fixture','SELECT') or has_function_privilege('anon','public.retention_sandbox_dashboard()','EXECUTE') then raise exception 'fixture access leak'; end if;
end $$;
