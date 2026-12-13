#!/usr/bin/env bash
# Disposable fixture only: run after retention-candidate.scenario.sql.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
student=00000000-0000-4000-8000-000000000003
psql -X -v ON_ERROR_STOP=1 <<SQL
insert into public.profiles values('$student','student',true);
insert into public.student_class_memberships values('$student','$student',null);
insert into private.vocabulary_retention_pilot values('$student',true);
insert into public.vocabulary_unit_occurrences
select 'race-'||i,'v','s',true,'live' from generate_series(1,20) i;
insert into private.vocabulary_retention_state(student_id,occurrence_id,due_at,last_exposure_at,seed_attempt_id,seed_source)
select '$student','race-'||i,'2020-01-02','2020-01-01',gen_random_uuid(),'historical' from generate_series(1,20) i;
SQL
# Hold the student's allocation row while independent connections start;
# releasing it makes all requests compete for the same ten slots.
psql -X -v ON_ERROR_STOP=1 -c "begin; select 1 from private.vocabulary_retention_pilot where student_id='$student' for update; select pg_sleep(2); commit;" > "$tmp/lock" &
lock=$!
pids=()
for i in $(seq 1 20); do
  psql -X -At -v ON_ERROR_STOP=1 -c "select public.retention_issue('$student','race-$i','2020-01-02',repeat('a',64),1,'Able to continue without exhausting resources.','sustainable')" > "$tmp/issue-$i" &
  pids+=("$!")
done
wait "$lock"
for p in "${pids[@]}"; do wait "$p"; done
count=$(psql -X -At -c "select count(*) from private.vocabulary_retention_daily_slots where student_id='$student'")
[[ "$count" = 10 ]]
review=$(psql -X -At -c "select review_id from private.vocabulary_retention_assignments where student_id='$student' order by review_id limit 1")
attempt=00000000-0000-4000-8000-000000000010
settle="select public.retention_settle('$student','$review','$attempt','digest',repeat('a',64),1,true,true,true)"
psql -X -At -v ON_ERROR_STOP=1 -c "$settle" > "$tmp/replay1" &
a=$!
psql -X -At -v ON_ERROR_STOP=1 -c "$settle" > "$tmp/replay2" &
b=$!
wait "$a"; wait "$b"
cmp "$tmp/replay1" "$tmp/replay2"
[[ "$(psql -X -At -c "select count(*) from private.vocabulary_retention_evidence where review_id='$review'")" = 1 ]]
review=$(psql -X -At -c "select a.review_id from private.vocabulary_retention_assignments a left join private.vocabulary_retention_evidence e using(review_id) where a.student_id='$student' and e.review_id is null limit 1")
psql -X -At -v ON_ERROR_STOP=1 -c "select public.retention_settle('$student','$review',gen_random_uuid(),'one',repeat('a',64),1,true,true,true)" > "$tmp/conflict1" 2>&1 &
a=$!
psql -X -At -v ON_ERROR_STOP=1 -c "select public.retention_settle('$student','$review',gen_random_uuid(),'two',repeat('a',64),1,false,true,true)" > "$tmp/conflict2" 2>&1 &
b=$!
ra=0; rb=0
wait "$a" || ra=$?
wait "$b" || rb=$?
[[ ( "$ra" = 0 && "$rb" != 0 ) || ( "$ra" != 0 && "$rb" = 0 ) ]]
grep -q REVIEW_ALREADY_SETTLED "$tmp"/conflict*
[[ "$(psql -X -At -c "select count(*) from private.vocabulary_retention_evidence where review_id='$review'")" = 1 ]]
echo 'Concurrent allocation, identical replay, conflicting replay passed'
# Hold an ordinary-practice transaction open after its trigger updates exposure.
# Settlement must block on the same student and observe the committed timestamp.
review=$(psql -X -At -c "select a.review_id from private.vocabulary_retention_assignments a left join private.vocabulary_retention_evidence e using(review_id) where a.student_id='$student' and e.review_id is null limit 1")
psql -X -At -v ON_ERROR_STOP=1 -c "begin; insert into public.activity_events values(gen_random_uuid(),'$student','vocabulary_paraphrase','question_attempt','2020-01-01 12:00+00','{\"occurrence_id\":\"race-1\",\"target_id\":\"v\"}'); select pg_sleep(2); commit;" > "$tmp/exposure" &
a=$!
# Wait for PostgreSQL to report the open transaction sleeping, rather than
# guessing from shell scheduling.
for i in $(seq 1 100); do
  [[ "$(psql -X -At -c "select count(*) from pg_stat_activity where wait_event='PgSleep' and query like 'begin; insert into public.activity_events%'")" = 1 ]] && break
  sleep .05
done
psql -X -At -v ON_ERROR_STOP=1 -c "select public.retention_settle('$student','$review',gen_random_uuid(),'exposure',repeat('a',64),1,true,true,true)" > "$tmp/exposure-settle" &
b=$!
wait "$a"; wait "$b"
[[ "$(psql -X -At -c "select count(*) from private.vocabulary_retention_evidence where review_id='$review' and prior_exposure_at='2020-01-01 12:00+00'")" = 1 ]]
echo 'Concurrent ordinary exposure and review settlement passed'
