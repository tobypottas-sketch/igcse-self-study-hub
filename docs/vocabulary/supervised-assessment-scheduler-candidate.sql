-- Release-gated operations script. Run only after the assessment persistence
-- migration and sandbox acceptance pass. Creates no paid infrastructure.
-- Production pg_cron availability checked separately; do not schedule a
-- duplicate job or enable genuine student access here.
begin;
create extension if not exists pg_cron;
do $$
begin
 if not exists(select 1 from cron.job where jobname='supervised-assessment-finalise-due') then
  perform cron.schedule('supervised-assessment-finalise-due','* * * * *','select public.assessment_candidate_finalize_due(100);');
 end if;
end $$;
commit;
-- Verification: select jobid,jobname,schedule,active from cron.job
-- where jobname='supervised-assessment-finalise-due';
-- Rollback (job only; retain all immutable assessment evidence):
-- select cron.unschedule('supervised-assessment-finalise-due');
