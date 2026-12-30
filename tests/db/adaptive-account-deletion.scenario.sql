-- Disposable PostgreSQL. Every adaptive row that references a student or challenge
-- must cascade, so account deletion cannot be blocked by pilot evidence.
do $$ begin
  if exists(select 1 from pg_constraint
      where contype='f' and conrelid::regclass::text like 'vocabulary_adaptive_%'
        and confrelid::regclass::text in ('profiles','vocabulary_adaptive_challenges','vocabulary_adaptive_assignments')
        and confdeltype<>'c') then
    raise exception 'An adaptive foreign key blocks account deletion';
  end if;
  if (select count(*) from pg_constraint where contype='f' and confdeltype='c'
      and conrelid::regclass::text in ('vocabulary_adaptive_attempts','vocabulary_adaptive_completions')) <> 5 then
    raise exception 'Adaptive attempt and completion foreign keys are incomplete';
  end if;
end $$;
