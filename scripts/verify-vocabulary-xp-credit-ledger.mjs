import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.profiles (id uuid primary key);
  `);
  for (const file of [
    '../supabase/migrations/20261130203000_vocabulary_adaptive_xp_credit_ledger.sql',
    '../tests/db/vocabulary-xp-credit-ledger.scenario.sql'
  ]) {
    await db.exec(await readFile(new URL(file, import.meta.url), 'utf8'));
  }
  console.log('XP ledger identity, atomic rollback and role isolation checks passed');
} finally {
  await db.close();
}
