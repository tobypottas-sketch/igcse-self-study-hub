-- Sandbox-only, deterministic 90-day fictional class. No profiles, real
-- vocabulary identities, learning events, schedule, rewards or homework writes.
-- Dates are relative to the China report day, so the example remains usable.
create table if not exists private.retention_dashboard_fixture (
 learner smallint not null check(learner between 1 and 20),
 target smallint not null check(target between 1 and 20),
 offset_seconds integer not null check(offset_seconds between -7689600 and 0),
 correct boolean,
 primary key(learner,target,offset_seconds)
);
alter table private.retention_dashboard_fixture enable row level security;
revoke all on private.retention_dashboard_fixture from public,anon,authenticated,service_role;

-- A completed first recall is the only comparable preceding exposure.
-- Realistic different gaps, outcomes and missing opportunities; all identities
-- are synthetic and this fixed scenario never enters an operational queue.
with pairs as (
 select s,t,(-89+((s*7+t*13)%8))*86400+72000 as first_at,
 (array[43200,129600,388800,820800,1684800,3499200,5659200])[(s+t)%7+1] gap,
 (t<=4 and (s%2=0 or s%3=0)) or (s>=13 and t between 5 and 8 and (s+t)%2=0) as difficult
 from generate_series(1,20) s cross join generate_series(1,20) t
 where s<=17 or t<=3
), records as (
 select s,t,first_at as at_seconds,case when s>17 then (s+t)%3<>0 else (s+t)%7<>0 end as correct from pairs
 union all select s,t,first_at+gap,not difficult and (s*3+t*5)%10 < case when s<=6 then 9 when s<=12 then 7 else 5 end from pairs where s<=17
 union all select s,t,first_at+gap+345600,not difficult and ((s*3+t*5)%10 >= case when s<=6 then 9 when s<=12 then 7 else 5 end or (s+t*3)%10 < case when s<=6 then 9 when s<=12 then 8 else 6 end) from pairs where s<=17
 union all select s,t,first_at+gap+1036800,case when difficult then (s+t)%3=0 else ((s*3+t*5)%10 >= case when s<=6 then 9 when s<=12 then 7 else 5 end or (s+t*3)%10 >= case when s<=6 then 9 when s<=12 then 8 else 6 end or (s*7+t)%10<8) end from pairs where s<=17
 union all select s,t,case when (s+t)%2=0 then 0 else -86400 end,null::boolean from pairs where s<=17 and (s+t)%3=0
)
insert into private.retention_dashboard_fixture(learner,target,offset_seconds,correct)
select s,t,at_seconds,correct from records on conflict do nothing;

-- Additional fictional weekly opportunities: distinct earlier/recent outcomes
-- across learners and targets, including decline and persistent difficulty.
-- Preserve every original fixture row. Not a genuine schedule or intervention.
insert into private.retention_dashboard_fixture(learner,target,offset_seconds,correct)
select s,t,(-70+7*w)*86400+36000,
 case
  when t=11 then case when w<4 then (s+t+w)%5=0 when w=8 then s%3<>0 when w=9 then true else (s+t+w)%5<>0 end
  when t>=15 then (s*7+t*3+w*11)%10 < case when w<4 then 7 else 10 end
  when t<=4 and (s%2=0 or s%3=0) then (s+t+w)%5=0
  else (s*7+t*3+w*11)%10 < case
   when s<=6 then case when w<4 then 4 else 9 end
   when s<=12 then 7
   when s<=15 then case when w<4 then 9 else 3 end
   else 4 end
 end
from generate_series(1,17) s cross join generate_series(1,20) t cross join generate_series(0,9) w
where t<>20 and not (t<=4 and (s+t)%7 in (5,6)) -- preserve long-interval examples
on conflict do nothing;

create or replace function public.retention_sandbox_dashboard()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 -- Existing actor-specific report supplies the same authorization gate and
 -- preserves the administrator's interactive Daily Review evidence separately.
 preview jsonb:=public.retention_sandbox_report();
 today date:=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
 result jsonb;
