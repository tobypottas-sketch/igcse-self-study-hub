-- Phase 3D: isolated, read-only Administrator Sandbox reporting.
-- No genuine pilot tables, grants, schedules or student access are created.
create or replace function private.retention_observed_bucket(p_seconds numeric)
returns integer language sql immutable strict security invoker set search_path='' as $$
 select case when p_seconds<0 then null when p_seconds<86400 then 0
 when p_seconds<259200 then 1 when p_seconds<604800 then 2
 when p_seconds<1209600 then 3 when p_seconds<2419200 then 4
 when p_seconds<4838400 then 5 else 6 end
$$;
revoke all on function private.retention_observed_bucket(numeric) from public,anon,authenticated;

create or replace function public.retention_sandbox_report()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); today date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date; result jsonb;
begin
 if actor is null or not exists(select 1 from public.profiles where id=actor and active
 and role::text='admin' and must_change_password is false) then
 raise exception 'Sandbox retention report unavailable' using errcode='42501'; end if;
 -- A prior observed completed synthetic recall (including corrective feedback)
 -- is the only exposure proxy available in PR #914's sandbox. No elapsed
 -- interval from a due date, mastery, opening the app, or an uncompleted row.
 with selected as materialized (
  select r.occurrence_id,r.school_day,r.reviewed_at,r.correct,r.content_id,r.content_version,
   case when r.reviewed_at is not null then r.answer_snapshot end term,
   case when prev.content_id=r.content_id and prev.content_version=r.content_version
    then extract(epoch from r.reviewed_at-prev.reviewed_at) end gap_seconds
  from private.vocabulary_retention_sandbox_reviews r
  left join lateral (
   select p.reviewed_at,p.content_id,p.content_version
   from private.vocabulary_retention_sandbox_reviews p
   where p.admin_id=actor and p.occurrence_id=r.occurrence_id and p.reviewed_at<r.reviewed_at
   and p.attempt_id is not null order by p.reviewed_at desc limit 1
  ) prev on r.attempt_id is not null
  where r.admin_id=actor and r.school_day between today-89 and today
 ), bucketed as materialized (
  select *,private.retention_observed_bucket(gap_seconds) bucket from selected
 ), intervals as (
  select b.bucket,count(s.reviewed_at) attempts,count(s.reviewed_at) filter(where s.correct) correct,
   count(s.reviewed_at) filter(where not s.correct) failures,min(s.gap_seconds) min_seconds,max(s.gap_seconds) max_seconds
  from generate_series(0,6) b(bucket) left join bucketed s on s.bucket=b.bucket group by b.bucket
 ), words as (
  select occurrence_id,term,content_id,content_version,count(*) attempts,count(*) filter(where not correct) failures,
   count(*) filter(where not correct and bucket is not null) delayed_failures
  from bucketed where reviewed_at is not null group by occurrence_id,term,content_id,content_version
  having count(*) filter(where not correct)>0
 )
 select jsonb_build_object(
  'scope','administrator-synthetic','startDay',today-89,'endDay',today,
  'allocated',count(*),'attempts',count(reviewed_at),'correct',count(reviewed_at) filter(where correct),
  'failures',count(reviewed_at) filter(where not correct),
  'open',count(*) filter(where reviewed_at is null and school_day=today),
  'missed',count(*) filter(where reviewed_at is null and school_day<today),
  'knownIntervals',count(*) filter(where bucket is not null),
  'unknownIntervals',count(reviewed_at) filter(where bucket is null),
  'intervals',(select jsonb_agg(to_jsonb(intervals) order by bucket) from intervals),
  'reinforcement',(select coalesce(jsonb_agg(to_jsonb(words) order by failures desc,term,content_id),'[]'::jsonb) from words))
 into result from bucketed;
 return result;
end $$;
revoke all on function public.retention_sandbox_report() from public,anon,authenticated;
grant execute on function public.retention_sandbox_report() to authenticated;
