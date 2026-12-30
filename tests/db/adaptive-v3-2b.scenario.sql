-- V3.2b synthetic scenario (never run against production). Executed on disposable Postgres.
begin;
insert into public.profiles(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
create temp table outcomes(label text,ok boolean);
grant all on outcomes to authenticated,service_role;

create function pg_temp.material(p_pathway text) returns jsonb language sql stable as $$
 select jsonb_agg(jsonb_build_object(
  'stage',st,'position',m.position,'occurrence_id',m.occurrence_id,
  'question_family',case
    when p_pathway='meaning' and st='recall' then 'type_word_from_definition'
    when p_pathway='meaning' and st='mastery' then 'gloss_in_context_type'
    when st='recall' then 'type_missing_word' else 'type_in_passage' end,
  'content_source',case when p_pathway='meaning' and st='recall' then 'item' else 'context' end,
  'context_id',case
    when p_pathway='meaning' and st='mastery' then m.occurrence_id||'_meaning'
    when p_pathway='context' and st='recall' then m.occurrence_id||'_gap_1'
    when p_pathway='context' and st='mastery' then m.occurrence_id||'_gap_2'
    else null end,
  'activity_content_id',null,
  'prompt_fingerprint',md5(p_pathway||st||m.occurrence_id)
 ) order by st,m.position)
 from public.vocabulary_set_members m
 cross join unnest(array['recall','mastery']) st
 where m.unit_number=4 and m.pathway_id=p_pathway and m.set_number=1;
$$;

create function pg_temp.issue(p_student uuid,p_pathway text) returns uuid
language plpgsql as $$
declare j jsonb; v_questions jsonb;
begin
 insert into public.vocabulary_adaptive_pilot_enrollment values (p_student,4,p_pathway,1)
 on conflict do nothing;
 v_questions:=pg_temp.material(p_pathway);
 perform set_config('request.jwt.claim.role','service_role',true);
 execute 'set local role service_role';
 j:=public.issue_vocabulary_adaptive_challenge(p_student,p_pathway,1,v_questions);
 execute 'reset role';
 return (j->>'challenge_id')::uuid;
end $$;

create function pg_temp.settle(p_student uuid,p_challenge uuid,p_stage text) returns jsonb
language plpgsql as $$
declare j jsonb;
begin
 perform set_config('request.jwt.claim.role','service_role',true);
 execute 'set local role service_role';
 j:=public.settle_vocabulary_adaptive_challenge(p_student,p_challenge,p_stage);
 execute 'reset role';
 return j;
end $$;

create function pg_temp.answer_stage(p_student uuid,p_challenge uuid,p_stage text,p_correct_count int default 10)
returns void language plpgsql as $$
declare a record; s integer := 0; v_id text;
begin
 for a in select * from public.vocabulary_adaptive_assignments
   where challenge_id=p_challenge and stage=p_stage order by position
 loop
  s:=s+1;
  v_id:=case when a.content_source='context' then a.context_id
    else 'item:vocab_t'||a.position||':t'||a.position||'_1' end;
  perform public.commit_vocabulary_attempt(jsonb_build_object(
    'student_id',p_student,'attempt_id',gen_random_uuid(),
    'update_mastery',false,'app_key','vocabulary_paraphrase',
    'event_type','question_attempt',
    'activity_id',a.occurrence_id||':'||v_id||':'||a.question_family,
    'score',case when s<=p_correct_count then 1 else 0 end,'max_score',1,
    'metadata',jsonb_build_object(
     'unit_number',4,'occurrence_id',a.occurrence_id,'question_type',a.question_family,
     'outcome',case when s<=p_correct_count then 'correct' else 'try_again' end,
     'attempt_number',1,'retry_used',false,'support_level','none',
     'adaptive_challenge_id',p_challenge,'adaptive_question_id',a.question_id,
     'adaptive_content_source',a.content_source,'adaptive_content_id',v_id,
     'adaptive_answer_digest',repeat('a',64))));
 end loop;
end $$;

-- Disabled-by-default route: a service caller still cannot issue a challenge.
do $$
begin
 begin
   perform pg_temp.issue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','meaning');
   insert into outcomes values ('disabled pilot rejects issuance',false);
 exception when others then
   insert into outcomes values ('disabled pilot rejects issuance',sqlerrm like '%disabled%');
 end;
end $$;
update public.vocabulary_adaptive_pilot set enabled=true;

do $$
declare material jsonb := pg_temp.material('context');
begin
 begin
  perform set_config('request.jwt.claim.role','service_role',true);
  execute 'set local role service_role';
  perform public.issue_vocabulary_adaptive_challenge('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','context',1,material);
  raise exception 'Expected non-enrolled learner to be rejected';
 exception when insufficient_privilege then
  if sqlerrm <> 'Adaptive pilot enrollment required' then raise; end if;
 end;
end $$;
create temp table issued as select pg_temp.issue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','meaning') id;
insert into outcomes select 'meaning issued 20 unique stage assignments',
 (select count(*)=20 from public.vocabulary_adaptive_assignments where challenge_id=issued.id)
 and (select count(distinct question_id)=20 from public.vocabulary_adaptive_assignments where challenge_id=issued.id) from issued;
insert into outcomes select 'repeat issue resumes original identity',
 pg_temp.issue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','meaning')=issued.id from issued;

-- A direct service-role insertion (without the authoritative RPC marker)
-- must never manufacture qualification evidence, even with valid assignment IDs.
do $adaptive_direct$ declare a record;
begin
 select * into a from public.vocabulary_adaptive_assignments
 where challenge_id=(select id from issued) and stage='recall' and position=1;
 begin
   insert into public.activity_events(user_id,app_key,event_type,attempt_id,activity_id,score,max_score,metadata)
   values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','vocabulary_paraphrase','question_attempt',
     gen_random_uuid(),'direct',1,1,jsonb_build_object(
       'unit_number',4,'occurrence_id',a.occurrence_id,'question_type',a.question_family,
       'outcome','correct','adaptive_challenge_id',a.challenge_id,
       'adaptive_question_id',a.question_id,'adaptive_content_source',a.content_source,
       'adaptive_content_id','item:vocab_t1:t1_1',
       'adaptive_answer_digest',repeat('b',64)));
   insert into outcomes values ('direct event cannot mint adaptive qualification',false);
 exception when others then
   insert into outcomes values ('direct event cannot mint adaptive qualification',
      sqlerrm like '%authoritative commit%');
 end;
