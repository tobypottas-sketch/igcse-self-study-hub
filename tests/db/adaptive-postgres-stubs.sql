-- Disposable PostgreSQL-only scaffolding for V3.2b SQL integration tests.
-- NEVER apply to Supabase production.
alter table public.profiles add column active boolean not null default true;
create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
create or replace function private.vocabulary_activity_metadata_is_safe(value jsonb)
returns boolean language sql immutable as $$select true$$;
create table public.vocabulary_unit_occurrences(
 occurrence_id text primary key, unit_number integer not null, vocabulary_id text not null,
 sense_id text not null,status text not null default 'live',active boolean not null default true);
create table public.vocabulary_contexts(
 context_id text primary key,occurrence_id text not null,
 context_type text not null,status text not null default 'live');
alter table public.activity_events
 add column attempt_id uuid,
 add column activity_id text,
 add column score integer,
 add column max_score integer,
 add column skill text,
 add column mode text,
 add column strong boolean;
create unique index activity_events_attempt_id_unique on public.activity_events(attempt_id)
where attempt_id is not null;
-- synthetic pilot members, independent of existing Unit 1 scenarios
insert into public.vocabulary_set_members(unit_number,pathway_id,set_number,position,occurrence_id)
select 4,p,1,i,'u4_t'||i from unnest(array['meaning','context']) p,generate_series(1,10) i;
insert into public.vocabulary_unit_occurrences(occurrence_id,unit_number,vocabulary_id,sense_id)
select 'u4_t'||i,4,'vocab_t'||i,'t'||i||'_1' from generate_series(1,10) i;
insert into public.vocabulary_contexts(context_id,occurrence_id,context_type)
select 'u4_t'||i||'_meaning','u4_t'||i,'meaning_context' from generate_series(1,10) i
union all
select 'u4_t'||i||'_gap_1','u4_t'||i,'gap_fill' from generate_series(1,10) i
union all
select 'u4_t'||i||'_gap_2','u4_t'||i,'gap_fill' from generate_series(1,10) i;
