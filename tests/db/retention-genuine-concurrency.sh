#!/usr/bin/env bash
set -euo pipefail
# Only the isolated fixture database is permitted.
[[ "${PGDATABASE:-}" == retention_genuine ]]
actor=00000000-0000-4000-8000-000000000012
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
for n in $(seq 1 12); do
 psql -X -At -v ON_ERROR_STOP=1 -c "set role service_role;select public.retention_genuine_queue('$actor');" > "$tmp/$n" &
done
wait
for n in $(seq 2 12); do cmp "$tmp/1" "$tmp/$n"; done
count=$(psql -X -At -c "select count(*) from private.retention_genuine_reviews where student_id='$actor'")
[[ "$count" == 10 ]]
echo '12 concurrent allocation requests: identical queue, exactly ten rows'
# Browser journey follows and settles a fresh first response.
