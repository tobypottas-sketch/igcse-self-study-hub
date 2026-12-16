\set ON_ERROR_STOP on
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 if public.writing_retention_status() then raise exception 'FEATURE_MUST_DEFAULT_OFF'; end if;
 begin perform public.writing_submit_version('20000000-0000-0000-0000-000000000001','review_writing','Task','A response'); raise exception 'DISABLED_BYPASS'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin if exists(select 1 from public.student_writing_submissions) then raise exception 'DISABLED_WRITE'; end if; end $$;
-- Enable only this disposable synthetic database, never production.
update private.writing_retention_policy set enabled=true,approval_reference='SYNTHETIC TEST ONLY',retention_mode='enrolment',receipt_secret='synthetic-test-secret-not-for-production-123456';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.writing_submit_version('20000000-0000-0000-0000-000000000001','review_writing','Task','  A response.'||chr(10)||chr(10)||'Second paragraph.  ') as version \gset
select public.writing_submit_version('20000000-0000-0000-0000-000000000001','review_writing','Task','  A response.'||chr(10)||chr(10)||'Second paragraph.  ') as retry \gset
select set_config('test.version',:'version',false);
select set_config('test.retry',:'retry',false);
do $$ begin if current_setting('test.version')<>current_setting('test.retry') then raise exception 'RETRY_NOT_IDEMPOTENT'; end if; end $$;
do $$ begin
 begin perform public.writing_submit_version('20000000-0000-0000-0000-000000000001','review_writing','Task','changed'); raise exception 'RETRY_CONFLICT_BYPASS'; exception when others then if sqlerrm<>'WRITING_REQUEST_CONFLICT' then raise; end if; end;
 begin perform public.writing_submit_version('20000000-0000-0000-0000-000000000002','review_writing','Task','Response',p_receipt=>'{}',p_mac=>repeat('a',64)); raise exception 'FORGED_RECEIPT_ACCEPTED'; exception when others then if sqlerrm<>'INVALID_WRITING_RECEIPT' then raise; end if; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.student_writing_submissions)<>1 or (select count(*) from private.writing_submission_events)<>1 then raise exception 'DUPLICATE_RECORD_OR_NOTIFICATION'; end if;
 if (select response from public.student_writing_submissions limit 1) <> '  A response.'||chr(10)||chr(10)||'Second paragraph.  ' then raise exception 'EXACT_TEXT_LOST'; end if;
 if (select ai_total from private.writing_retained_versions limit 1) is not null then raise exception 'UNASSESSED_NOT_NULL'; end if;
end $$;
do $$ begin
 if private.writing_section_text('email_writing','[" Hello ",""," Good detail. ","","","Best wishes,\nSynthetic Name"]'::jsonb,' Hello '||chr(10)||chr(10)||' Good detail. '||chr(10)||chr(10)||'Best wishes,'||chr(10)||'Synthetic Name') <> 'Hello'||chr(10)||chr(10)||'Good detail.'||chr(10)||chr(10)||'Best wishes,'||chr(10)||'[Name]' then raise exception 'EMAIL_CANONICALISATION'; end if;
 begin perform private.writing_section_text('email_writing','[" Hello ",""," Good detail. ","","","Best wishes,\nSynthetic Name"]'::jsonb,'Unrelated text');raise exception 'UNRELATED_SECTIONS_ACCEPTED';exception when others then if sqlerrm<>'INVALID_WRITING_SECTIONS' then raise;end if;end;
