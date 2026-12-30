-- The global route flag and individual service-managed enrollment are both required.
-- The migration deliberately enrolls nobody.
create table public.vocabulary_adaptive_pilot_enrollment (
  student_id uuid not null references public.profiles(id) on delete cascade,
  unit_number int not null check (unit_number = 4),
  pathway_id text not null check (pathway_id in ('meaning', 'context')),
  route_version int not null check (route_version = 1),
  primary key (student_id, unit_number, pathway_id, route_version)
);
alter table public.vocabulary_adaptive_pilot_enrollment enable row level security;
revoke all on public.vocabulary_adaptive_pilot_enrollment from public, anon, authenticated, service_role;
grant select, insert, delete on public.vocabulary_adaptive_pilot_enrollment to service_role;

create function private.require_vocabulary_adaptive_enrollment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.vocabulary_adaptive_pilot_enrollment e
  where (e.student_id, e.unit_number, e.pathway_id, e.route_version) =
        (new.student_id, new.unit_number, new.pathway_id, new.route_version)
  for key share;
  if not found then
    raise exception 'Adaptive pilot enrollment required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.require_vocabulary_adaptive_enrollment() from public, anon, authenticated;
create trigger require_vocabulary_adaptive_enrollment
before insert on public.vocabulary_adaptive_challenges
for each row execute function private.require_vocabulary_adaptive_enrollment();

create function private.disable_revoked_vocabulary_adaptive_enrollment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.vocabulary_adaptive_challenges c
    set status = 'disabled', settled_at = now(), updated_at = now()
  where (c.student_id, c.unit_number, c.pathway_id, c.route_version) =
        (old.student_id, old.unit_number, old.pathway_id, old.route_version)
    and c.status in ('open', 'recall_verified');
  return null;
end;
$$;
revoke all on function private.disable_revoked_vocabulary_adaptive_enrollment() from public, anon, authenticated;
create trigger disable_revoked_vocabulary_adaptive_enrollment
after delete on public.vocabulary_adaptive_pilot_enrollment
for each row execute function private.disable_revoked_vocabulary_adaptive_enrollment();
