import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const setup = `
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table auth.users (id uuid primary key, created_at timestamptz, last_sign_in_at timestamptz);
    create table auth.sessions (user_id uuid not null);
    create table public.activity_events (user_id uuid not null);
    create table public.vocabulary_mission_starts (student_id uuid not null);
    create table public.vocabulary_global_mastery (student_id uuid not null);
    create table public.vocabulary_unit_mastery (
      student_id uuid not null, occurrence_id text, contextual_evidence jsonb default '{}'::jsonb,
      unique (student_id, occurrence_id)
    );
    create table public.vocabulary_unit_occurrences (
      occurrence_id text primary key, unit_number integer, active boolean default true, status text default 'live'
    );
    create table public.vocabulary_set_members (
      unit_number integer, pathway_id text, set_number integer, position integer, occurrence_id text
    );
    create table public.profiles (id uuid primary key, role text default 'student', active boolean default true);
    create table public.vocabulary_reward_wallets (student_id uuid primary key, verified_earned_xp bigint, spent_xp bigint, updated_at timestamptz);
    create table public.vocabulary_missions (
      mission_id uuid primary key, student_id uuid not null, score integer,
      unit_number integer default 4, mission_kind text default 'pathway',
      pathway_id text default 'meaning', pathway_stage text default 'recognise',
      practice_family text default 'default', mission_size integer default 10,
      best_streak integer default 0, completed_at timestamptz default '2000-01-01T00:00:00Z'
    );
    create table public.vocabulary_adaptive_challenges (challenge_id uuid primary key, student_id uuid not null, membership_snapshot text[]);
    create table public.vocabulary_adaptive_completions (
      challenge_id uuid primary key, student_id uuid not null, unit_number integer default 4,
      pathway_id text default 'meaning', set_number integer default 1,
      classification text default 'verified_accelerated'
    );
  `;
const files = [
    '../supabase/migrations/20261130203000_vocabulary_adaptive_xp_credit_ledger.sql',
    '../tests/db/vocabulary-xp-credit-ledger.scenario.sql',
    '../supabase/migrations/20261130210000_vocabulary_adaptive_xp_legacy_baseline.sql',
    '../tests/db/vocabulary-xp-legacy-baseline.scenario.sql',
    '../supabase/migrations/20261130213000_vocabulary_xp_writer_boundary.sql',
    '../supabase/sql/rewards-verified-wallet-sync.sql',
    '../supabase/migrations/20261130220000_vocabulary_xp_wallet_settlement.sql',
    '../supabase/migrations/20261130223000_vocabulary_xp_mission_credit.sql',
    '../tests/db/vocabulary-xp-writer-boundary.scenario.sql',
    '../tests/db/vocabulary-xp-mission-credit.scenario.sql',
    '../supabase/migrations/20261130224000_vocabulary_xp_opening_eligibility.sql',
    '../supabase/migrations/20261130225000_vocabulary_xp_mission_achievements.sql',
    '../supabase/migrations/20261130230000_vocabulary_xp_individual_wallet.sql',
    '../supabase/migrations/20261130231000_vocabulary_xp_individual_audit.sql',
    '../supabase/migrations/20261130232000_vocabulary_xp_mastery_entitlements.sql',
    '../tests/db/vocabulary-xp-opening-eligibility.scenario.sql',
    '../supabase/migrations/20261130233000_vocabulary_xp_cohort_entitlements.sql',
    '../supabase/migrations/20261130234000_vocabulary_xp_legacy_candidates.sql',
    '../supabase/migrations/20261130235000_vocabulary_xp_student_activity.sql',
    '../tests/db/vocabulary-xp-mastery-entitlements.scenario.sql'
  ];
const scenario = await Promise.all(files.map(file => readFile(new URL(file, import.meta.url), 'utf8')));
if (process.argv.includes('--sql')) {
  console.log([setup, ...scenario].join('\n'));
} else {
  const db = new PGlite();
  try {
    for (const sql of [setup, ...scenario]) await db.exec(sql);
    console.log('XP ledger identity, opening balance, wallet fencing, atomic rollback and role isolation checks passed');
  } finally {
    await db.close();
  }
}
