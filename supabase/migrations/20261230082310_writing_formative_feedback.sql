-- Ordinary formative feedback only. No retained-version, AI, moderation or attainment integration.
-- Production application requires separate approval.
create table public.writing_formative_feedback (
  submission_id uuid primary key references public.student_writing_submissions(id) on delete cascade,
  content smallint not null check (content between 0 and 6),
  language smallint not null check (language between 0 and 9),
  total smallint generated always as (content + language) stored,
  strengths text not null check (char_length(btrim(strengths)) between 1 and 2000 and char_length(strengths)<=2000),
  priorities text not null check (char_length(btrim(priorities)) between 1 and 2000 and char_length(priorities)<=2000),
  next_steps text not null check (char_length(btrim(next_steps)) between 1 and 2000 and char_length(next_steps)<=2000),
  released boolean not null default false,
  revision integer not null default 1 check (revision>0),
  created_by uuid not null default auth.uid(),
  updated_by uuid not null default auth.uid(),
  updated_at timestamptz not null default now(),
  released_at timestamptz,
  check (released = (released_at is not null))
);
alter table public.writing_formative_feedback enable row level security;
revoke all on public.writing_formative_feedback from public, anon, authenticated;
grant select (submission_id,content,language,total,strengths,priorities,next_steps,released,revision,updated_at,released_at) on public.writing_formative_feedback to authenticated;
grant insert (submission_id,content,language,strengths,priorities,next_steps) on public.writing_formative_feedback to authenticated;
grant update (content,language,strengths,priorities,next_steps,released) on public.writing_formative_feedback to authenticated;

-- Original submission RLS remains authoritative for class/student scope.
create policy formative_read on public.writing_formative_feedback for select to authenticated
using (
  exists (select 1 from public.student_writing_submissions s
    where s.id=submission_id and (
      (select private.current_role()) in ('teacher','admin')
      or ((select private.current_role())='student' and released and s.student_id=(select auth.uid()))
    ))
);
create policy formative_insert on public.writing_formative_feedback for insert to authenticated
with check (
  (select private.current_role()) in ('teacher','admin') and not released
  and created_by=(select auth.uid()) and updated_by=(select auth.uid())
  and exists (select 1 from public.student_writing_submissions s where s.id=submission_id)
);
create policy formative_update on public.writing_formative_feedback for update to authenticated
using (
  (select private.current_role()) in ('teacher','admin') and not released
  and exists (select 1 from public.student_writing_submissions s where s.id=submission_id)
)
with check (
  (select private.current_role()) in ('teacher','admin') and updated_by=(select auth.uid())
  and exists (select 1 from public.student_writing_submissions s where s.id=submission_id)
);

-- Released feedback is immutable. Release may only publish the already saved draft.
-- The caller cannot supply audit fields, total or revision; no SECURITY DEFINER needed.
create function private.formative_feedback_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.released then raise exception 'Released feedback is immutable'; end if;
  if new.released and row(new.content,new.language,new.strengths,new.priorities,new.next_steps)
      is distinct from row(old.content,old.language,old.strengths,old.priorities,old.next_steps)
  then raise exception 'Save the draft before releasing feedback'; end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  new.revision := old.revision + 1;
  new.released_at := case when new.released then now() else null end;
  return new;
end;
$$;
revoke all on function private.formative_feedback_transition() from public, anon, authenticated;
create trigger formative_feedback_transition before update on public.writing_formative_feedback
for each row execute function private.formative_feedback_transition();
