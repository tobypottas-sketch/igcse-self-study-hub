create or replace function public.read_staff_numbered_merits(p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_role text;
  v_mode text:=private.merit_v2_mode();
begin
  select role::text into v_role from public.profiles where id=v_actor and active
    and not must_change_password and role in ('teacher','admin');
  if v_role is null or p_all is null or (p_all and v_role<>'admin') then
    raise exception 'Merit review access denied' using errcode='42501';
  end if;
  if v_mode='legacy' then return null; end if;
  return (
    with assigned as materialized (
      select c.id from public.teacher_classes t join public.classes c on c.id=t.class_id
      where t.teacher_id=v_actor and c.active
    ), roster as (
      select distinct on (p.id) p.id,p.display_name,c.class_name
      from public.student_class_memberships m
      join public.profiles p on p.id=m.student_id and p.active and p.role='student'
      join public.classes c on c.id=m.class_id and c.active
      where m.ended_at is null and (p_all or c.id in (select id from assigned))
      order by p.id,c.id
    )
    select jsonb_build_object('mode',v_mode,'assignedClassCount',(select count(*) from assigned),
      'students',coalesce(jsonb_agg(jsonb_build_object(
        'studentId',r.id,'displayName',r.display_name,'className',r.class_name)||
        b.balance || jsonb_build_object('pendingEarnings',coalesce((
          select jsonb_agg(jsonb_build_object('number',n.number,'earnedAt',coalesce(v3.earned_at,v2.earned_at),'source',
            case when v3.source='retrospective' then 'reconciled' when v3.earned_at is not null or v2.earned_at is not null then 'earned' else 'unknown' end) order by n.number)
          from jsonb_array_elements_text(b.balance->'pendingNumbers') as pn(value)
          cross join lateral (select pn.value::integer as number) n
          left join private.merit_v3_earnings v3 on v3.student_id=r.id and v3.merit_number=n.number
          left join private.merit_v2_earnings v2 on v2.student_id=r.id and v2.merit_number=n.number
        ),'[]'::jsonb)) order by r.id),'[]'))
    from roster r cross join lateral (select private.merit_v2_balance(r.id,v_mode) as balance) b
  );
end $$;

revoke all on function public.read_staff_numbered_merits(boolean) from public,anon,service_role;
grant execute on function public.read_staff_numbered_merits(boolean) to authenticated;
