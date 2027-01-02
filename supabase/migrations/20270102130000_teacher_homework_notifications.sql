begin;
-- A rollout watermark prevents a flood of fabricated historical "new" updates.
-- Only assignment-level, authoritative completion after installation is eligible.
create table private.teacher_homework_notification_start (
  singleton boolean primary key default true check(singleton),
  starts_at timestamptz not null default statement_timestamp()
);
insert into private.teacher_homework_notification_start(singleton) values(true);
create table private.teacher_homework_notification_receipts (
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  assignment_id uuid not null,
  student_id uuid not null,
  acknowledged_at timestamptz not null default statement_timestamp(),
  primary key(teacher_id,assignment_id,student_id),
  foreign key(assignment_id,student_id) references public.homework_recipients(assignment_id,student_id) on delete cascade
);
alter table private.teacher_homework_notification_start enable row level security;
alter table private.teacher_homework_notification_receipts enable row level security;
revoke all on private.teacher_homework_notification_start,private.teacher_homework_notification_receipts from public,anon,authenticated;

create function private.teacher_homework_notification_rows()
returns table(assignment_id uuid,student_id uuid,title text,class_name text,display_name text,completed_at timestamptz)
language sql stable set search_path='' as $$
  with scoped as materialized (
    select a.*,c.class_name,c.active as class_active,g.starts_at
    from public.homework_assignments a join public.classes c on c.id=a.class_id
    cross join private.teacher_homework_notification_start g
    where private.current_role() in ('teacher','admin')
      and private.homework_can_manage(a.class_id,a.owner_id)
      -- All currently supported non-writing assignment modules use vocabulary pathways.
      -- Writing is intentionally excluded: pending_writing_for_staff owns marking alerts.
      and a.module='vocabulary'
      and (a.archived_at is null or a.archived_at>=g.starts_at)
      and (a.cancelled_at is null or a.cancelled_at>=g.starts_at)
  ), live_rows as (
    select a.id,r.student_id,a.title,a.class_name,p.display_name,e.completed_at
    from scoped a join public.homework_recipients r on r.assignment_id=a.id
    join public.profiles p on p.id=r.student_id
    left join public.student_class_memberships m on m.id=r.membership_id
    cross join lateral private.homework_assignment_progress(
      a.module,a.id,r.student_id,a.unit_number,a.pathway_id,a.mission_target,a.assigned_at,
      least(statement_timestamp(),a.cancelled_at,a.archived_at,
        case when m.id is null then a.assigned_at-interval '1 microsecond' else m.ended_at-interval '1 microsecond' end)
    ) e
    where not exists(select 1 from private.homework_archive_snapshots s where s.assignment_id=a.id)
      and (a.cancelled_at is not null or a.archived_at is not null or
        (p.active and p.role='student' and a.class_active and m.id is not null and m.ended_at is null and m.class_id=a.class_id and m.student_id=r.student_id))
      and e.completed_at>=a.starts_at
  ), archived_rows as (
    select a.id,r.student_id,a.title,a.class_name,p.display_name,(entry->>'completed_at')::timestamptz
    from scoped a join private.homework_archive_snapshots s on s.assignment_id=a.id
    cross join lateral jsonb_array_elements(s.students) entry
    join public.homework_recipients r on r.assignment_id=a.id and r.student_id=(entry->>'student_id')::uuid
    join public.profiles p on p.id=r.student_id
    where entry->>'status' in ('completed','completed_late') and (entry->>'completed_at')::timestamptz>=a.starts_at
  )
  select * from live_rows union all select * from archived_rows
$$;
revoke all on function private.teacher_homework_notification_rows() from public,anon,authenticated;

create function public.teacher_homework_updates()
returns jsonb language sql stable security definer set search_path='' as $$
  with unread as materialized (
    select n.* from private.teacher_homework_notification_rows() n
    where not exists(select 1 from private.teacher_homework_notification_receipts r
      where r.teacher_id=auth.uid() and r.assignment_id=n.assignment_id and r.student_id=n.student_id)
  ), page as (
    select * from unread order by completed_at desc,assignment_id,student_id limit 500
  )
  select jsonb_build_object('count',(select count(*) from unread),
    'rows',coalesce((select jsonb_agg(to_jsonb(page) order by completed_at desc,assignment_id,student_id) from page),'[]'::jsonb))
$$;
revoke all on function public.teacher_homework_updates() from public,anon,authenticated;
grant execute on function public.teacher_homework_updates() to authenticated;

create function public.teacher_homework_acknowledge(p_updates jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare affected integer;
begin
  if private.current_role() is null or private.current_role() not in ('teacher','admin') then
    raise exception 'Staff access required' using errcode='42501';
  end if;
  if p_updates is null or jsonb_typeof(p_updates)<>'array' or jsonb_array_length(p_updates)>500 then
    raise exception 'Invalid notification selection' using errcode='22023';
  end if;
  -- Client IDs select only qualifying authoritative completion rows in current scope.
  -- No caller-selected teacher, completion time, marks, merit or student record mutation.
  insert into private.teacher_homework_notification_receipts(teacher_id,assignment_id,student_id)
  select distinct auth.uid(),n.assignment_id,n.student_id
  from private.teacher_homework_notification_rows() n
  join jsonb_to_recordset(p_updates) x(assignment_id uuid,student_id uuid)
    on x.assignment_id=n.assignment_id and x.student_id=n.student_id
  on conflict do nothing;
  get diagnostics affected=row_count;
  return affected;
end;
$$;
revoke all on function public.teacher_homework_acknowledge(jsonb) from public,anon,authenticated;
grant execute on function public.teacher_homework_acknowledge(jsonb) to authenticated;
commit;
