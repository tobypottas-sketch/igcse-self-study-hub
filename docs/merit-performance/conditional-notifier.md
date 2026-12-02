# Conditional merit notifications

## Production evidence

The 2 December 2026 logs show 21 PostgreSQL statement timeouts between 08:50
and 09:01 Shanghai time. The API logs show ten HTTP 500 responses for merit
reads and three for attempt commits during that interval. The workloads
overlapped. PostgreSQL cancellation contexts attributed 12 timeouts to the
full merit RPC, including eight while returning the scoped JSON. Two attempt
cancellations occurred during the unit mastery upsert. Other cancellations
included mission start, mission settlement and a diagnostic write. Successful
attempts came from one or two classes per minute, with up to seven distinct
learners per minute visible in committed events. The attempt Edge Function's
successful request P95 rose from 1.3 seconds at 08:45 to 51.4 seconds at 08:55
and returned to 1.5 seconds at 09:05. The current catalogue snapshot was
generated on 29 November. Both mastery tables recorded autovacuum at 08:54 and autoanalyze
at 09:01. A later activity snapshot showed zero blockers and zero idle
transactions. The logs and cumulative query statistics cannot attribute the
spikes to autovacuum, locks, pool pressure or another shared resource. Historical
CPU, memory, disk and connection-pool saturation metrics were unavailable.

Refreshed cumulative statistics still showed 10,050 attempt commits at
30.7 ms mean and 7,684.8 ms maximum, and 495 merit reads at 489.7 ms mean and
7,766.6 ms maximum. These are the existing production figures. They are
separate from the isolated comparisons below.

## Behavior and permissions

The conditional RPC checks the caller and derives an RLS-filtered roster on
every request. It uses one PostgreSQL statement snapshot for the scope,
catalogue, learner evidence revisions and full read. Unchanged requests return
a revision and no learner evidence. When scope changes, the browser clears
retained student and report data before requesting a replacement. The original
read and merit calculation remain authoritative for full snapshots, and the
legacy stale-catalogue fallback still applies. Confirmation forces a full
reconciliation. The browser holds revisions only in memory for its current
account and ignores responses from old generations.

Missions, contextual mastery and awards update a revision within their existing
transaction. The revision key is per learner and source. Mastery updates that
leave the relevant fields identical skip the trigger body. Administrative
truncations rotate a separate marker. Adaptive evidence, roster and class
thresholds are checked directly. Catalogue readiness and coverage are checked
even when the learner revisions match. The new read is security invoker.
The private trigger function receives no API grants. Revision RLS uses the
existing teacher scope helper and also requires an active, unlocked staff
profile. Attempt IDs, compare-and-commit, mission settlement, XP and merit
award rules use their existing implementations.

## Isolated measurements

The local run used native PostgreSQL with the repository migrations, the
existing disposable wallet prerequisites, a minimal Auth schema, Unit 4
catalogue data with canonical coverage, and synthetic actors. Three teacher sessions polled alongside
each student cohort. The baseline ran the existing read with the candidate's
mastery update trigger disabled. The candidate ran with the trigger enabled.
Both ran 120 polls per cohort and wrote 12 attempts per learner. The benchmark
measures database round trips on loopback and excludes Edge Function latency
and production pool and network effects.

| Concurrent students | Unchanged P95 | Full read P95 before → after | Attempt P95 before → after | Full reads before → after |
| --- | ---: | ---: | ---: | ---: |
| 13 | 13.93 ms | 83.78 → 80.70 ms | 16.92 → 8.27 ms | 120 → 65 |
| 20 | 7.52 ms | 67.15 → 66.86 ms | 9.07 → 5.86 ms | 120 → 73 |
| 40 | 9.63 ms | 64.21 → 59.64 ms | 13.33 → 9.21 ms | 120 → 78 |

There were zero statement timeouts across 2,472 measured RPC round trips.
Both runs persisted every attempt, with 876 writes per implementation. The
harness replayed the same attempt IDs after simulated ambiguous responses
and verified idempotency. Median unchanged response size was 164 bytes, versus
approximately 214 KB for the full snapshot. A warm authenticated
`EXPLAIN (ANALYZE, BUFFERS)` after the load run measured 13,623 shared-buffer
hits for the original full read, 954 for an unchanged check and 14,577 for
the conditional full read. In this run, unchanged checks cut full reads by
40%. Full reads add scope and revision checks. Individual
latency results vary with scheduling and cache conditions. The harness prints
P50, P95, P99, maximum, timeout rate, request counts and payload sizes.

Scoped payload comparisons use exact equality against the old RPC, including
after corrections, award changes, class transfers and catalogue invalidation.
The isolated workflow also runs the authenticated adaptive, interrupted
submission, XP, batch award and Battle Mode journey. Review the exact head's
CI results before approval.

## Release and rollback

1. After owner approval, apply the migration with the normal migration runner
   during a quiet period. The migration acquires short DDL locks and rolls back
   atomically if it cannot obtain them within its lock timeout.
2. Verify the new function using an authorised synthetic staff context and
   confirm the unchanged response on a second read. Existing browsers continue
   to use the original RPC. Merge and publish the front end after the backend
   check. Compare post-release failure counts and latency against a comparable
   lesson window, including lock waits, autovacuum, API 500s and Edge timing.
3. To roll back, restore the previous browser release or remove the new RPC.
   A missing conditional RPC makes new browsers use the original read. For
   backend rollback, run the following in a transaction with a short lock
   timeout through a version-controlled compensating migration.

```sql
begin;
set local lock_timeout = '500ms';
drop function public.read_conditional_merit_inputs(boolean,text);
drop trigger merit_notification_mastery_insert_delete on public.vocabulary_unit_mastery;
drop trigger merit_notification_mastery_update on public.vocabulary_unit_mastery;
drop trigger merit_notification_missions on public.vocabulary_missions;
drop trigger merit_notification_awards on public.vocabulary_merit_awards;
drop trigger merit_notification_truncate on public.vocabulary_unit_mastery;
drop trigger merit_notification_truncate on public.vocabulary_missions;
drop trigger merit_notification_truncate on public.vocabulary_merit_awards;
drop function private.bump_merit_notification_revision();
drop table private.merit_notification_revisions;
notify pgrst, 'reload schema';
commit;
```

Relevant mastery updates add a small same-learner write. Two attempts for the
same learner on different words can contend on that learner's revision. A
failed or repeated student transaction preserves the previous committed
revision. The observed production spike did not recur in the isolated baseline,
so the benchmark shows reduced merit load and preserves submission integrity
without establishing that this change eliminates the production spikes.
