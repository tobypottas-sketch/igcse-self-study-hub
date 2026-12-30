-- Stage 5: pilot retention analytics. Do not apply before pilot approval.
-- Only dedicated genuine retention evidence; the sandbox tables are never queried.
create index vocabulary_retention_evidence_reviewed_idx on private.vocabulary_retention_evidence(reviewed_at,review_id);
create function public.vocabulary_retention_class_report(p_class uuid,p_start timestamptz,p_end timestamptz,p_assigned_only boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); result jsonb;
begin
 if p_class is null or p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
 or p_end<=p_start or p_end-p_start>interval '366 days' or p_end>statement_timestamp()+interval '32 days' or p_assigned_only is null then
 raise exception 'Invalid retention reporting period' using errcode='22023'; end if;
 if not exists(select 1 from public.profiles p join public.classes c on c.id=p_class and c.active
 where p.id=actor and p.active and not p.must_change_password and p.role::text in ('teacher','admin')
 and ((p.role::text='admin' and not p_assigned_only) or exists(select 1 from public.teacher_classes t where t.teacher_id=actor and t.class_id=p_class))) then
 raise exception 'Class retention report unavailable' using errcode='42501'; end if;
 with cohort as materialized (
 select p.id,p.display_name,min(m.started_at) as started_at,
 exists(select 1 from private.vocabulary_retention_pilot t where t.student_id=p.id and t.enabled) eligible
 from public.student_class_memberships m join public.profiles p on p.id=m.student_id
 where m.class_id=p_class and m.ended_at is null and p.active and p.role::text='student'
 group by p.id,p.display_name
 ), allocated as materialized (
 select distinct s.student_id,s.review_id,s.school_day from private.vocabulary_retention_daily_slots s join cohort c on c.id=s.student_id and c.eligible
 where s.school_day>=(greatest(p_start,c.started_at) at time zone 'Asia/Shanghai')::date
 and s.school_day<=((p_end-interval '1 microsecond') at time zone 'Asia/Shanghai')::date
 ), evidence as materialized (
 select a.student_id,a.occurrence_id,e.reviewed_at,e.correct,e.independent,e.productive,
 extract(epoch from e.reviewed_at-e.prior_exposure_at)/86400.0 as gap_days
 from private.vocabulary_retention_assignments a join cohort c on c.id=a.student_id and c.eligible
 join private.vocabulary_retention_evidence e using(review_id)
 where e.reviewed_at>=greatest(p_start,c.started_at) and e.reviewed_at<p_end
 and e.independent and e.productive
 ), students as (
 select c.id,c.display_name,c.eligible,count(e.reviewed_at) attempts,count(e.reviewed_at) filter(where e.correct) correct,
 (select count(*) from allocated a where a.student_id=c.id) allocated
 from cohort c left join evidence e on e.student_id=c.id group by c.id,c.display_name,c.eligible
 ), intervals as (
 select case when gap_days<1 then 0 when gap_days<3 then 1 when gap_days<7 then 2 when gap_days<14 then 3 when gap_days<28 then 4 when gap_days<56 then 5 else 6 end bucket,
 count(*) attempts,count(*) filter(where correct) correct from evidence group by 1
 ), trends as (
 select date_trunc('week',reviewed_at at time zone 'Asia/Shanghai')::date week_start,count(*) attempts,count(*) filter(where correct) correct from evidence group by 1
 ), words as (
 select o.vocabulary_id,o.sense_id,i.term,count(*) attempts,count(*) filter(where not e.correct) failures,count(distinct e.student_id) students
 from evidence e join public.vocabulary_unit_occurrences o using(occurrence_id) join public.vocabulary_items i using(vocabulary_id)
 group by o.vocabulary_id,o.sense_id,i.term having count(*) filter(where not e.correct)>0
 order by failures desc,attempts desc,i.term limit 30
 )
 select jsonb_build_object('classId',p_class,'cohort',count(*),'eligible',count(*) filter(where eligible),
 'participating',count(*) filter(where attempts>0),'attempts',coalesce(sum(attempts),0),'correct',coalesce(sum(correct),0),
 'allocated',coalesce(sum(allocated),0),'students',coalesce(jsonb_agg(to_jsonb(students) order by display_name,id),'[]'::jsonb),
 'intervals',(select coalesce(jsonb_agg(to_jsonb(intervals) order by bucket),'[]'::jsonb) from intervals),
 'trends',(select coalesce(jsonb_agg(to_jsonb(trends) order by week_start),'[]'::jsonb) from trends),
 'reinforcement',(select coalesce(jsonb_agg(to_jsonb(words) order by failures desc,term),'[]'::jsonb) from words),
 'exposureScope','Observed committed vocabulary target attempts only; external exposure unknown')
 into result from students;
 return result;
end $$;
revoke all on function public.vocabulary_retention_class_report(uuid,timestamptz,timestamptz,boolean) from public,anon;
grant execute on function public.vocabulary_retention_class_report(uuid,timestamptz,timestamptz,boolean) to authenticated;
