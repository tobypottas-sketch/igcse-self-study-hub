-- Deleting a student account removes their adaptive pilot rows, as it already
-- does for missions, mastery and merits. Previously these foreign keys had no
-- delete action, so account deletion failed for any student with adaptive evidence.
alter table public.vocabulary_adaptive_attempts
  drop constraint vocabulary_adaptive_attempts_challenge_id_fkey,
  drop constraint vocabulary_adaptive_attempts_question_id_fkey,
  drop constraint vocabulary_adaptive_attempts_student_id_fkey,
  add constraint vocabulary_adaptive_attempts_challenge_id_fkey foreign key (challenge_id)
    references public.vocabulary_adaptive_challenges(challenge_id) on delete cascade,
  add constraint vocabulary_adaptive_attempts_question_id_fkey foreign key (question_id)
    references public.vocabulary_adaptive_assignments(question_id) on delete cascade,
  add constraint vocabulary_adaptive_attempts_student_id_fkey foreign key (student_id)
    references public.profiles(id) on delete cascade;
alter table public.vocabulary_adaptive_completions
  drop constraint vocabulary_adaptive_completions_challenge_id_fkey,
  drop constraint vocabulary_adaptive_completions_student_id_fkey,
  add constraint vocabulary_adaptive_completions_challenge_id_fkey foreign key (challenge_id)
    references public.vocabulary_adaptive_challenges(challenge_id) on delete cascade,
  add constraint vocabulary_adaptive_completions_student_id_fkey foreign key (student_id)
    references public.profiles(id) on delete cascade;
