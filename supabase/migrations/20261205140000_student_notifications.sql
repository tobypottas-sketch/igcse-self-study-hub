-- Account-scoped read receipts; notifications are derived from authoritative homework and merit records.
create table private.student_notification_receipts (
 student_id uuid not null references public.profiles(id) on delete cascade,
 notification_key text not null check (char_length(notification_key) <= 160),
 read_at timestamptz not null default clock_timestamp(),
 primary key(student_id,notification_key)
);
alter table private.student_notification_receipts enable row level security;
revoke all on private.student_notification_receipts from public, anon, authenticated;

create function public.student_notifications_read()
returns jsonb language sql stable security definer set search_path = '' as $$
 with actor as (select auth.uid() id where private.current_role()='student'),
 hw as (
 select a.*, r.added_at, e.completed_at, m.ended_at
 from actor x join public.homework_recipients r on r.student_id=x.id
 join public.homework_assignments a on a.id=r.assignment_id
 join public.student_class_memberships m on m.id=r.membership_id
 cross join lateral private.homework_vocabulary_progress(r.student_id,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,least(statement_timestamp(),a.archived_at,a.cancelled_at,m.ended_at)) e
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
 ), visible as (
 select e.*,r.read_at from events e cross join actor x
 left join private.student_notification_receipts r on r.student_id=x.id and r.notification_key=e.key
 order by (r.read_at is null) desc,e.created_at desc,e.key limit 100
 )
 select coalesce(jsonb_agg(to_jsonb(visible) order by (read_at is null) desc,created_at desc,key),'[]'::jsonb) from visible
$$;

create function public.student_notifications_ack(p_keys text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
 if private.current_role() is distinct from 'student' or auth.uid() is null then
   raise exception 'Student access required' using errcode='42501';
 end if;
 if coalesce(cardinality(p_keys),0)>100 then raise exception 'Too many notifications' using errcode='22023'; end if;
 insert into private.student_notification_receipts(student_id,notification_key)
 select auth.uid(),e->>'key' from jsonb_array_elements(public.student_notifications_read()) e
 where e->>'key'=any(p_keys) on conflict do nothing;
end
$$;
revoke all on function public.student_notifications_read(),public.student_notifications_ack(text[]) from public,anon,authenticated;
grant execute on function public.student_notifications_read(),public.student_notifications_ack(text[]) to authenticated;
