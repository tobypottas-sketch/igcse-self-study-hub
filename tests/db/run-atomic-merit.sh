#!/usr/bin/env bash
# Disposable PostgreSQL only. No Supabase credentials or student data.
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="vocab_atomic_merit_$$"
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
"${PSQL[@]}" -f tests/merit-snapshot-db-fixture.sql
"${PSQL[@]}" -f tests/db/atomic-merit.fixture.sql
"${PSQL[@]}" -f supabase/migrations/20261129055059_merit_catalogue_snapshot_storage.sql
"${PSQL[@]}" -f supabase/migrations/20261129218000_vocabulary_atomic_merit_confirm.sql
"${PSQL[@]}" -f supabase/migrations/20261129219000_vocabulary_merit_fast_scoped_inputs.sql
"${PSQL[@]}" -f supabase/migrations/20261129221000_vocabulary_atomic_merit_batch.sql
"${PSQL[@]}" -f supabase/migrations/20261130100000_vocabulary_atomic_merit_shared_catalogue.sql
"${PSQL[@]}" -f supabase/migrations/20261201100000_vocabulary_atomic_merit_compact_inputs.sql
"${PSQL[@]}" -f tests/db/atomic-merit-batch.scenario.sql
"${PSQL[@]}" -f tests/db/atomic-merit-shared-catalogue.scenario.sql
"${PSQL[@]}" -f tests/db/atomic-merit-read.scenario.sql
bash tests/db/atomic-merit-concurrency.sh "$DB"
"${PSQL[@]}" -f tests/db/atomic-merit.scenario.sql

# Verify the staging interval and deliberate grant cutover in the throwaway database.
"${PSQL[@]}" -c "grant insert on public.vocabulary_merit_awards to authenticated;"
"${PSQL[@]}" -f supabase/operations/vocabulary-atomic-merit-cutover.sql
"${PSQL[@]}" -c "do \$\$ begin if has_table_privilege('authenticated','public.vocabulary_merit_awards','insert') then raise exception 'Legacy browser INSERT still enabled'; end if; end \$\$;"
