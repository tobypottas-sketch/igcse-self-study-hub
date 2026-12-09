-- Lifetime practice dates only, for the currently authorised student roster.
-- Never return historical class IDs, raw events or work content.
create function public.teacher_progress_last_practice(p_assigned_only boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid := (select auth.uid()); school_wide boolean; result jsonb;
begin
  select p.role='admin' and p_assigned_only is false into school_wide
  from public.profiles p where p.id=actor and p.active and not p.must_change_password
    and p.role in ('teacher','admin');
  if not found then raise exception 'Staff authorisation required' using errcode='42501'; end if;
  with students as materialized (
    select distinct m.student_id from public.student_class_memberships m
    join public.classes c on c.id=m.class_id and c.active
    join public.profiles p on p.id=m.student_id and p.role='student' and p.active
    where m.ended_at is null and (school_wide or exists(
      select 1 from public.teacher_classes t where t.teacher_id=actor and t.class_id=m.class_id))
  )
  select coalesce(jsonb_agg(jsonb_build_object('student_id',s.student_id,'last_practice',greatest(e.at,m.at,w.at,u.at))),'[]'::jsonb)
    into result
  from students s
  left join lateral (select occurred_at at from public.activity_events
    where user_id=s.student_id and occurred_at<=statement_timestamp()
      and coalesce(metadata->>'preview','false')<>'true'
      and coalesce(metadata->>'synthetic','false')<>'true'
      and app_key in ('vocabulary_paraphrase','reading','listening','paraphrasing')
      and (event_type in ('question_attempt','question_answered')
        or (event_type='exercise_result' and app_key<>'vocabulary_paraphrase'))
    order by occurred_at desc limit 1) e on true
  left join lateral (select completed_at at from public.vocabulary_missions
    where student_id=s.student_id and completed_at<=statement_timestamp()
    order by completed_at desc limit 1) m on true
  left join lateral (select submitted_at at from public.student_writing_submissions
    where student_id=s.student_id and submitted_at<=statement_timestamp()
      and app_key in ('email_writing','essay_writing','review_writing')
    order by submitted_at desc limit 1) w on true
  left join lateral (select max(completed_at) at from public.vocabulary_unit_check_attempts
    where student_id=s.student_id and completed_at<=statement_timestamp()) u on true;
  return result;
end $$;
revoke all on function public.teacher_progress_last_practice(boolean) from public,anon,authenticated,service_role;
grant execute on function public.teacher_progress_last_practice(boolean) to authenticated;
