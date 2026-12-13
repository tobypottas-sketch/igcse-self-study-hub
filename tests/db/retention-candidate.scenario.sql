-- Disposable fixture only. Never run against a live project.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema private;
create table public.profiles(id uuid primary key,role text not null,active boolean not null,must_change_password boolean not null default false);
create table public.classes(id uuid primary key,active boolean not null);
create table public.student_class_memberships(student_id uuid,class_id uuid,ended_at timestamptz);
create table public.vocabulary_items(vocabulary_id text primary key,term text,senses jsonb,status text);
create table public.vocabulary_unit_occurrences(occurrence_id text primary key,vocabulary_id text,sense_id text,active boolean,status text);
create table public.activity_events(attempt_id uuid unique,user_id uuid,app_key text,event_type text,occurred_at timestamptz,metadata jsonb);
create table public.vocabulary_adaptive_challenges(challenge_id uuid primary key,student_id uuid,assistance_used boolean);
create table public.vocabulary_adaptive_attempts(attempt_id uuid primary key,student_id uuid,challenge_id uuid,correct boolean,typed boolean,assisted boolean);
\ir ../../supabase/migrations/20261213123342_vocabulary_retention_pilot_foundation.sql
\ir ../../supabase/migrations/20261213123556_vocabulary_retention_admin_sandbox.sql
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
 insert into public.vocabulary_adaptive_challenges values(challenge,st,false);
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
