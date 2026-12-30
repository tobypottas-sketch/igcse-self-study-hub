-- Closed homework deletion is independent of vocabulary evidence.
-- Retain a minimal administrative deletion receipt, not student completion history.
create table private.homework_deletion_receipts (
  assignment_id uuid primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz not null default clock_timestamp()
);
alter table private.homework_deletion_receipts enable row level security;
revoke all on private.homework_deletion_receipts from public, anon, authenticated;

create function public.homework_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_assignment public.homework_assignments;
begin
  select * into v_assignment from public.homework_assignments
  where id = p_id and private.homework_can_manage(class_id, owner_id) for update;
  if not found then
    raise exception 'Assignment is unavailable' using errcode = '42501';
  end if;
  if v_assignment.archived_at is null and v_assignment.cancelled_at is null then
    raise exception 'Archive or cancel the assignment before deleting it' using errcode = '22023';
  end if;
  insert into private.homework_deletion_receipts (assignment_id, actor_id) values (p_id, auth.uid());
  delete from public.homework_audit where assignment_id = p_id;
  delete from public.homework_recipients where assignment_id = p_id;
  delete from public.homework_assignments where id = p_id;
end
$$;
revoke all on function public.homework_delete(uuid) from public, anon, authenticated;
grant execute on function public.homework_delete(uuid) to authenticated;
