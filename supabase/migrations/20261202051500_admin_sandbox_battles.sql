-- Persist test-match classification independently of later role or class changes.
alter table public.vocabulary_battles add column sandbox_match boolean not null default false;
