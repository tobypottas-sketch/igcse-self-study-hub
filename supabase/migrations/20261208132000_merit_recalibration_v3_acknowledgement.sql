-- Versioned student acknowledgement for V3 school merit explanation.
-- No client can supply a different student's identity.
create table public.vocabulary_merit_v3_acknowledgements (
 student_id uuid not null references public.profiles(id),
 version text not null check(version='school-merit-v3-2026-12'),
 acknowledged_at timestamptz not null default clock_timestamp(),
 primary key(student_id,version)
);
alter table public.vocabulary_merit_v3_acknowledgements enable row level security;
create policy merit_v3_ack_student_read
 on public.vocabulary_merit_v3_acknowledgements for select to authenticated
 using(student_id=(select auth.uid()));
revoke all on public.vocabulary_merit_v3_acknowledgements from public,anon,authenticated;
grant select on public.vocabulary_merit_v3_acknowledgements to authenticated;

create function public.acknowledge_vocabulary_merit_v3()
returns boolean language plpgsql security definer set search_path='' as $$
declare v_student uuid:=auth.uid();
begin
 if (select mode from private.merit_v3_policy where singleton) not in ('active','frozen') then
   raise exception 'V3 merit policy is not available' using errcode='22023';
 end if;
 if not exists(select 1 from public.profiles where id=v_student and role='student'
   and active and not must_change_password) then
   raise exception 'Student authentication required' using errcode='42501';
 end if;
 insert into public.vocabulary_merit_v3_acknowledgements(student_id,version)
 values(v_student,'school-merit-v3-2026-12')
 on conflict(student_id,version) do nothing;
 return true;
end $$;
revoke all on function public.acknowledge_vocabulary_merit_v3() from public,anon,authenticated,service_role;
grant execute on function public.acknowledge_vocabulary_merit_v3() to authenticated;

-- Add acknowledgement to the existing low-cost wallet-based read: no need
-- for a second RPC or historical mission scan on Vocabulary Builder load.
create or replace function private.merit_v2_balance(p_student uuid,p_mode text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  v_policy text;
  v_credit integer;
  v_today integer;
  v_stages integer;
  v_pending integer[];
  v_awarded integer;
begin
  select mode into v_policy from private.merit_v3_policy where singleton;
  v_pending:=private.merit_v2_pending_numbers(p_student);
  select count(*) into v_awarded from public.vocabulary_merit_awards
    where student_id=p_student;
  if v_policy in ('active','frozen') then
    select residual_units into v_credit from private.merit_v3_wallets
      where student_id=p_student;
    select count(*) into v_today from private.merit_v3_earnings
      where student_id=p_student and source='prospective'
        and school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date;
    select count(*) into v_stages from private.merit_v3_stage_credits
      where student_id=p_student and source<>'reconciliation'
        and (verified_at at time zone 'Asia/Shanghai')::date=
            (statement_timestamp() at time zone 'Asia/Shanghai')::date;
    return jsonb_build_object(
      'mode',case when v_policy='active' then 'active' else 'frozen' end,
      'policyVersion',3,'pendingNumbers',v_pending,'awarded',v_awarded,
      'creditUnits',coalesce(v_credit,0),'meritUnits',120,'stageUnits',15,
      'earnedToday',v_today,'newStagesToday',v_stages,
      'exceptionalActivity',v_today>=5,
      'meritIntroAcknowledged',exists(
        select 1 from public.vocabulary_merit_v3_acknowledgements a
        where a.student_id=p_student and a.version='school-merit-v3-2026-12'));
  end if;
  return jsonb_build_object('mode',p_mode,
    'pendingNumbers',v_pending,'awarded',v_awarded,
    'creditFifteenths',coalesce((select credit_fifteenths
      from private.merit_v2_wallets where student_id=p_student),0),
    'earnedToday',(select count(*) from private.merit_v2_earnings
      where student_id=p_student
        and school_day=(statement_timestamp() at time zone 'Asia/Shanghai')::date));
end $$;
revoke all on function private.merit_v2_balance(uuid,text)
from public,anon,authenticated,service_role;