end $adaptive_direct$;

-- Reject forged question IDs inside the SAME transaction as event insertion.
do $$ declare v_id uuid := (select id from issued);
begin
 begin
   perform public.commit_vocabulary_attempt(jsonb_build_object(
     'student_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','attempt_id',gen_random_uuid(),
     'update_mastery',false,'app_key','vocabulary_paraphrase',
     'event_type','question_attempt','activity_id','forged', 'score',1,'max_score',1,
     'metadata',jsonb_build_object('unit_number',4,'occurrence_id','u4_t1',
       'question_type','type_word_from_definition','outcome','correct',
       'adaptive_challenge_id',v_id,'adaptive_question_id',gen_random_uuid(),
       'adaptive_content_source','item','adaptive_content_id','item:vocab_t1:t1_1',
       'adaptive_answer_digest',repeat('c',64))));
   insert into outcomes values ('forged question rejected atomically',false);
 exception when others then
   insert into outcomes values ('forged question rejected atomically',true);
 end;
end $$;
insert into outcomes select 'forged event did not persist',
 count(*)=0 from public.activity_events where user_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

do $$begin
  begin
   insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number)
   values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',4,'meaning',1);
   insert into outcomes values ('legacy set cannot bypass open challenge',false);
  exception when others then
   insert into outcomes values ('legacy set cannot bypass open challenge',true);
  end;
end $$;

