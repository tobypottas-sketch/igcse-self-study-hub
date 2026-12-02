-- Automatically enroll only explicitly provisioned, eligible existing students.
-- Existing Auth signup denial and Azure verified-email identity guard remain unchanged.
create or replace function microsoft_pilot_private.sync_student_approval(target uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare eligible_email text;
begin
  select lower(btrim(p.school_email)) into eligible_email
  from public.profiles p join auth.users u on u.id=p.id
  where p.id=target and p.role='student' and p.active is true
    and p.must_change_password is false and u.email_confirmed_at is not null
    and lower(btrim(u.email))=lower(btrim(p.school_email))
    and lower(btrim(p.school_email)) ~ '^[^@[:space:]]+@nkcswx[.]cn$'
    and exists(select 1 from auth.identities i where i.user_id=p.id and i.provider='email')
    and (select count(*) from public.student_class_memberships m where m.student_id=p.id and m.ended_at is null)=1
    and exists(select 1 from public.student_class_memberships m join public.classes c on c.id=m.class_id
       where m.student_id=p.id and m.ended_at is null and c.active is true);
  if eligible_email is not null then
    insert into microsoft_pilot_private.allowed_accounts(user_id,school_email,approved_role)
      values(target,eligible_email,'student')
      on conflict(user_id) do update set school_email=excluded.school_email
      where microsoft_pilot_private.allowed_accounts.approved_role='student';
  else
    delete from microsoft_pilot_private.allowed_accounts where user_id=target and approved_role='student';
  end if;
end;
$$;
revoke all on function microsoft_pilot_private.sync_student_approval(uuid) from public,anon,authenticated,service_role;
create function microsoft_pilot_private.sync_student_approval_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='profiles' then
    perform microsoft_pilot_private.sync_student_approval(new.id);
  else
    if tg_op<>'INSERT' then perform microsoft_pilot_private.sync_student_approval(old.student_id); end if;
    if tg_op<>'DELETE' then perform microsoft_pilot_private.sync_student_approval(new.student_id); end if;
  end if;
  return null;
end;
$$;
revoke all on function microsoft_pilot_private.sync_student_approval_trigger() from public,anon,authenticated,service_role;
create trigger sync_student_sso_profile after insert or update of role,active,must_change_password,school_email on public.profiles
for each row execute function microsoft_pilot_private.sync_student_approval_trigger();
create trigger sync_student_sso_membership after insert or update or delete on public.student_class_memberships
for each row execute function microsoft_pilot_private.sync_student_approval_trigger();
-- No blanket backfill: existing missing approvals require separate review.
