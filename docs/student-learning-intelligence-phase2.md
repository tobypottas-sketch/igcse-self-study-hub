# Individual Student Learning Intelligence — Phase 2

## Status (9 December 2026)
Feature branch only, PR #894. **Not deployed and not merge-ready until the migration is validated in a disposable zero-cost local test database, authorised-role integration tests pass and browser QA is complete.** No production schema or data writes have been performed.

## Live recording audit (read-only)
- 32,649 total activity_events across multiple app areas.
- 20,241 standard Vocabulary Builder question_attempt events, each with score/max_score and a distinct attempt_id.
- All 20,241 standard attempts include occurrence_id and unit_number in metadata; 19,920 have pathway_id; 19,599 have mission_id.
- 15,750 standard attempts are labelled attempt_number=1.
- 14,169 standard attempts have support_level=none and 6,072 support_level=light. **Light support is a presented scaffold, not verified help usage**; the SQL leaves assistance unknown rather than marking it assisted.
- One row in vocabulary_adaptive_attempts, with correctness and assistance recorded; its attempt_id also appears in activity_events. Deduplication is essential.
- Typical standard correctness uses (score,max_score,outcome) = (1,1,correct) or (0,1,try_again). Unknown and conflicting combinations are excluded from accuracy denominators.
- Full histories of independent mastery snapshots do not establish historical mastery growth. A mastery-growth curve must not be fabricated.
- Active-time events have no reliable unit/pathway metadata; estimated time is only reported for unfiltered Vocabulary Builder practice.

## SQL query plan audit
A read-only EXPLAIN (ANALYZE, FORMAT JSON) of the student-scoped reporting SELECT (not an installed function), against a representative 31-day student with 1,788 scored attempts, returned ~98.8 ms execution time after adding on-demand detailed history. Earlier evolving query versions measured 133.6 ms, 88.6 ms, and 309.3 ms. These **are different query revisions and are not before/after website load measurements**. Existing activity_events_user_time_idx was used in the initial index-plan review. No new indexes were added.

## Accuracy, security and limitations
- The new function requires a live active staff profile and an active student with an authorised class membership. Teachers need matching teacher_classes membership, administrators follow existing broad access, and unauthenticated/student requests are denied.
- History uses only retained target word, event type, time, assistance, correctness and mission outcome. It never returns question content, original responses or answer keys. Adaptive response fingerprints are not exposed.
- Period bounds are validated and limited to 366 days; page size 1–50, offset 0–5000.
- Standard attempt_id is deduplicated. Adaptive attempts already represented by a standard event are excluded.
- Current period and previous equivalent period are compared only where both have sufficient **standard** practice evidence.
- Trouble spots need >=3 known scored attempts and >=2 errors. Two later independent successes from distinct missions are required before dismissing recurring trouble; one success is labelled improving.
- Trouble-spot output is capped to 50; homework rows are capped to the 250 most recent visible records.
- Deleted homework is unavailable by design. Cancelled homework is excluded from active assignment counts; archived homework uses the canonical progress cut-off.
- Homework uses private.homework_vocabulary_progress, the same recording contract as homework_read; no merit, XP, mastery, assignment-completion or reward writes are introduced.
- Historical practice time is an estimate from active_time rather than a stopwatch or a Cambridge assessment.
- There is no question-bank or answer-key API access.

## Deployment (do not run prematurely)
1. Run regression tests and user-role tests on a local PostgreSQL/Supabase instance with fixture data; do not create billable Supabase development branches.
2. Take a database backup or verify point-in-time recovery before migration deployment.
3. Apply supabase/migrations/20261209160000_student_learning_intelligence.sql **before** publishing the website. The current application gracefully shows unavailable analytics if the function is missing.
4. Verify function execute privilege only for authenticated, and test unauthenticated, student, assigned/unassigned teacher and scoped administrator tokens.
5. Publish the GitHub Pages assets, with cache-busted index references; verify student switching, summary, trends, history and homework linking at all screen sizes.
6. Rollback: first revert the frontend commit/Pages deployment; once requests stop, `revoke execute on function public.student_learning_intelligence(uuid,timestamptz,timestamptz,integer,text,integer,integer,boolean) from authenticated;` then `drop function if exists public.student_learning_intelligence(uuid,timestamptz,timestamptz,integer,text,integer,integer,boolean);`. This function is additive and writes no data.

## Remaining release gates
- Authenticated function execution in a non-production database (the SELECT was parsed and executed read-only on production, but the function has not been created).
- Role- and class-scoped integration tests; especially student access and transferred/archived students.
- Desktop/tablet/mobile authenticated screenshots and browser interaction/performance measurements.
- Before/after **end-to-end** cold/warm profile loading and Class Overview benchmarks.
- All PR CI checks green.