select pg_temp.answer_stage('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select id from issued),'recall',10);
-- Replaying a committed attempt is idempotent only for the SAME payload.
-- A different answer or question with the same ID is a hard rejection.
do $adaptive_retry$ declare e record; payload jsonb; outcome jsonb;
begin
 select attempt_id,user_id,activity_id,score,max_score,metadata into e
 from public.activity_events
 where user_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
   and metadata->>'adaptive_challenge_id'=(select id::text from issued)
 order by activity_id limit 1;
 payload:=jsonb_build_object('student_id',e.user_id,'attempt_id',e.attempt_id,
   'update_mastery',false,'app_key','vocabulary_paraphrase','event_type','question_attempt',
   'activity_id',e.activity_id,'score',e.score,'max_score',e.max_score,'metadata',e.metadata);
 outcome:=public.commit_vocabulary_attempt(payload);
 insert into outcomes values ('identical attempt ID is safe idempotent replay',
   outcome->>'duplicate'='true');
 begin
   perform public.commit_vocabulary_attempt(jsonb_set(payload,'{metadata,outcome}','"try_again"'));
   insert into outcomes values ('changed outcome cannot reuse attempt ID',false);
 exception when others then
   insert into outcomes values ('changed outcome cannot reuse attempt ID',
     sqlerrm like '%different content%');
 end;
 begin
   perform public.commit_vocabulary_attempt(jsonb_set(payload,'{metadata,adaptive_answer_digest}',to_jsonb(repeat('f',64))));
   insert into outcomes values ('different typed response cannot reuse attempt ID',false);
 exception when others then
   insert into outcomes values ('different typed response cannot reuse attempt ID',
     sqlerrm like '%different content%');
 end;
 begin
   perform public.commit_vocabulary_attempt(jsonb_set(payload,'{metadata,adaptive_question_id}',
     to_jsonb(gen_random_uuid()::text)));
   insert into outcomes values ('changed question cannot reuse attempt ID',false);
 exception when others then
   insert into outcomes values ('changed question cannot reuse attempt ID',
     sqlerrm like '%different content%');
 end;
end $adaptive_retry$;
insert into outcomes select 'recall qualifies exactly ten first correct responses',
 (pg_temp.settle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id,'recall')->>'status')='recall_verified' from issued;
-- An obsolete Recall request must return its original result, even after Mastery
-- has been answered. It must not settle the new stage or write a completion.
insert into outcomes select 'late Recall retry stays bound to Recall',
 (pg_temp.settle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id,'recall')->>'duplicate')='true'
 from issued;
insert into outcomes select 'recall qualification advances only challenge stage',
 status='recall_verified' and stage='mastery' and
 not exists (select 1 from public.vocabulary_adaptive_completions) from public.vocabulary_adaptive_challenges
 where challenge_id=(select id from issued);
select pg_temp.answer_stage('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select id from issued),'mastery',10);
insert into outcomes select 'mastery records separate verified accelerated completion',
 (pg_temp.settle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id,'mastery')->>'status')='completed_verified' from issued;
insert into outcomes select 'exactly one completion and no fabricated standard stages',
 (select count(*)=1 from public.vocabulary_adaptive_completions where challenge_id=issued.id)
 and not exists(select 1 from public.vocabulary_pathway_sets where student_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
 from issued;
insert into outcomes select 'completion settlement is idempotent',
 (pg_temp.settle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id,'mastery')->>'duplicate')='true' from issued;

create temp table wrong as select pg_temp.issue('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','context') id;
select pg_temp.answer_stage('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',(select id from wrong),'recall',9);
insert into outcomes select 'one incorrect answer triggers supported fallback',
 (pg_temp.settle('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',id,'recall')->>'status')='supported' from wrong;
insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',4,'context',1);
insert into outcomes select 'supported learner can resume ordinary standard set',
 count(*)=1 from public.vocabulary_pathway_sets where student_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

create temp table repeated as select pg_temp.issue('cccccccc-cccc-4ccc-8ccc-cccccccccccc','context') id;
select pg_temp.answer_stage('cccccccc-cccc-4ccc-8ccc-cccccccccccc',(select id from repeated),'recall',10);
select public.commit_vocabulary_attempt(jsonb_build_object(
 'student_id','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
 'attempt_id',gen_random_uuid(),'update_mastery',false,
 'app_key','vocabulary_paraphrase','event_type','question_attempt',
 'activity_id','repeat','score',1,'max_score',1,
 'metadata',jsonb_build_object('unit_number',4,'occurrence_id',a.occurrence_id,
 'question_type',a.question_family,'outcome','correct','attempt_number',2,
 'adaptive_challenge_id',a.challenge_id,'adaptive_question_id',a.question_id,
 'adaptive_content_source',a.content_source,'adaptive_content_id',a.context_id,
  'adaptive_answer_digest',repeat('d',64))))
