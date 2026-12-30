do $$
declare actor uuid:='10000000-0000-4000-8000-000000000001'; class uuid:='20000000-0000-4000-8000-000000000001'; b uuid:='30000000-0000-4000-8000-000000000001'; f uuid:='30000000-0000-4000-8000-000000000002'; d uuid:='30000000-0000-4000-8000-000000000003'; c uuid; r jsonb;
begin
 if has_function_privilege('authenticated','public.assessment_candidate_create_cycle(uuid,uuid,uuid,uuid,uuid,text,text,integer,integer)','EXECUTE') then raise exception 'Unexpected public permission';end if;
 begin perform public.assessment_candidate_create_cycle('10000000-0000-4000-8000-000000000002',class,b,f,d,'practice','moderated',7,14);raise exception 'Foreign actor succeeded';exception when others then if sqlerrm<>'ACCESS_DENIED' then raise;end if;end;
 update assessment_candidate.sessions set duration_seconds=300 where id=f;
 begin perform public.assessment_candidate_create_cycle(actor,class,b,f,d,'practice','moderated',7,14);raise exception 'Mismatched duration succeeded';exception when others then if sqlerrm<>'INVALID_TRANSITION' then raise;end if;end;
 update assessment_candidate.sessions set duration_seconds=600 where id=f;
 c:=public.assessment_candidate_create_cycle(actor,class,b,f,d,'practice','moderated',7,14);
 if c is null or (select count(*) from assessment_candidate.audit)<>3 then raise exception 'Registration not atomic';end if;
 if jsonb_array_length(public.assessment_candidate_cycles(actor,class))<>1 then raise exception 'Cycle missing';end if;
 if jsonb_array_length(public.assessment_candidate_cycle_report(actor,class,c)->'forms')<>0 then raise exception 'Draft evidence exposed';end if;
 begin perform public.assessment_candidate_create_cycle(actor,class,b,f,d,'practice','moderated',7,14);raise exception 'Duplicate succeeded';exception when others then if sqlerrm<>'INVALID_TRANSITION' then raise;end if;end;
 update assessment_candidate.sessions set state='released',opened_at=now()+interval '1 day',closed_at=now()+interval '1 day 10 minutes' where id=b;
 insert into assessment_candidate.eligibility values(b,'40000000-0000-4000-8000-000000000001',now());
 insert into assessment_candidate.submissions values(b,'40000000-0000-4000-8000-000000000001','manual',0,2,'[{"type":"spelling","correct":false},{"type":"meaning","correct":false}]');
 r:=public.assessment_candidate_cycle_report(actor,class,c);
 if jsonb_array_length(r->'forms')<>1 or r->'attempts'->0->>'score'<>'0' then raise exception 'Released zero missing';end if;
 begin perform public.assessment_candidate_cycle_report('10000000-0000-4000-8000-000000000002',class,c);raise exception 'Foreign report succeeded';exception when others then if sqlerrm<>'ACCESS_DENIED' then raise;end if;end;
end $$;
