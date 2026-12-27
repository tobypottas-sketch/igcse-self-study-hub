-- ISOLATED CANDIDATE ONLY (genuine pilot infrastructure is not deployed).
-- Preserve the existing report RPC, scope and class authorization; extend its
-- evidence contract for Phase 3A/B/C use after separately approved pilot.
create or replace function public.vocabulary_retention_class_report(p_class uuid,p_start timestamptz,p_end timestamptz,p_assigned_only boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); result jsonb; as_of timestamptz:=least(p_end,clock_timestamp());
begin
 if p_class is null or p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
 or p_end<=p_start or p_end-p_start>interval '366 days' or p_end>statement_timestamp()+interval '32 days' or p_assigned_only is null then
 raise exception 'Invalid retention reporting period' using errcode='22023'; end if;
 if not exists(select 1 from public.profiles p join public.classes c on c.id=p_class and c.active
 where p.id=actor and p.active and not p.must_change_password and p.role::text in ('teacher','admin')
 and ((p.role::text='admin' and not p_assigned_only) or exists(select 1 from public.teacher_classes t where t.teacher_id=actor and t.class_id=p_class))) then
 raise exception 'Class retention report unavailable' using errcode='42501'; end if;
 with cohort as materialized (
  select p.id,p.display_name,min(m.started_at) started_at,
  exists(select 1 from private.vocabulary_retention_pilot t where t.student_id=p.id and t.enabled) eligible
  from public.student_class_memberships m join public.profiles p on p.id=m.student_id
  where m.class_id=p_class and m.ended_at is null and p.active and not p.must_change_password and p.role::text='student'
  group by p.id,p.display_name
 ), slots as materialized (
  select s.student_id,s.review_id,s.school_day,a.occurrence_id,a.content_id,a.content_version,a.prompt_snapshot,a.answer_snapshot,
   e.reviewed_at,e.correct,private.retention_observed_bucket(extract(epoch from e.reviewed_at-e.prior_exposure_at)) bucket,
   extract(epoch from e.reviewed_at-e.prior_exposure_at) gap_seconds
  from private.vocabulary_retention_daily_slots s join cohort c on c.id=s.student_id and c.eligible
  join private.vocabulary_retention_assignments a on a.review_id=s.review_id and a.student_id=s.student_id
  left join private.vocabulary_retention_evidence e on e.review_id=s.review_id and e.independent and e.productive
    and (e.reviewed_at at time zone 'Asia/Shanghai')::date=s.school_day
    and e.reviewed_at>=c.started_at and e.reviewed_at<=as_of
  where s.school_day between (greatest(p_start,c.started_at) at time zone 'Asia/Shanghai')::date
    and ((as_of-interval '1 microsecond') at time zone 'Asia/Shanghai')::date
 ), students as (
  select c.id,c.display_name,c.eligible,count(s.review_id) allocated,count(s.reviewed_at) attempts,
   count(s.reviewed_at) filter(where s.correct) correct,count(s.reviewed_at) filter(where not s.correct) failures,
   count(s.review_id) filter(where s.reviewed_at is null and s.school_day<(as_of at time zone 'Asia/Shanghai')::date) missed,
   count(s.review_id) filter(where s.reviewed_at is null and s.school_day=(as_of at time zone 'Asia/Shanghai')::date) open
  from cohort c left join slots s on s.student_id=c.id group by c.id,c.display_name,c.eligible
 ), intervals as (
  select b.bucket,count(s.reviewed_at) attempts,count(s.reviewed_at) filter(where s.correct) correct,count(s.reviewed_at) filter(where not s.correct) failures,
   min(s.gap_seconds) min_seconds,max(s.gap_seconds) max_seconds
  from generate_series(0,6) b(bucket) left join slots s on s.bucket=b.bucket group by b.bucket
 ), trends as (
  select date_trunc('week',reviewed_at at time zone 'Asia/Shanghai')::date week_start,count(*) attempts,count(*) filter(where correct) correct
  from slots where reviewed_at is not null group by 1
 ), latest as (
  select distinct on(student_id,occurrence_id) * from slots where reviewed_at is not null order by student_id,occurrence_id,reviewed_at desc,review_id
 ), follow_up as (
  -- Exact live occurrence, sense and unchanged issued content; no automatic
  -- mastery/group reclassification, no recommendation from a missed review.
  select l.student_id,l.occurrence_id,o.vocabulary_id,o.sense_id,i.term,l.reviewed_at,l.bucket,l.gap_seconds,l.content_id,l.content_version
  from latest l join public.vocabulary_unit_occurrences o using(occurrence_id) join public.vocabulary_items i using(vocabulary_id)
  where not l.correct and l.bucket is not null and o.active and o.status='live' and i.status='live'
  and l.content_version=1 and trim(i.term)=l.answer_snapshot
  and exists(select 1 from jsonb_array_elements(i.senses) s where s->>'senseId'=o.sense_id and trim(s->>'meaning')=l.prompt_snapshot)
 ), words as (
  select o.vocabulary_id,o.sense_id,s.occurrence_id,s.answer_snapshot term,s.content_id,s.content_version,
   count(*) attempts,count(*) filter(where not s.correct) failures,count(distinct s.student_id) students
  from slots s join public.vocabulary_unit_occurrences o using(occurrence_id)
  where s.reviewed_at is not null group by o.vocabulary_id,o.sense_id,s.occurrence_id,s.answer_snapshot,s.content_id,s.content_version
  having count(*) filter(where not s.correct)>0
 )
 select jsonb_build_object('classId',p_class,'cohort',count(*),'eligible',count(*) filter(where eligible),
 'participating',count(*) filter(where attempts>0),'attempts',coalesce(sum(attempts),0),'correct',coalesce(sum(correct),0),'failures',coalesce(sum(failures),0),
 'allocated',coalesce(sum(allocated),0),'missed',coalesce(sum(missed),0),'open',coalesce(sum(open),0),
 'students',coalesce(jsonb_agg(to_jsonb(students) order by display_name,id),'[]'::jsonb),
 'intervals',(select jsonb_agg(to_jsonb(intervals) order by bucket) from intervals),
 'trends',(select coalesce(jsonb_agg(to_jsonb(trends) order by week_start),'[]'::jsonb) from trends),
 'reinforcement',(select coalesce(jsonb_agg(to_jsonb(words) order by failures desc,term,occurrence_id),'[]'::jsonb) from words),
 'followUp',(select coalesce(jsonb_agg(to_jsonb(follow_up) order by student_id,occurrence_id),'[]'::jsonb) from follow_up),
 'exposureScope','Observed committed vocabulary target attempts only; external exposure unknown',
 'opportunityScope','Allocated China school-day slots; resumed missed days remain missing; no unissued opportunity inferred')
 into result from students;
 return result;
end $$;
revoke all on function public.vocabulary_retention_class_report(uuid,timestamptz,timestamptz,boolean) from public,anon;
grant execute on function public.vocabulary_retention_class_report(uuid,timestamptz,timestamptz,boolean) to authenticated;
