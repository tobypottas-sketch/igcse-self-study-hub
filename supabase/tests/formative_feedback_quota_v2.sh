#!/usr/bin/env bash
# Isolated CI PostgreSQL only. Never connect to a hosted/student database.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres
: "${PGPASSWORD:?Disposable CI database password required}"
DB="formative_p0_${RANDOM}_$$"
TMP=$(mktemp -d)
trap 'dropdb --if-exists "$DB" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
createdb "$DB"
SQL=(psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$DB")
"${SQL[@]}" <<'SQL'
do $$begin create role anon nologin;exception when duplicate_object then null;end$$;
do $$begin create role authenticated nologin;exception when duplicate_object then null;end$$;
create schema private;
create table public.profiles(id uuid primary key,role text,active boolean,must_change_password boolean);
insert into public.profiles select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'student',true,false from generate_series(1,30)n;
SQL
"${SQL[@]}" -f supabase/migrations/20261107150000_student_feedback_quota.sql
"${SQL[@]}" -f supabase/migrations/20261231050411_formative_feedback_quota_v2.sql
"${SQL[@]}" -f supabase/migrations/20261231050951_formative_feedback_temporary_capacity.sql
secret=$(printf '%064d' 1)
"${SQL[@]}" -c "insert into private.feedback_worker_secret(hash) values(sha256(convert_to('$secret','UTF8'))); update private.feedback_settings set mode='on',gap_seconds=0,formative_neuron_limit=600,formative_request_limit=30"
uid(){ printf '00000000-0000-4000-8000-%012d' "$1"; }
begin(){ "${SQL[@]}" -c "set role anon;select public.begin_student_feedback_v2('$secret','$(uid "$1")',150)"; }
fin(){ "${SQL[@]}" -c "set role anon;select public.finish_student_feedback_v2('$secret','$(uid "$1")','$2',$3,$4)"; }
field(){ python3 -c "import sys,json; print(json.load(sys.stdin)['$1'])"; }
check(){ if [[ "$2" != "$3" ]]; then echo "FAIL $1: got $2 expected $3";exit 1; fi; echo "PASS $1"; }
for i in $(seq 1 30); do (begin "$i" >"$TMP/$i") & done; wait
check '30 independent concurrent calls: exactly four reservations under 600 neurons' "$(grep -l '"allowed": true' "$TMP"/* | wc -l | xargs)" 4
check 'global atomic budget reaches exactly 600' "$("${SQL[@]}" -c 'select neurons from private.feedback_formative_budget')" 600
check 'remaining 26 receive temporary global_busy' "$(grep -l 'global_busy' "$TMP"/* | wc -l | xargs)" 26
for i in $(seq 1 30); do if grep -q '"allowed": true' "$TMP/$i"; then fin "$i" "$(field ticket <"$TMP/$i")" true 37 >/dev/null; fi; done
check 'refunds preserve attempts and settle measured usage' "$("${SQL[@]}" -c 'select neurons||chr(58)||attempts from private.feedback_formative_budget')" 148:4
"${SQL[@]}" -c 'truncate private.feedback_quota_usage,private.feedback_formative_budget'
for i in $(seq 1 12); do (begin 1 >"$TMP/dup$i") & done; wait
check '12 simultaneous calls by one student: exactly one reservation' "$(grep -l '"allowed": true' "$TMP"/dup*|wc -l|xargs)" 1
check '11 duplicate busy responses' "$(grep -l 'busy' "$TMP"/dup*|wc -l|xargs)" 11
check 'single reservation charged' "$("${SQL[@]}" -c 'select neurons from private.feedback_formative_budget')" 150
ticket=$(grep -l '"allowed": true' "$TMP"/dup* | xargs cat | field ticket)
fin 1 "$ticket" true null >/dev/null
check 'unknown failure retains reserve' "$("${SQL[@]}" -c 'select neurons||chr(58)||attempts from private.feedback_formative_budget')" 150:1
fin 1 "$ticket" true 0 >/dev/null
check 'repeated finalisation cannot alter counters' "$("${SQL[@]}" -c 'select neurons||chr(58)||attempts from private.feedback_formative_budget')" 150:1
"${SQL[@]}" -c 'truncate private.feedback_quota_usage,private.feedback_formative_budget; update private.feedback_settings set formative_request_limit=1'
a=$(begin 1); fin 1 "$(field ticket <<<"$a")" true 20 >/dev/null
check 'permanent attempt exhaustion is daily global_limit' "$(begin 2 | field reason)" global_limit
echo 'All true multi-session quota tests passed'
