#!/usr/bin/env bash
# V3.2b synthetic migration and transaction integration tests.
# Requires local Postgres 17 and psql/createdb/dropdb. NEVER runs on Supabase.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="vocab_adaptive_scenarios_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
"${PSQL[@]}" -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if; end \$\$;"
"${PSQL[@]}" -f tests/db/local-postgres-stubs.sql
"${PSQL[@]}" -c "create or replace function private.activity_metadata_is_safe(value jsonb) returns boolean language sql immutable as \$\$ select true \$\$;"
for migration in \
  20261023120000_vocabulary_missions \
  20261024120000_vocabulary_mission_identity \
  20261024140000_vocabulary_mission_enforcement \
  20261024160000_vocabulary_pathway_sets \
  20261024170000_vocabulary_set_membership \
  20261029125353_vocabulary_mission_settlement_response; do
  "${PSQL[@]}" -f "supabase/migrations/$migration.sql"
done
"${PSQL[@]}" -f tests/db/set-members.synthetic.sql
"${PSQL[@]}" -f tests/db/adaptive-postgres-stubs.sql
for migration in \
  20261129210000_vocabulary_adaptive_guarded_foundation \
  20261129211000_vocabulary_adaptive_atomic_runtime \
  20261129212000_vocabulary_adaptive_disable_and_content_guard \
  20261129213000_vocabulary_adaptive_mixed_route_progression \
  20261129214000_vocabulary_adaptive_stage_bound_settlement \
  20261129215000_vocabulary_adaptive_commit_integrity \
  20261129216000_vocabulary_adaptive_safe_content_fallback \
  20261129217000_vocabulary_adaptive_assistance_integrity \
  20261129220000_vocabulary_adaptive_pilot_enrollment \
  20261130110000_vocabulary_adaptive_account_deletion; do
  "${PSQL[@]}" -f "supabase/migrations/$migration.sql"
done
"${PSQL[@]}" -f tests/db/adaptive-v3-2b.scenario.sql
"${PSQL[@]}" -f tests/db/adaptive-account-deletion.scenario.sql

"${PSQL[@]}" -f tests/db/adaptive-concurrency.setup.sql
bash tests/db/adaptive-concurrency.sh "$DB"
