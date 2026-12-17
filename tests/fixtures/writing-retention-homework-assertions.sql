\set ON_ERROR_STOP on
-- Run after the candidate in a disposable synthetic DB; never against hosted production.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
do $$ begin if public.homework_writing_status() is distinct from false then raise exception 'STATUS_DISABLED';end if;end $$;
select set_config('test.due',(now()+interval '7 days')::text,false);
do $$ begin
 begin
  perform public.homework_publish_writing('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Writing homework','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz);
  raise exception 'DISABLED_BYPASS';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
update private.writing_retention_policy set enabled=true,approval_reference='SYNTHETIC ONLY',retention_mode='enrolment',receipt_secret='synthetic-test-secret-not-for-production-123456';
set role authenticated;
do $$ begin
 begin
  perform public.homework_publish_writing('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Writing homework','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz);
  raise exception 'SECOND_GATE_BYPASS';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin if exists(select 1 from public.homework_assignments) then raise exception 'DISABLED_WRITE';end if;end $$;
-- Vocabulary assignment must function even with writing homework disabled.
set role authenticated;
select public.homework_publish('30000000-0000-0000-0000-000000000100','10000000-0000-0000-0000-000000000001','Vocabulary parity','','1'::int,'meaning',2,current_setting('test.due')::timestamptz) as vocab \gset
select set_config('test.vocab',:'vocab',false);
reset role;
insert into public.vocabulary_missions values('40000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',1,'pathway','meaning','recognise',clock_timestamp(),1);
insert into public.vocabulary_mission_starts values('40000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','completed',1,'pathway','meaning','recognise');
insert into public.vocabulary_adaptive_completions values('40000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',1,'meaning','verified_accelerated',clock_timestamp());
set role authenticated;
do $$ declare a uuid:=current_setting('test.vocab')::uuid; begin
 if (public.homework_read(a)->0->'summary'->>'completed')::int is distinct from 1 then raise exception 'VOCABULARY_REAL_EVIDENCE_NOT_COUNTED';end if;
end $$;
select public.homework_manage(current_setting('test.vocab')::uuid,'archive');
do $$ declare a uuid:=current_setting('test.vocab')::uuid; begin
 if (public.homework_read(a)->0->'summary'->>'completed')::int is distinct from 1 then raise exception 'VOCABULARY_ARCHIVE_PARITY';end if;
end $$;
reset role;
update private.writing_retention_policy set homework_enabled=true;

set role authenticated;
do $$ begin if public.homework_writing_status() is distinct from true then raise exception 'STATUS_ENABLED';end if;end $$;
select public.homework_publish_writing('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Writing homework','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz) as assignment \gset
select set_config('test.assignment',:'assignment',false);
do $$ declare a uuid:=current_setting('test.assignment')::uuid; begin
 if public.homework_publish_writing('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Writing homework','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz)<>a then raise exception 'IDEMPOTENCY'; end if;
 if (public.homework_read(a)->0->'summary'->>'assigned')::int is distinct from 1 then raise exception 'ELIGIBILITY_SNAPSHOT'; end if;
 begin
  perform public.homework_publish_writing('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Changed homework','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz);
  raise exception 'CHANGED_RETRY_ACCEPTED';
 exception when others then if sqlerrm<>'WRITING_HOMEWORK_REQUEST_CONFLICT' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$ begin
 if public.homework_read(current_setting('test.assignment')::uuid)<>'[]'::jsonb then raise exception 'CROSS_CLASS_READ';end if;
 begin
  perform public.homework_publish_writing('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','Forbidden','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz);
  raise exception 'CROSS_CLASS_PUBLISH';
 exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
 if public.homework_read(current_setting('test.assignment')::uuid)<>'[]'::jsonb then raise exception 'CROSS_STUDENT_READ';end if;
 begin
  perform public.writing_submit_version('30000000-0000-0000-0000-000000000003','review_writing','Review a fictional museum.','Synthetic outsider','museum_1',1,p_assignment=>current_setting('test.assignment')::uuid);
  raise exception 'UNASSIGNED_STUDENT';
 exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin if not exists(select 1 from jsonb_array_elements(public.student_notifications_read()) n where n->>'kind'='assigned' and n->>'assignment_id'=current_setting('test.assignment')) then raise exception 'WRITING_NOTIFICATION_MISSING';end if;end $$;
-- Unassigned response with identical prompt and task ID does not complete homework.
select public.writing_submit_version('30000000-0000-0000-0000-000000000004','review_writing','Review a fictional museum.','Synthetic unassigned writing','museum_1',1);
do $$ declare a uuid:=current_setting('test.assignment')::uuid; begin
 if (public.homework_read(a)->0->'summary'->>'completed')::int is distinct from 0 then raise exception 'PROMPT_MATCHED';end if;
 begin
  perform public.writing_submit_version('30000000-0000-0000-0000-000000000005','review_writing','Review a different museum.','Wrong prompt','museum_1',1,p_assignment=>a);
  raise exception 'WRONG_PROMPT_ACCEPTED';
 exception when insufficient_privilege then null;end;
 begin
  perform public.writing_submit_version('30000000-0000-0000-0000-000000000006','review_writing','Review a fictional museum.','Wrong version','museum_1',2,p_assignment=>a);
  raise exception 'WRONG_VERSION_ACCEPTED';
 exception when insufficient_privilege then null;end;
 begin
  perform public.homework_start_revision(a);
  raise exception 'VOCABULARY_ROUTE_BYPASS';
 exception when insufficient_privilege then null;end;
end $$;
select public.writing_submit_version('30000000-0000-0000-0000-000000000007','review_writing','Review a fictional museum.','Synthetic assigned response','museum_1',1,p_assignment=>current_setting('test.assignment')::uuid) as version \gset
select set_config('test.version',:'version',false);
do $$ declare a uuid:=current_setting('test.assignment')::uuid; begin
 if (public.homework_read(a)->0->'summary'->>'completed')::int is distinct from 1 then raise exception 'EXACT_SUBMISSION_NOT_COUNTED';end if;
 if not exists(select 1 from jsonb_array_elements(public.student_notifications_read()) n where n->>'kind'='completed' and n->>'assignment_id'=a::text) then raise exception 'WRITING_COMPLETION_NOTIFICATION_MISSING';end if;
 if public.writing_submit_version('30000000-0000-0000-0000-000000000007','review_writing','Review a fictional museum.','Synthetic assigned response','museum_1',1,p_assignment=>a)<>current_setting('test.version')::uuid then raise exception 'SUBMISSION_RETRY_CHANGED';end if;
end $$;
select public.writing_submit_version('30000000-0000-0000-0000-000000000008','review_writing','Review a fictional museum.','Synthetic revised response','museum_1',1,p_parent=>current_setting('test.version')::uuid,p_assignment=>current_setting('test.assignment')::uuid);
do $$ begin
 if (public.homework_read(current_setting('test.assignment')::uuid)->0->'summary'->>'completed')::int is distinct from 1 then raise exception 'REVISION_DUPLICATE_COMPLETION';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.homework_manage(current_setting('test.assignment')::uuid,'archive');
do $$ declare a uuid:=current_setting('test.assignment')::uuid; begin
 if (public.homework_read(a)->0->'summary'->>'completed')::int is distinct from 1 then raise exception 'ARCHIVE_LOST_COMPLETION';end if;
 begin perform public.homework_delete(a);raise exception 'WRITING_HISTORY_DELETION';exception when invalid_parameter_value then null;end;
end $$;
select public.homework_publish_writing('30000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000001','Transfer test','','review_writing','Review a fictional museum.','museum_1',1,current_setting('test.due')::timestamptz) as second \gset
select set_config('test.second',:'second',false);
reset role;
update public.student_class_memberships set ended_at=clock_timestamp() where student_id='00000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 begin
  perform public.writing_submit_version('30000000-0000-0000-0000-000000000010','review_writing','Review a fictional museum.','Synthetic transferred response','museum_1',1,p_assignment=>current_setting('test.second')::uuid);
  raise exception 'TRANSFER_BYPASS';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$ begin
 if (select count(*) from private.writing_retained_versions where assignment_id=current_setting('test.assignment')::uuid)<>2 then raise exception 'WRITING_RECORDS_LOST';end if;
 if (select count(*) from private.writing_retained_versions where assignment_id=current_setting('test.second')::uuid)<>0 then raise exception 'POST_TRANSFER_WRITE';end if;
 if (select mission_count from private.homework_assignment_progress('vocabulary',null,null,1,'meaning',1,now(),now()))<>0 then raise exception 'VOCABULARY_DISPATCH';end if;
end $$;
update private.writing_retention_policy set enabled=false;
do $$ begin
 if exists(select 1 from private.writing_retention_policy where enabled or homework_enabled) then raise exception 'KILL_SWITCH_NOT_RESET'; end if;
end $$;
update private.writing_retention_policy set enabled=true;
do $$ begin
 if private.writing_homework_enabled() then raise exception 'SILENT_REACTIVATION';end if;
end $$;
update private.writing_retention_policy set enabled=false;
select 'Synthetic writing homework contract assertions passed' as result;