from public.vocabulary_adaptive_assignments a where a.challenge_id=(select id from repeated)
 and a.stage='recall' and a.position=1;
insert into outcomes select 'retry blocks accelerated qualification',
 (pg_temp.settle('cccccccc-cccc-4ccc-8ccc-cccccccccccc',id,'recall')->>'status')='supported' from repeated;

insert into public.profiles(id) values ('56565656-5656-4565-8565-565656565656');
create temp table revoked as select pg_temp.issue('56565656-5656-4565-8565-565656565656','meaning') id;
delete from public.vocabulary_adaptive_pilot_enrollment
where student_id='56565656-5656-4565-8565-565656565656' and pathway_id='meaning';
insert into outcomes select 'revoking enrollment releases an open challenge',
 status='disabled' and settled_at is not null from public.vocabulary_adaptive_challenges
 where challenge_id=(select id from revoked);

create temp table disabled as select pg_temp.issue('dddddddd-dddd-4ddd-8ddd-dddddddddddd','meaning') id;
update public.vocabulary_adaptive_pilot set enabled=false where pathway_id='meaning';
insert into outcomes select 'pilot disable safely closes active challenge',
 status='disabled' and settled_at is not null from public.vocabulary_adaptive_challenges
 where challenge_id=(select id from disabled);
insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd',4,'meaning',1);
insert into outcomes select 'disabled learner resumes standard learning',
 count(*)=1 from public.vocabulary_pathway_sets where student_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';

-- Both pathways must succeed independently. A clean Recall does not imply
-- a clean Mastery: one incorrect transfer response must fall back safely.
insert into public.profiles(id) values
 ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
 ('ffffffff-ffff-4fff-8fff-ffffffffffff'),
 ('99999999-9999-4999-8999-999999999999');
update public.vocabulary_adaptive_pilot set enabled=true where pathway_id='meaning';
create temp table context_success as
 select pg_temp.issue('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','context') id;
select pg_temp.answer_stage('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',(select id from context_success),'recall',10);
select pg_temp.settle('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',(select id from context_success),'recall');
select pg_temp.answer_stage('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',(select id from context_success),'mastery',10);
insert into outcomes select 'Context clean Recall and Mastery verifies once',
 (pg_temp.settle('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',id,'mastery')->>'status')='completed_verified'
 from context_success;
create temp table mastery_failed as
 select pg_temp.issue('ffffffff-ffff-4fff-8fff-ffffffffffff','meaning') id;
select pg_temp.answer_stage('ffffffff-ffff-4fff-8fff-ffffffffffff',(select id from mastery_failed),'recall',10);
select pg_temp.settle('ffffffff-ffff-4fff-8fff-ffffffffffff',(select id from mastery_failed),'recall');
select pg_temp.answer_stage('ffffffff-ffff-4fff-8fff-ffffffffffff',(select id from mastery_failed),'mastery',9);
insert into outcomes select 'failed Mastery keeps Recall evidence but falls back',
 (pg_temp.settle('ffffffff-ffff-4fff-8fff-ffffffffffff',id,'mastery')->>'status')='supported'
 and not exists (select 1 from public.vocabulary_adaptive_completions where challenge_id=id)
 from mastery_failed;
create temp table expired as
 select pg_temp.issue('99999999-9999-4999-8999-999999999999','meaning') id;
update public.vocabulary_adaptive_challenges
set issued_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'
where challenge_id=(select id from expired);
insert into outcomes select 'stale challenge expires permanently',
 (pg_temp.settle('99999999-9999-4999-8999-999999999999',id,'recall')->>'status')='expired'
 from expired;
insert into outcomes select 'expiry cannot reset challenge identity',
 (select challenge_id from public.vocabulary_adaptive_challenges
  where student_id='99999999-9999-4999-8999-999999999999' and pathway_id='meaning')
  =pg_temp.issue('99999999-9999-4999-8999-999999999999','meaning') from expired;
insert into outcomes select 'fallback preserves failed Mastery attempts',
 count(*)=10 from public.vocabulary_adaptive_attempts
 where challenge_id=(select id from mastery_failed)
 and question_id in (select question_id from public.vocabulary_adaptive_assignments
  where challenge_id=(select id from mastery_failed) and stage='mastery');

