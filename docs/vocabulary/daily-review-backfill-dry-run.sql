-- READ ONLY historical review eligibility candidate. No migration or writes.
-- Parameters: replace the statement timestamp with an approved fixed cutoff for reproducible pilot analysis.
with params as (select statement_timestamp() as cutoff),
cohort as (
 select p.id from public.profiles p where p.role::text='student' and p.active
 and exists(select 1 from public.student_class_memberships m join public.classes c on c.id=m.class_id
 where m.student_id=p.id and m.ended_at is null and c.active)
), exposure as (
 select a.user_id,o.occurrence_id,a.attempt_id,a.occurred_at,a.metadata
 from public.activity_events a join cohort c on c.id=a.user_id
 join public.vocabulary_unit_occurrences o on o.occurrence_id=a.metadata->>'occurrence_id'
 and o.vocabulary_id=a.metadata->>'target_id' and o.active and o.status='live'
 cross join params p
 where a.app_key='vocabulary_paraphrase' and a.event_type='question_attempt' and a.occurred_at<=p.cutoff
), seeds as (
 select distinct on(user_id,occurrence_id) user_id,occurrence_id,attempt_id,occurred_at
 from exposure where attempt_id is not null and metadata->>'outcome'='correct'
 and metadata->>'attempt_number'='1' and metadata->>'support_level'='none'
 and metadata->>'retry_used'='false' and metadata->>'recovery'='false'
 order by user_id,occurrence_id,occurred_at desc,attempt_id
), last_seen as (
 select user_id,occurrence_id,max(occurred_at) last_exposure_at from exposure group by 1,2
), candidate as (
 select s.user_id,s.occurrence_id,s.attempt_id as seed_attempt_id,l.last_exposure_at,
 l.last_exposure_at+interval '24 hours' as due_at
 from seeds s join last_seen l using(user_id,occurrence_id)
), per_student as (
 select user_id,count(*) n,count(*) filter(where due_at<=p.cutoff) due
 from candidate cross join params p group by 1
)
select (select count(*) from exposure) matching_attempts,
 (select count(*) from candidate) candidate_records,count(*) students,sum(due) due_now,
 sum(least(due,10)) first_session_slots,round(avg(n),1) mean_targets,
 percentile_cont(.5) within group(order by n) median_targets,
 count(*) filter(where due>0) students_with_due,count(*) filter(where due>10) students_with_backlog
from per_student;
-- Release gate: verify historical event provenance and eligibility against server marking,
-- reconcile duplicate vocabulary senses, restrict to approved pilot cohort, and freeze cutoff.
-- Future insertion must lock/coordinate with live exposure ingestion, recheck eligibility,
-- use ON CONFLICT (student_id,occurrence_id) DO NOTHING, never overwrite existing state,
-- use stage=0, seed_source='historical', last_review_at=NULL, and create NO review receipts.
-- Do not treat missing intervening exposure outside tracked activities as zero exposure.
-- The above broad audit is provisional. It includes recognition and client
-- first-response declarations. It is not the insertion eligibility query.
-- The conservative seed candidate requires typed definition recall with an
-- authoritative adaptive attempt, and does not seed from these broad counts.
