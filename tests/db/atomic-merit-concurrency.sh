#!/usr/bin/env bash
# Synthetic two-session lock contention test; disposable PostgreSQL only.
set -euo pipefail
DB="$1"
STUDENT='00000000-0000-0000-0000-000000000003'
ACTOR='00000000-0000-0000-0000-000000000001'
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
PROOF="$(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" -c \
 "set request.jwt.claim.role='service_role';select public.vocabulary_atomic_merit_inputs('$ACTOR'::uuid,'$STUDENT'::uuid)->>'proof';" | grep -E '^[0-9a-f]{64}$' | tail -1)"
[[ -n "$PROOF" ]] || { echo 'Missing proof' >&2; exit 1; }
(
 psql -X -q -v ON_ERROR_STOP=1 -d "$DB" <<SQL >/dev/null
begin;
lock table public.vocabulary_missions in row exclusive mode;
select pg_sleep(2);
commit;
SQL
) &
holder=$!
sleep 0.35
start="$(date +%s%3N)"
set +e
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" >"$OUT" 2>&1 <<SQL
set request.jwt.claim.role='service_role';
select public.vocabulary_atomic_merit_confirm(
 '$ACTOR'::uuid,'$STUDENT'::uuid,1,'$PROOF');
SQL
status=$?
set -e
elapsed="$(( $(date +%s%3N) - start ))"
wait "$holder"
if [[ "$status" -eq 0 ]] || ! grep -q 'could not obtain lock on relation' "$OUT"; then
 echo 'Contention must fail closed without an award' >&2; cat "$OUT" >&2; exit 1
fi
if [[ "$elapsed" -ge 1600 ]]; then
 echo "Merit confirmation waited too long behind active learning: $elapsed ms" >&2; exit 1
fi
count="$(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" -c \
 "select count(*) from public.vocabulary_merit_awards where student_id='$STUDENT';")"
[[ "$count" == 0 ]] || { echo 'Contended award wrote a merit' >&2; exit 1; }
echo "PASS: active learning write blocks merit confirmation immediately ($elapsed ms), without permanent award"
