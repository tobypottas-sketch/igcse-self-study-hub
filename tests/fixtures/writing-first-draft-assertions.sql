\set ON_ERROR_STOP on
-- Disposable synthetic schema only.
update private.writing_retention_policy set enabled=true,approval_reference='SYNTHETIC ONLY',retention_mode='enrolment',receipt_secret='synthetic-only-secret-never-production-123456',homework_enabled=true;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.homework_publish_writing('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Synthetic draft','','review_writing','Review a fictional museum.','museum_1',1,now()+interval '7 days') as a \gset
select set_config('test.assignment',:'a',false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 begin perform public.writing_first_draft_begin(current_setting('test.assignment')::uuid);raise exception 'DISABLED_BYPASS';
 exception when insufficient_privilege then null;end;end $$;
reset role;
update private.writing_retention_policy set first_draft_enabled=true;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
 begin perform public.writing_first_draft_begin(current_setting('test.assignment')::uuid);raise exception 'OUTSIDE_BYPASS';
 exception when insufficient_privilege then null;end;end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.writing_first_draft_begin(current_setting('test.assignment')::uuid) as sid \gset
select set_config('test.session',:'sid',false);
do $$ begin
 if public.writing_first_draft_begin(current_setting('test.assignment')::uuid)<>current_setting('test.session')::uuid then raise exception 'SESSION_RETRY';end if;
 begin
 perform public.writing_submit_version('30000000-0000-0000-0000-000000000002','review_writing','Review a fictional museum.','Synthetic draft response.','museum_1',1,p_assignment=>current_setting('test.assignment')::uuid);
 raise exception 'DIRECT_ROOT_BYPASS';
 exception when insufficient_privilege then null;end;
end $$;
select public.writing_first_draft_capture(current_setting('test.session')::uuid,'30000000-0000-0000-0000-000000000003','Synthetic draft response.') as proof \gset
select set_config('test.proof',:'proof',false);
do $$ declare proof jsonb:=current_setting('test.proof')::jsonb; begin
 if public.writing_first_draft_capture(current_setting('test.session')::uuid,'30000000-0000-0000-0000-000000000003','Synthetic draft response.') is distinct from proof then raise exception 'EXACT_RETRY';end if;
 begin
 perform public.writing_first_draft_capture(current_setting('test.session')::uuid,'30000000-0000-0000-0000-000000000003','Changed draft.');
 raise exception 'CHANGED_RETRY_ACCEPTED';
 exception when others then if sqlerrm<>'WRITING_CAPTURE_CONFLICT' then raise;end if;end;
end $$;
reset role;
select set_config('test.digest',encode(extensions.digest(convert_to('Synthetic draft response.','UTF8'),'sha256'),'hex'),false);
do $$ begin if (select count(*) from private.writing_retained_versions)<>1 then raise exception 'DUPLICATE_WRITING';end if;end $$;
set role authenticated;
do $$ declare c uuid:=(current_setting('test.proof')::jsonb->>'captureId')::uuid; sid uuid:=current_setting('test.session')::uuid; a uuid:=current_setting('test.assignment')::uuid; begin
 if public.writing_first_draft_feedback_allowed(c,sid,a,'review_writing','Review a fictional museum.','museum_1',1,current_setting('test.digest')) is distinct from true then raise exception 'VALID_PROOF_DENIED';end if;
 if public.writing_first_draft_feedback_allowed(c,sid,a,'review_writing','Review a fictional museum.','museum_1',2,current_setting('test.digest')) is distinct from false then raise exception 'WRONG_VERSION_ACCEPTED';end if;
 if public.writing_first_draft_feedback_allowed(c,sid,a,'review_writing','Review a fictional museum.','museum_1',1,repeat('0',64)) is distinct from false then raise exception 'WRONG_DIGEST_ACCEPTED';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.writing_save_review((current_setting('test.proof')::jsonb->>'submissionId')::uuid,'30000000-0000-0000-0000-000000000004',0,4,'Synthetic review.',true);
do $$ declare h jsonb; begin
 h:=public.writing_staff_criterion_history('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',now()-interval '1 day',now()+interval '1 day');
 if h->'rows'->0->>'condition' is distinct from 'pre_feedback_capture' or h->'rows'->0->>'content' is distinct from '0' or h->'rows'->0->>'language' is distinct from '4' or h::text like '%Synthetic draft response%' then raise exception 'CRITERION_HISTORY_INVALID';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$ begin
 begin perform public.writing_staff_criterion_history('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',now()-interval '1 day',now()+interval '1 day');
 raise exception 'HISTORY_OUTSIDE_BYPASS';exception when insufficient_privilege then null;end;
end $$;
reset role;
update private.writing_retention_policy set enabled=false;
do $$ begin if (select first_draft_enabled or homework_enabled from private.writing_retention_policy where singleton) then raise exception 'KILL_SWITCH';end if;end $$;
