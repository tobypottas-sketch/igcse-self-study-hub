-- Disposable authenticated integration runner only. The caller validates DB_URL.
-- This candidate is not a production migration. Roll back the index and all
-- test objects at the end; do not deploy until the write-overhead gate passes.
\set ON_ERROR_STOP on
begin;
select m.student_id as student_id,m.mission_id as mission_id
from public.vocabulary_missions m
where exists (
  select 1 from public.activity_events ae
  where ae.user_id=m.student_id and ae.app_key='vocabulary_paraphrase'
    and ae.event_type='question_attempt' and ae.metadata->>'mission_id'=m.mission_id::text
)
order by m.completed_at desc,m.mission_id limit 1 \gset

create temporary table mission_lookup_baseline on commit drop as
select m.mission_id,ae.id,ae.occurred_at
from public.vocabulary_missions m join public.activity_events ae
 on ae.user_id=m.student_id and ae.app_key='vocabulary_paraphrase'
 and ae.event_type='question_attempt' and ae.metadata->>'mission_id'=m.mission_id::text;

\echo Baseline mission event lookup
explain (analyze,buffers)
select ae.id,ae.occurred_at from public.activity_events ae
where ae.user_id=:'student_id'::uuid and ae.app_key='vocabulary_paraphrase'
  and ae.event_type='question_attempt' and ae.metadata->>'mission_id'=:'mission_id'
order by ae.occurred_at,ae.id;

create index activity_events_vocabulary_mission_lookup_idx
on public.activity_events (user_id,(metadata->>'mission_id'),occurred_at,id)
where app_key='vocabulary_paraphrase' and event_type='question_attempt';

\echo Candidate mission event lookup
explain (analyze,buffers)
select ae.id,ae.occurred_at from public.activity_events ae
where ae.user_id=:'student_id'::uuid and ae.app_key='vocabulary_paraphrase'
  and ae.event_type='question_attempt' and ae.metadata->>'mission_id'=:'mission_id'
order by ae.occurred_at,ae.id;

do $$
begin
  if not exists (select 1 from pg_temp.mission_lookup_baseline) then
    raise exception 'No synthetic mission evidence found';
  end if;
  if exists (
    with candidate as (
      select m.mission_id,ae.id,ae.occurred_at
      from public.vocabulary_missions m join public.activity_events ae
       on ae.user_id=m.student_id and ae.app_key='vocabulary_paraphrase'
       and ae.event_type='question_attempt' and ae.metadata->>'mission_id'=m.mission_id::text
    ), diff as (
      (select * from candidate except all select * from pg_temp.mission_lookup_baseline)
      union all
      (select * from pg_temp.mission_lookup_baseline except all select * from candidate)
    ) select 1 from diff
  ) then raise exception 'Mission lookup evidence changed'; end if;
end $$;
select count(*) as verified_event_rows from pg_temp.mission_lookup_baseline;
rollback;
