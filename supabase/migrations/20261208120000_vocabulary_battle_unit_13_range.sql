-- Enable the published Unit 13 question bank. Earlier unit numbers retain their existing validity.
alter table public.vocabulary_battles
  drop constraint vocabulary_battles_unit_number_check,
  add constraint vocabulary_battles_unit_number_check check (unit_number between 1 and 13);
