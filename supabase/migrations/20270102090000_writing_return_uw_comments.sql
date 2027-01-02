-- Allow independently anchored overlap and UW; preserve all existing feedback RLS and immutability.
-- Emit notifications only for returns after this migration; existing receipts remain untouched.
-- Production application requires approval.
begin;
create or replace function private.formative_validate_annotations() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  original text;
  a jsonb;
  b jsonb;
  seen jsonb := '[]'::jsonb;
  s integer;
  e integer;
begin
  if jsonb_typeof(new.annotations) <> 'array' then raise exception 'Invalid annotations'; end if;
  if jsonb_array_length(new.annotations)>300 or octet_length(new.annotations::text)>2500000 then raise exception 'Invalid annotations'; end if;
  select response into original from public.student_writing_submissions where id=new.submission_id;
  if original is null then raise exception 'Invalid submission'; end if;
  for a in select value from jsonb_array_elements(new.annotations) loop
    if jsonb_typeof(a)<>'object' then raise exception 'Invalid annotation'; end if;
    if not (a ?& array['id','start','end','quote','color','code','comment'])
       or (select count(*) from jsonb_object_keys(a))<>7
       or jsonb_typeof(a->'id')<>'string' or (a->>'id') !~ '^[0-9a-fA-F-]{36}$'
       or jsonb_typeof(a->'start')<>'number' or jsonb_typeof(a->'end')<>'number'
       or (a->>'start') !~ '^[0-9]{1,5}$' or (a->>'end') !~ '^[0-9]{1,5}$'
       or jsonb_typeof(a->'quote')<>'string'
       or jsonb_typeof(a->'color')<>'string' or a->>'color' not in ('red','yellow')
       or not (a->'code'='null'::jsonb or (jsonb_typeof(a->'code')='string' and a->>'code' in ('WW','Sp','T','Gr','WM','WO','P','Cap','//','/','UW')))
       or jsonb_typeof(a->'comment')<>'string' or char_length(a->>'comment')>240
    then raise exception 'Invalid annotation'; end if;
    s := (a->>'start')::integer; e := (a->>'end')::integer;
    if s<0 or e<s or e>char_length(original) or a->>'quote' is distinct from substr(original,s+1,e-s) or (a->>'code'='UW' and s=e)
    then raise exception 'Annotation anchor does not match original'; end if;
    for b in select value from jsonb_array_elements(seen) loop
      if a->>'id'=b->>'id' then raise exception 'Duplicate annotation ID'; end if;
    end loop;
    seen := seen || jsonb_build_array(a);
  end loop;
  return new;
end;
$$;
-- Establish the deployment boundary by a transactionally installed trigger, not
-- a timestamp comparison (an in-flight return may have an older transaction time).
-- The empty private registry is never backfilled; a return rolls back with its marker.
create table private.writing_return_notification_events (
 submission_id uuid primary key references public.writing_formative_feedback(submission_id) on delete cascade
);
alter table private.writing_return_notification_events enable row level security;
revoke all on private.writing_return_notification_events from public, anon, authenticated, service_role;
create function private.record_writing_return_notification() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.released is false and new.released is true and new.released_at is not null then
   insert into private.writing_return_notification_events(submission_id)
   values(new.submission_id) on conflict do nothing;
 end if;
 return new;
end;
$$;
revoke all on function private.record_writing_return_notification() from public, anon, authenticated, service_role;
create trigger writing_return_notification after update of released on public.writing_formative_feedback
for each row when (old.released is false and new.released is true)
execute function private.record_writing_return_notification();

CREATE OR REPLACE FUNCTION public.student_notifications_read()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with actor as (select auth.uid() id where private.current_role()='student'),
 hw as (
 select a.*, r.added_at, e.completed_at, m.ended_at
 from actor x join public.homework_recipients r on r.student_id=x.id
 join public.homework_assignments a on a.id=r.assignment_id
 join public.student_class_memberships m on m.id=r.membership_id
 cross join lateral (
   select v.mission_count,v.completed_at from private.homework_intervention_report_progress(a.id,r.student_id,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,least(statement_timestamp(),a.archived_at,a.cancelled_at,m.ended_at)) v where a.module='vocabulary'
   union all
   select w.mission_count,w.completed_at from private.homework_assignment_progress(a.module,a.id,r.student_id,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,least(statement_timestamp(),a.archived_at,a.cancelled_at,m.ended_at-interval '1 microsecond')) w where a.module='writing'
 ) e
 where a.cancelled_at is null
 ), events as (
 select 'assigned:'||id::text key,'assigned' kind,id assignment_id,title,due_at,greatest(assigned_at,added_at) created_at
 from hw where archived_at is null and ended_at is null and completed_at is null and due_at>=statement_timestamp()
 union all
 select 'due:'||id::text||':'||extract(epoch from due_at)::text,'due',id,title,due_at,due_at-interval '24 hours'
 from hw where archived_at is null and ended_at is null and completed_at is null and due_at between statement_timestamp() and statement_timestamp()+interval '24 hours'
 union all
 select 'overdue:'||id::text||':'||extract(epoch from due_at)::text,'overdue',id,title,due_at,due_at
 from hw where archived_at is null and ended_at is null and completed_at is null and due_at<statement_timestamp()
 union all
 select 'completed:'||id::text,'completed',id,title,due_at,completed_at
 from hw where completed_at is not null
 union all
 select 'writing-returned:'||s.id::text,'writing_returned',null::uuid,
   case s.app_key when 'email_writing' then 'Informal Email' when 'review_writing' then 'Review Writing' when 'essay_writing' then 'Essay Writing' else 'Writing' end,
   null::timestamptz,f.released_at
 from actor x join public.student_writing_submissions s on s.student_id=x.id
 join public.writing_formative_feedback f on f.submission_id=s.id and f.released and f.released_at is not null
 join private.writing_return_notification_events n on n.submission_id=f.submission_id
 ), visible as (
 select e.*,r.read_at from events e cross join actor x
 left join private.student_notification_receipts r on r.student_id=x.id and r.notification_key=e.key
 order by (r.read_at is null) desc,e.created_at desc,e.key limit 100
 )
 select coalesce(jsonb_agg(to_jsonb(visible) order by (read_at is null) desc,created_at desc,key),'[]'::jsonb) from visible
$function$
;
revoke all on function public.student_notifications_read() from public,anon;
grant execute on function public.student_notifications_read() to authenticated,service_role;
commit;