-- Content invalidation releases an open challenge without erasing prior attempts.
insert into public.profiles(id) values ('77777777-7777-4777-8777-777777777777');
create temp table content_changed as
 select pg_temp.issue('77777777-7777-4777-8777-777777777777','context') id;
select pg_temp.answer_stage('77777777-7777-4777-8777-777777777777',(select id from content_changed),'recall',10);
insert into outcomes select 'content invalidation safely releases blocked standard route',
 (public.abandon_vocabulary_adaptive_challenge(
  '77777777-7777-4777-8777-777777777777',id,'curated_content_changed')->>'status')='supported'
 from content_changed;
insert into outcomes select 'content fallback preserves committed first-response evidence',
 count(*)=10 from public.vocabulary_adaptive_attempts
 where challenge_id=(select id from content_changed);
insert into public.vocabulary_pathway_sets(student_id,unit_number,pathway_id,set_number)
 values('77777777-7777-4777-8777-777777777777',4,'context',1);
insert into outcomes select 'content-invalidated student can resume standard learning',
 count(*)=1 from public.vocabulary_pathway_sets
 where student_id='77777777-7777-4777-8777-777777777777';
insert into outcomes select 'content fallback cannot mint accelerated completion',
 not exists (select 1 from public.vocabulary_adaptive_completions
 where challenge_id=(select id from content_changed));

-- Assistance is a durable server flag, not a browser-only hint.
-- Even ten previously correct responses cannot become accelerated mastery.
insert into public.profiles(id) values ('88888888-8888-4888-8888-888888888888');
create temp table assisted_challenge as
 select pg_temp.issue('88888888-8888-4888-8888-888888888888','meaning') id;
select pg_temp.answer_stage('88888888-8888-4888-8888-888888888888',
 (select id from assisted_challenge),'recall',10);
do $assist_guard$ declare c uuid:=(select id from assisted_challenge);
begin
 begin
   perform public.record_vocabulary_adaptive_assistance(
     '88888888-8888-4888-8888-888888888888',c,'recall',gen_random_uuid(),'hint');
   insert into outcomes values ('unissued question cannot report assistance',false);
 exception when others then
   insert into outcomes values ('unissued question cannot report assistance',
     sqlerrm like '%not issued%');
 end;
end $assist_guard$;
insert into outcomes select 'authoritative assistance flag persists',
 (public.record_vocabulary_adaptive_assistance(
  '88888888-8888-4888-8888-888888888888',id,'recall',null,'hint')->>'assistanceUsed')='true'
 from assisted_challenge;
insert into outcomes select 'correct answers with in-app help cannot accelerate',
 (pg_temp.settle('88888888-8888-4888-8888-888888888888',id,'recall')->>'status')='supported'
 from assisted_challenge;
insert into outcomes select 'assisted attempt evidence is retained',
 count(*)=10 from public.vocabulary_adaptive_attempts
 where challenge_id=(select id from assisted_challenge);
insert into outcomes select 'assisted challenge never grants verified completion',
 not exists (select 1 from public.vocabulary_adaptive_completions
 where challenge_id=(select id from assisted_challenge));

-- A verified accelerated Set must never be re-opened as a standard Set.
insert into public.vocabulary_set_members(unit_number,pathway_id,set_number,position,occurrence_id)
select 4,'meaning',2,i,'u4_next'||i from generate_series(1,10) i;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
-- Legacy clients supply no next-Set hint; the server must select the first incomplete Set.
create temp table mixed_next as
select public.start_vocabulary_mission(4,'pathway','meaning','recognise','stage',false,true,null) j;
insert into outcomes select 'accelerated Set 1 followed by standard Set 2',
 j->>'set_number'='2' and j->>'pathway_stage'='recognise' from mixed_next;
insert into outcomes select 'mixed route creates no phantom standard Set 1',
 not exists(select 1 from public.vocabulary_pathway_sets where student_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and unit_number=4 and pathway_id='meaning' and set_number=1);
