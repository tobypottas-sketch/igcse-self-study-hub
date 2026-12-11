-- One indexed set-based aggregate per selected class, not N student queries.
create or replace function public.homework_mastered_students(
  p_class uuid, p_unit integer, p_pathway text, p_students uuid[] default null
)
returns table(student_id uuid, mastered_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.classes c where c.id=p_class
      and private.homework_can_manage(c.id, auth.uid())
  ) then raise exception 'Class is not available' using errcode='42501'; end if;
  return query select distinct cm.student_id, (
    select case when count(*) = count(e.completed_at) then max(e.completed_at) else null end
    from (
      select published.set_number, greatest(
        (select max(s.completed_at) from public.vocabulary_pathway_sets s
         where s.student_id=cm.student_id and s.unit_number=p_unit and s.pathway_id=p_pathway
           and s.set_number=published.set_number and s.status='maintain'),
        (select max(a.verified_at) from public.vocabulary_adaptive_completions a
         where a.student_id=cm.student_id and a.unit_number=p_unit and a.pathway_id=p_pathway
           and a.set_number=published.set_number and a.classification='verified_accelerated'
           and private.vocabulary_adaptive_membership_is_current(a.challenge_id))
      ) as completed_at
      from public.vocabulary_set_members published
      where published.unit_number=p_unit and published.pathway_id=p_pathway
      group by published.set_number
      having count(*)=10 and count(distinct published.occurrence_id)=10
    ) e
  )
  from public.student_class_memberships cm
  where cm.class_id=p_class and cm.ended_at is null
    and (p_students is null or cm.student_id=any(p_students))
    and exists (
      select 1 from public.vocabulary_set_members m
      where m.unit_number=p_unit and m.pathway_id=p_pathway
      group by m.set_number
      having count(*)=10 and count(distinct m.occurrence_id)=10
    )
    and not exists (
      select 1 from (
        select set_number from public.vocabulary_set_members
        where unit_number=p_unit and pathway_id=p_pathway
        group by set_number
        having count(*)=10 and count(distinct occurrence_id)=10
      ) published
      where not exists (
        select 1 from public.vocabulary_pathway_sets s
        where s.student_id=cm.student_id and s.unit_number=p_unit
          and s.pathway_id=p_pathway and s.set_number=published.set_number
          and s.status='maintain'
      ) and not exists (
        select 1 from public.vocabulary_adaptive_completions a
        where a.student_id=cm.student_id and a.unit_number=p_unit
          and a.pathway_id=p_pathway and a.set_number=published.set_number
          and a.classification='verified_accelerated'
          and private.vocabulary_adaptive_membership_is_current(a.challenge_id)
      )
    );
end $$;
revoke all on function public.homework_mastered_students(uuid,integer,text,uuid[]) from public,anon,authenticated;
grant execute on function public.homework_mastered_students(uuid,integer,text,uuid[]) to authenticated;