end $$;
-- Signed synthetic assessment with a genuine zero score; must not become missing.
with claims as (select jsonb_build_object('version',1,'studentId','00000000-0000-0000-0000-000000000001','appKey','email_writing',
'taskDigest',encode(extensions.digest(convert_to('Synthetic task','UTF8'),'sha256'),'hex'),'responseDigest',encode(extensions.digest(convert_to('Synthetic text','UTF8'),'sha256'),'hex'),
'assessedAt',now(),'expiresAt',now()+interval '1 day','rubricVersion','Cambridge 0511/11 2024','model','synthetic','promptVersion','test','status','assessed',
'feedback',jsonb_build_object('scores',jsonb_build_object('content',0,'language',0,'total',0)))::text as body)
select set_config('test.claims',body,false),set_config('test.mac',encode(extensions.hmac(convert_to(body,'UTF8'),convert_to('synthetic-test-secret-not-for-production-123456','UTF8'),'sha256'),'hex'),false) from claims;
set role authenticated;
select public.writing_submit_version('20000000-0000-0000-0000-000000000003','email_writing','Synthetic task','Synthetic text',p_receipt=>current_setting('test.claims'),p_mac=>current_setting('test.mac')) as assessed \gset
select set_config('test.assessed',:'assessed',false);
do $$ begin
 if public.writing_version_detail(current_setting('test.assessed')::uuid)->'assessment'->>'total' <> '0' then raise exception 'ZERO_LOST'; end if;
 begin perform public.writing_submit_version('20000000-0000-0000-0000-000000000004','email_writing','Synthetic task','Edited text',p_receipt=>current_setting('test.claims'),p_mac=>current_setting('test.mac')); raise exception 'STALE_RECEIPT_ACCEPTED'; exception when others then if sqlerrm<>'INVALID_WRITING_RECEIPT' then raise; end if; end;
end $$;
select public.writing_submit_version('20000000-0000-0000-0000-000000000005','review_writing','Task','Revision',p_parent=>current_setting('test.version')::uuid) as revision \gset
select set_config('test.revision',:'revision',false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$ begin
 if jsonb_array_length(public.writing_staff_notifications())<>0 then raise exception 'CROSS_CLASS_EVENTS'; end if;
 if jsonb_array_length(public.writing_staff_versions())<>0 then raise exception 'CROSS_CLASS_OVERVIEW'; end if;
 begin perform public.writing_version_detail(current_setting('test.version')::uuid); raise exception 'CROSS_CLASS_DETAIL'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
do $$ begin if jsonb_array_length(public.writing_staff_notifications())<>3 then raise exception 'TEACHER_EVENT_COUNT'; end if;
 if jsonb_array_length(public.writing_staff_versions())<>3 or jsonb_array_length(public.writing_staff_versions(p_limit=>1))<>1 then raise exception 'BOUNDED_OVERVIEW'; end if;
 if public.writing_staff_versions()::text like '%Second paragraph%' then raise exception 'OVERVIEW_EXPOSES_WRITING'; end if; end $$;
select public.writing_ack_notification(current_setting('test.version')::uuid);
select public.writing_save_review(current_setting('test.version')::uuid,'30000000-0000-0000-0000-000000000001',4,7,'Draft teacher feedback',false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin if jsonb_array_length(public.writing_version_detail(current_setting('test.version')::uuid)->'reviews')<>0 then raise exception 'DRAFT_REVIEW_EXPOSED'; end if; end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.writing_save_review(current_setting('test.version')::uuid,'30000000-0000-0000-0000-000000000002',4,7,'Returned teacher feedback',true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 if jsonb_array_length(public.writing_version_detail(current_setting('test.version')::uuid)->'reviews')<>1 then raise exception 'RETURNED_REVIEW_MISSING'; end if;
 if jsonb_array_length(public.writing_student_versions())<>3 then raise exception 'STUDENT_HISTORY_MISSING'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
 if jsonb_array_length(public.writing_student_versions())<>0 then raise exception 'CROSS_STUDENT_HISTORY'; end if;
 begin perform public.writing_version_detail(current_setting('test.version')::uuid); raise exception 'CROSS_STUDENT_DETAIL'; exception when insufficient_privilege then null; end;
end $$;
reset role;
insert into public.writing_exam_attempts(student_id,app_key,deadline_at) values('00000000-0000-0000-0000-000000000001','essay_writing',now()+interval '30 minutes');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 begin perform public.writing_submit_version('20000000-0000-0000-0000-000000000006','essay_writing','Exam question','Exam response'); raise exception 'EXAM_BYPASS'; exception when others then if sqlerrm<>'WRITING_EXAM_ACTIVE' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
do $$ begin
 begin perform public.writing_delete_retained_version(current_setting('test.version')::uuid,'TEST'); raise exception 'DELETED_PARENT'; exception when others then if sqlerrm<>'WRITING_VERSION_HAS_CHILDREN' then raise; end if; end;
end $$;
select public.writing_delete_retained_version(current_setting('test.revision')::uuid,'SYNTHETIC APPROVAL');
reset role;
do $$ begin if (select count(*) from private.writing_deletion_audit)<>1 then raise exception 'DELETION_AUDIT_MISSING'; end if; end $$;
