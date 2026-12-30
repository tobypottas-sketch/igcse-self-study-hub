-- Add structured annotations to the existing formative feedback row. No new
-- retention or assessment pathway. Requires explicit production approval.
alter table public.writing_formative_feedback
  add column annotations jsonb not null default '[]'::jsonb,
  alter column content drop not null,
  alter column language drop not null,
  alter column strengths drop not null,
  alter column priorities drop not null,
  alter column next_steps drop not null,
  add constraint formative_release_complete check (
    not released or (content is not null and language is not null
      and strengths is not null and priorities is not null and next_steps is not null));
grant select (annotations), insert (annotations), update (annotations)
  on public.writing_formative_feedback to authenticated;

-- Invoker uses the same original-submission RLS as feedback read/write.
-- PostgreSQL text offsets are Unicode code points, matching the JS model.
create function private.formative_validate_annotations() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  original text;
  a jsonb;
  b jsonb;
  seen jsonb := '[]'::jsonb;
  s integer;
  e integer;
  bs integer;
  be integer;
begin
  if jsonb_typeof(new.annotations) <> 'array' then raise exception 'Invalid annotations'; end if;
  if jsonb_array_length(new.annotations)>300 or octet_length(new.annotations::text)>2500000 then raise exception 'Invalid annotations'; end if;
  select response into original from public.student_writing_submissions where id=new.submission_id;
  if original is null then raise exception 'Invalid submission'; end if;
  for a in select value from jsonb_array_elements(new.annotations) loop
    if jsonb_typeof(a)<>'object' then raise exception 'Invalid annotation'; end if;
    if not (a ?& array['id','start','end','quote','color','code','comment'])
       or (select count(*) from jsonb_object_keys(a))<>7
       or jsonb_typeof(a->'id')<>'string' or (a->>'id') !~ '^[0-9a-fA-F-]{36}$'
       or jsonb_typeof(a->'start')<>'number' or jsonb_typeof(a->'end')<>'number'
       or (a->>'start') !~ '^[0-9]{1,5}$' or (a->>'end') !~ '^[0-9]{1,5}$'
       or jsonb_typeof(a->'quote')<>'string'
       or jsonb_typeof(a->'color')<>'string' or a->>'color' not in ('red','yellow')
       or not (a->'code'='null'::jsonb or (jsonb_typeof(a->'code')='string' and a->>'code' in ('WW','Sp','T','Gr','WM','WO','P','Cap','//','/')))
       or jsonb_typeof(a->'comment')<>'string' or char_length(a->>'comment')>240
    then raise exception 'Invalid annotation'; end if;
    s := (a->>'start')::integer; e := (a->>'end')::integer;
    if s<0 or e<s or e>char_length(original) or a->>'quote' is distinct from substr(original,s+1,e-s)
    then raise exception 'Annotation anchor does not match original'; end if;
    for b in select value from jsonb_array_elements(seen) loop
      bs := (b->>'start')::integer; be := (b->>'end')::integer;
      if a->>'id'=b->>'id' or
         (case when s=e then case when bs=be then s=bs else bs<s and s<be end
               when bs=be then s<bs and bs<e else s<be and bs<e end)
      then raise exception 'Duplicate or overlapping annotation'; end if;
    end loop;
    seen := seen || jsonb_build_array(a);
  end loop;
  return new;
end;
$$;
revoke all on function private.formative_validate_annotations() from public, anon, authenticated;
create trigger formative_validate_annotations before insert or update of annotations
on public.writing_formative_feedback for each row execute function private.formative_validate_annotations();

create or replace function private.formative_feedback_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.released then raise exception 'Released feedback is immutable'; end if;
  if new.released and row(new.content,new.language,new.strengths,new.priorities,new.next_steps,new.annotations)
      is distinct from row(old.content,old.language,old.strengths,old.priorities,old.next_steps,old.annotations)
  then raise exception 'Save the draft before releasing feedback'; end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  new.revision := old.revision + 1;
  new.released_at := case when new.released then now() else null end;
  return new;
end;
$$;
