-- Disposable database fixture for two simultaneous PostgreSQL sessions.
-- NEVER apply to hosted Supabase.
insert into public.profiles(id) values ('12121212-1212-4212-8212-121212121212');
insert into public.vocabulary_adaptive_pilot_enrollment values ('12121212-1212-4212-8212-121212121212',4,'context',1);
update public.vocabulary_adaptive_pilot set enabled=true where unit_number=4 and pathway_id='context';
create or replace function public.test_adaptive_concurrent_material()
returns jsonb language sql stable as $$
 select jsonb_agg(jsonb_build_object(
  'stage',st,'position',m.position,'occurrence_id',m.occurrence_id,
  'question_family',case when st='recall' then 'type_missing_word' else 'type_in_passage' end,
  'content_source','context',
  'context_id',m.occurrence_id || case when st='recall' then '_gap_1' else '_gap_2' end,
  'activity_content_id',null,
  'prompt_fingerprint',md5('concurrent_context:'||st||m.occurrence_id)
 ) order by st,m.position)
 from public.vocabulary_set_members m cross join unnest(array['recall','mastery']) st
 where m.unit_number=4 and m.pathway_id='context' and m.set_number=1;
$$;
