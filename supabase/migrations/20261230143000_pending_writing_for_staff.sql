-- Metadata-only formative marking queue. No new retention or data writes.
-- Production application requires explicit approval.
create function public.pending_writing_for_staff(p_submission_id uuid default null)
returns table(submission_id uuid, student_id uuid, class_id uuid, class_name text,
 display_name text, app_key text, submitted_at timestamptz, word_count integer, draft_saved boolean)
language sql stable security invoker set search_path='' as $$
 select s.id,s.student_id,m.class_id,m.class_name,p.display_name,s.app_key,s.submitted_at,
   (select count(*)::integer from regexp_matches(s.response, '[[:alnum:]]+([''’\-][[:alnum:]]+)*', 'g')),
   f.submission_id is not null
 from public.student_writing_submissions s
 join public.profiles p on p.id=s.student_id and p.active and p.role='student'
 join lateral (
   select c.id class_id,c.class_name
   from public.student_class_memberships m
   join public.classes c on c.id=m.class_id and c.active
   where m.student_id=s.student_id and m.ended_at is null and m.started_at<=now()
   order by m.started_at desc,c.id limit 1
 ) m on true
 left join public.writing_formative_feedback f on f.submission_id=s.id
 where exists(select 1 from public.profiles actor where actor.id=(select auth.uid())
   and actor.active and not actor.must_change_password and actor.role in ('teacher','admin'))
   and (p_submission_id is null or s.id=p_submission_id)
   and f.released is distinct from true
 order by s.submitted_at desc,s.id;
$$;
revoke all on function public.pending_writing_for_staff(uuid) from public,anon;
grant execute on function public.pending_writing_for_staff(uuid) to authenticated;
