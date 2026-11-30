#!/usr/bin/env bash
# Runs two ACTUAL concurrent PostgreSQL sessions against the already-created
# disposable scenario DB. Only use with tests/db/run-adaptive-scenarios.sh.
set -euo pipefail
DB="${1:?Throwaway DB argument required}"
STUDENT='12121212-1212-4212-8212-121212121212'
FIRST="$(mktemp)" SECOND="$(mktemp)"
trap 'rm -f "$FIRST" "$SECOND"' EXIT

# Process A holds the student issuance lock for one second so Process B
# necessarily overlaps, rather than exercising merely sequential calls.
(
 psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" > "$FIRST" <<SQL
begin;
select set_config('request.jwt.claim.role','service_role',true);
select pg_advisory_xact_lock(hashtextextended('vocabulary_mission_start:$STUDENT',0));
select pg_sleep(1);
select public.issue_vocabulary_adaptive_challenge(
 '$STUDENT'::uuid,'context',1,public.test_adaptive_concurrent_material())->>'challenge_id';
commit;
SQL
) &
a=$!
sleep 0.15
(
 psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" > "$SECOND" <<SQL
begin;
select set_config('request.jwt.claim.role','service_role',true);
select public.issue_vocabulary_adaptive_challenge(
 '$STUDENT'::uuid,'context',1,public.test_adaptive_concurrent_material())->>'challenge_id';
commit;
SQL
) &
b=$!
wait "$a"
wait "$b"
id_a="$(grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' "$FIRST" | tail -1 || true)"
id_b="$(grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' "$SECOND" | tail -1 || true)"
if [[ -z "$id_a" || "$id_a" != "$id_b" ]]; then
 echo 'Concurrent starts issued different identities' >&2; echo 'First response:' >&2; cat "$FIRST" >&2; echo 'Second response:' >&2; cat "$SECOND" >&2; exit 1
fi
count="$(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" -c "
 select count(*) from public.vocabulary_adaptive_challenges
 where student_id='$STUDENT' and pathway_id='context' and set_number=1;")"
[[ "$count" == '1' ]] || { echo "Expected one persisted challenge; found $count" >&2; exit 1; }
echo 'PASS: simultaneous student starts resume exactly one persisted challenge identity'

# Two tabs can send two different attempt IDs for the SAME assigned question.
# Both writes commit, but this cannot qualify first-response mastery.
attempt_sql() {
local attempt_id="$1"
cat <<SQL
begin;
select set_config('request.jwt.claim.role','service_role',true);
select public.commit_vocabulary_attempt(jsonb_build_object(
 'student_id','$STUDENT'::uuid,'attempt_id','$attempt_id'::uuid,
 'update_mastery',false,'app_key','vocabulary_paraphrase',
 'event_type','question_attempt','activity_id','concurrent-proof',
 'score',1,'max_score',1,
 'metadata',jsonb_build_object('unit_number',4,'occurrence_id',a.occurrence_id,
  'question_type',a.question_family,'outcome','correct',
  'attempt_number',1,'support_level','none','retry_used',false,
  'adaptive_challenge_id',a.challenge_id,
  'adaptive_question_id',a.question_id,
  'adaptive_content_source',a.content_source,
  'adaptive_content_id',a.context_id,
   'adaptive_answer_digest',repeat('e',64))))
from public.vocabulary_adaptive_assignments a
where a.challenge_id='$id_a'::uuid and a.stage='recall' and a.position=1;
commit;
SQL
}
attempt_sql '21212121-2121-4212-8212-212121212121' | psql -X -q -v ON_ERROR_STOP=1 -d "$DB" > "$FIRST" &
c=$!
attempt_sql '31313131-3131-4313-8313-313131313131' | psql -X -q -v ON_ERROR_STOP=1 -d "$DB" > "$SECOND" &
d=$!
wait "$c"; wait "$d"
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" <<SQL
do \$\$
declare n integer; j jsonb;
begin
 select count(*) into n from public.vocabulary_adaptive_attempts
 where challenge_id='$id_a'::uuid;
 assert n=2, 'Two concurrent distinct attempts must be preserved';
 perform set_config('request.jwt.claim.role','service_role',true);
 j:=public.settle_vocabulary_adaptive_challenge('$STUDENT'::uuid,'$id_a'::uuid,'recall');
 assert j->>'status'='supported', 'Duplicate question evidence must force supported route';
 j:=public.settle_vocabulary_adaptive_challenge('$STUDENT'::uuid,'$id_a'::uuid,'recall');
 assert j->>'duplicate'='true', 'Settlement must be idempotent';
end \$\$;
SQL
echo 'PASS: parallel duplicate target submissions remain recorded and never accelerate'
