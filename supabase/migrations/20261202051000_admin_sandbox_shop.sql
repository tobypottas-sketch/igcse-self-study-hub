-- Explicit operator-managed binding; no automatic administrator impersonation.
create table public.admin_reward_sandbox_bindings (
 admin_id uuid primary key references public.profiles(id) on delete cascade,
 student_id uuid not null unique references public.vocabulary_reward_sandbox_wallets(student_id) on delete cascade,
 check(admin_id <> student_id)
);
alter table public.admin_reward_sandbox_bindings enable row level security;
revoke all on public.admin_reward_sandbox_bindings from public,anon,authenticated;
grant select on public.admin_reward_sandbox_bindings to service_role;
-- Populate only after operator confirms the intended administrator and sandbox identity.