begin
 with catalogue(target,term,unit) as (values
 (1,'congestion',4),(2,'commute',4),(3,'accessible',4),(4,'infrastructure',4),
 (5,'destination',4),(6,'efficient',4),(7,'reliable',4),(8,'affordable',4),
 (9,'alternative',4),(10,'sustainable',4),
 (11,'revise',6),(12,'concentrate',6),(13,'strategy',6),(14,'prioritise',6),
 (15,'evaluate',7),(16,'paraphrase',7),(17,'precise',7),
 (18,'symptom',14),(19,'prescription',14),(20,'recover',14)
 ), evidence as materialized (
 select f.*,
 case when correct is not null then offset_seconds-max(offset_seconds) filter(where correct is not null)
 over(partition by learner,target order by offset_seconds rows between unbounded preceding and 1 preceding) end gap_seconds
 from private.retention_dashboard_fixture f
 ), observed as materialized (
 select *,private.retention_observed_bucket(gap_seconds::numeric) bucket from evidence
 ), pair_counts as (
 select learner,target,count(*) allocated,count(correct) attempts,count(*) filter(where correct) correct,
 count(*) filter(where correct is false) failures,
 count(*) filter(where bucket is not null) known,
 count(*) filter(where correct is false and bucket is not null) known_failures,
 count(*) filter(where correct and bucket>=5) long_correct,
 (array_agg(correct order by offset_seconds desc) filter(where correct is not null))[1] latest_correct
 from observed group by learner,target
 ), pairs as materialized (
 select *, (known_failures>=2 and latest_correct is false) recurring,
 (known_failures>=2 and latest_correct is true) recovered from pair_counts
 ), intervals as (
 select b.bucket,count(o.correct) attempts,count(*) filter(where o.correct) correct,
 count(*) filter(where o.correct is false) failures,min(o.gap_seconds) min_seconds,max(o.gap_seconds) max_seconds
 from generate_series(0,6) b(bucket) left join observed o on o.bucket=b.bucket group by b.bucket
 ), learners as (
 select learner,sum(allocated) allocated,sum(attempts) attempts,sum(correct) correct,sum(failures) failures,
 sum(known) known,sum(long_correct) long_correct,count(*) filter(where recurring) recurring,
 count(*) filter(where recovered) recovered from pairs group by learner
 ), targets as (
 select p.target,c.term,c.unit,sum(p.allocated) allocated,sum(p.attempts) attempts,sum(p.correct) correct,
 sum(p.failures) failures,sum(p.known) known,sum(p.long_correct) long_correct,
 count(*) filter(where p.recurring) recurring,count(*) filter(where p.recovered) recovered,
 count(*) filter(where p.failures>0) affected,count(*) filter(where p.attempts>0) students
 from pairs p join catalogue c on c.target=p.target group by p.target,c.term,c.unit
 )
 select jsonb_build_object('scope','administrator-synthetic','schema','retention-dashboard-v2','startDay',today-89,'endDay',today,
 'allocated',count(*),'attempts',count(correct),'correct',count(*) filter(where correct),
 'failures',count(*) filter(where correct is false),'open',count(*) filter(where correct is null and offset_seconds=0),
 'missed',count(*) filter(where correct is null and offset_seconds<0),
 'knownIntervals',count(*) filter(where bucket is not null),'unknownIntervals',count(*) filter(where correct is not null and bucket is null),
 'intervals',(select jsonb_agg(to_jsonb(i) order by bucket) from intervals i),
 'students',(select jsonb_agg(to_jsonb(l) order by learner) from learners l),
 'targets',(select jsonb_agg(to_jsonb(t) order by recurring desc,failures desc,target) from targets t),
 'pairs',(select jsonb_agg(to_jsonb(p) order by learner,target) from pairs p),
 'chronology',(select jsonb_agg(jsonb_build_array(o.learner,o.target,o.offset_seconds,o.correct,o.gap_seconds) order by o.learner,o.target,o.offset_seconds) from observed o),'preview',preview)
 into result from observed;
 return result;
end $$;
revoke all on function public.retention_sandbox_dashboard() from public,anon,authenticated;
grant execute on function public.retention_sandbox_dashboard() to authenticated;