-- Reaching the final published Set must never create an empty phantom Set.
update public.vocabulary_pathway_sets
set stage='mastery',phase='stage',status='maintain',completed_at=now()
where student_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  and unit_number=4 and pathway_id='meaning' and set_number=2;
do $final_set$ begin
 begin
   perform public.start_vocabulary_mission(4,'pathway','meaning','recognise','stage',false,true,3);
   insert into outcomes values ('final published Set blocks phantom Set 3',false);
 exception when others then
   insert into outcomes values ('final published Set blocks phantom Set 3',
     sqlerrm like '%No further Set is available%');
 end;
end $final_set$;
insert into outcomes select 'no unpublished Set 3 row',
 not exists(select 1 from public.vocabulary_pathway_sets
  where student_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  and unit_number=4 and pathway_id='meaning' and set_number=3);

-- Changed published membership cannot silently skip missing prerequisite targets.
insert into public.profiles(id) values ('66666666-6666-4666-8666-666666666666');
delete from public.vocabulary_set_members
where unit_number=4 and pathway_id='meaning' and set_number=1 and position=10;
select set_config('request.jwt.claim.sub','66666666-6666-4666-8666-666666666666',true);
do $prerequisite_guard$ begin
 begin
   perform public.start_vocabulary_mission(4,'pathway','meaning','recognise','stage',false,true,2);
   insert into outcomes values ('incomplete prerequisite cannot skip to Set 2',false);
 exception when others then
   insert into outcomes values ('incomplete prerequisite cannot skip to Set 2',
     sqlerrm like '%No further Set is available%');
 end;
end $prerequisite_guard$;
insert into outcomes select 'missing prerequisite creates no Set progression',
 not exists(select 1 from public.vocabulary_pathway_sets
  where student_id='66666666-6666-4666-8666-666666666666'
    and unit_number=4 and pathway_id='meaning');

-- Replacing a verified target makes historical accelerated completion stale.
-- The original verified challenge remains auditable, while the learner may
-- complete the newly published Set through real standard missions.
insert into public.vocabulary_set_members(unit_number,pathway_id,set_number,position,occurrence_id)
values(4,'meaning',1,10,'u4_substituted_target');
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
create temp table revised_curriculum as
select public.start_vocabulary_mission(4,'pathway','meaning','recognise','stage',false,true,1) j;
insert into outcomes select 'changed verified Set can reopen as standard learning',
 j->>'set_number'='1' and j->>'pathway_stage'='recognise' from revised_curriculum;
insert into outcomes select 'historical verified challenge remains recorded',
 exists(select 1 from public.vocabulary_adaptive_completions
  where student_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and unit_number=4 and pathway_id='meaning' and set_number=1)
 and exists(select 1 from public.vocabulary_pathway_sets
  where student_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and unit_number=4 and pathway_id='meaning' and set_number=1 and status='active');

-- A retired historical accelerated prerequisite must not unlock a higher
-- accelerated Set until current curriculum mastery is independently restored.
insert into public.vocabulary_set_members(unit_number,pathway_id,set_number,position,occurrence_id)
select 4,'context',2,i,'u4_context_next'||i from generate_series(1,10) i;
update public.vocabulary_set_members set occurrence_id='u4_changed_context'
where unit_number=4 and pathway_id='context' and set_number=1 and position=10;
do $stale_prior$ begin
 execute 'set local role service_role';
 begin
   perform public.issue_vocabulary_adaptive_challenge(
     'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','context',2,'[]'::jsonb);
   insert into outcomes values ('changed accelerated prerequisite blocks future Set',false);
 exception when others then
   raise notice 'Changed prerequisite rejection: SQLSTATE %, reason %', sqlstate, sqlerrm;
   insert into outcomes values ('changed accelerated prerequisite blocks future Set',
     sqlerrm like '%Previous Set has not been completed%');
 end;
 execute 'reset role';
end $stale_prior$;
insert into outcomes select 'stale prerequisite creates no higher challenge',
 not exists(select 1 from public.vocabulary_adaptive_challenges
   where student_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
     and pathway_id='context' and set_number=2);

select * from outcomes order by label;
do $assert_all$ begin
 assert not exists(select 1 from outcomes where ok is distinct from true),
   'Adaptive SQL scenario failed';
end $assert_all$;
rollback;
