# Vocabulary Builder V3.2c — Integration and release gate

## Scope and status

**Pilot remains OFF.** This branch is non-production, PR #767 draft and not to be merged or deployed without a separate release authorisation. Unit 4 Meaning and Context only; existing unlocked Set sequences and school authentication must not be changed. Standard learners retain all historical pathway evidence.

## Canonical outcomes

Use `src/vocabulary/completion-classification.js` to distinguish:
- Standard Maintain: recorded completion of the historical route, not proof of independent unassisted first-response mastery. Do not infer five actual mission rows.
- Verified accelerated: server-issued challenge, ten first-response typed Recall and ten distinct Mastery questions, committed through the authoritative attempt path, current membership and material still valid, no assistance, exactly-once settlement. It is mastery of the Set, **not completion of skipped stages**.
- Supported: the student must use standard learning; attempt evidence remains.
- Active: resume existing committed attempts; no restart or credit for unanswered questions.
- Expired or disabled: return to standard learning without discarding previous attempt evidence.
- Incomplete: no qualifying Set completion.

For homework/assignment interpretation, a Set-completion objective may accept an equivalent verified accelerated Set; an independent mastery objective only accepts verified evidence; any assignment requiring an actual named activity/mission or standard stage requires the corresponding **real** activity record. No synthetic activity events, mission IDs, stage clears or time estimates may be written. This repository has no independent published homework assignment storage/integration surface, so the pure equivalence contract is not proof of integration into external Teams/homework providers.

## Enforcement and trust boundaries

- Service-role-only adaptive issue, settle, assistance and content-invalid fallback RPCs; browser authenticates as student through Edge Functions.
- Authorization and immutable assignment checks remain on the server.
- Repeated attempt IDs must identify the originally committed question, content, outcome, assistance and server-generated hash of typed answer; identical retries return the original commit's duplicate result.
- Explicit Recall/Mastery settlement stage prevents a delayed Recall request from processing Mastery.
- Permanent server assistance flag disqualifies accelerated completion and enables supported fallback.
- Immutable assignment source and fingerprint are rechecked before settlement. Retired/changed content releases the challenge and keeps real attempt evidence.
- RLS invoker view provides scoped verified completion records; no client write permission is added.
- Resume exposes committed attempts, unanswered assigned question IDs and next action; no extra request per question.
- Completion and award evidence must never be inferred from UI status or client-only flags. The app cannot reliably detect off-device assistance.

## Merits, XP and economic choices

Verified accelerated mastery participates in Set/pathway mastery coverage and existing pathway-mastery merit/XP eligibility; actual missions and stage-clear counts remain factual. Previously awarded merit high-water marks and wallet purchase balances remain unchanged. Wallet synchronisation uses the existing absolute idempotent total, not additive speculative grants.

**Policy gate:** Whether a successful adaptive Recall and Mastery challenge should each earn a *mission-equivalent* reward is not yet settled. Do not mint five fictitious mission rewards. This must be decided against established school economic policy before public activation. Until then actual stage/missions remain actual and the verified mastery bonus is the only proven equivalent.


### Exact current Set membership and XP consumers (branch implementation)

`src/vocabulary/adaptive-current-membership.js` implements a shared fail-closed comparison: Unit 4, approved Meaning/Context pathway, route version 1, correct Set number, ten distinct immutable snapshot targets and **exactly ten identical current published Set members** (order-independent). Missing, additional, retired and substituted words invalidate current accelerated *credit*; the immutable historical evidence is not deleted.

The comparison is now applied before adaptive evidence is passed into the student homepage/Unit progress model (`src/vocabulary/data.js`), teacher learning and merit inputs (`src/vocabulary/teacher-data.js`), the server wallet synchroniser, the per-student XP audit and the admin cohort XP audit. The Activity Checker also binds classification to expected Unit/pathway/Set and deduplicates verified Set totals. A failed membership query propagates rather than quietly assigning a positive mastery bonus.

The XP engine remains `computeXp` in `engagement-model.js`; the server callers do not accept client-supplied reward totals. Standard missions and stages remain actual, not fictitious accelerated missions. The existing wallet high-water and spend-preservation rules still apply. These branch changes need final-HEAD Node and Deno checks plus synthetic end-to-end proof before release; they do not resolve atomic merit award confirmation.

## PR #747 compatibility — mandatory before combining changes

PR #747 is a separate, unmerged `merit-review` Edge Function. Its `review.js` currently calls `buildMeritStatus` without `adaptiveCompletions`; therefore the future merge MUST:
1. Fetch RLS/authorization-scoped `vocabulary_verified_adaptive_evidence` for students in the current teacher's authorised roster (including immutable membership snapshots), and include it in BOTH the list and fresh award-confirmation inputs.
2. Recalculate eligibility at award time, not from a two-minute catalogue cache or a browser-supplied pending number.
3. Preserve existing merit high-water marks, deduplication, separate challenge/missions metrics, scoped teachers, DB lock safety and no real award during synthetic testing.
4. Re-run combined regression / concurrent award tests and measure lock interaction with real mission submissions before deployment.
Do **not** merge PR #747 to resolve this dependency. The existing legacy client award preflight is not itself an atomic server-side eligibility guarantee and remains a release gate.


## V3.2c incremental implementation record (30 November 2026)

The following changes are committed on the draft implementation branch only. They do not constitute approval to activate the pilot:

- The Unit-screen `progressSnapshot` now receives `state.dashboard.adaptiveCompletions`, matching the homepage and unit-readiness callers. `tests/vocabulary-adaptive-xp.test.js` asserts that all app snapshot calls retain adaptive inputs and verifies the derived XP model.
- Teacher read fallbacks for legacy merit-award and mission tables now accept only known missing-schema error codes (`PGRST205` / `42P01`). Permission, network and unexpected query failures propagate rather than masquerading as zero merits. Synthetic tests exercise these outcomes.
- The canonical `classifySetCompletion` helper now supports explicit expected Unit/pathway/Set identity. Evidence from another Set/pathway fails when the caller supplies the expected identity. This adds a defensive boundary; current consumers must supply the context, and authoritative server Set membership validation remains essential.
- All modified paths require current-HEAD CI verification; a green run on a prior commit is not final release evidence.

**Still blocked:** Production-safe activation of the new atomic merit candidate (hosted authentication, concurrency and lock-performance verification), combined PR #747 award-path compatibility, full isolated real-RPC learning journeys, and final-head regression verification. An external mission-equivalent reward decision remains outside the current conservative policy. Do not label V3.2c release-ready on the strength of prior-head CI.


## Atomic merit candidate — implementation versus release evidence

**Implemented on PR #767, not deployed:** `supabase/migrations/20261129218000_vocabulary_atomic_merit_confirm.sql` adds two service-role-restricted RPCs: `vocabulary_atomic_merit_inputs` and `vocabulary_atomic_merit_confirm`. The first returns a scoped, fresh database evidence set (actual missions, recorded stages, current curriculum/catalogue, verified challenge membership and existing awards) with a content proof. The second takes a per-student advisory transaction lock, obtains NOWAIT evidence locks, rechecks scope and the complete proof, and only then inserts a unique award above the existing high-water mark. An unchanged duplicate number is idempotent; a stale proof or changed enrolment is rejected. No browser-generated reward calculation is accepted.

`supabase/functions/vocabulary-merit-atomic/index.ts` authenticates the teacher, reads fresh authoritative inputs using a server credential, calls the existing `buildMeritStatus` with current-Set-validated accelerated evidence via `src/vocabulary/merit-atomic-evaluation.js`, checks every requested merit number against freshly pending eligibility, and requests the same-transaction confirmation. `src/vocabulary/merit-awards.js` no longer permits direct table upserts. `src/vocabulary/teacher-app.js` includes verified accelerated completions in the teacher merit display. On partial confirmation or changed eligibility, the client fails closed and refreshes instead of claiming success.

**Synthetic evidence:** `tests/vocabulary-atomic-merit.test.js` and `tests/vocabulary-merit-atomic-evaluation.test.js` check read/write boundaries, actual mission counting, invalid proof and changed membership. `tests/db/run-atomic-merit.sh` exercises the real candidate SQL functions against disposable PostgreSQL using `tests/db/atomic-merit.*.sql`, including stale mission evidence, out-of-class access, transfer after proof, high-water marks and idempotent replay. A previous QA run passed these isolated Node and SQL stages, but failed the subsequently repaired Deno cohort-audit type check. This is **not** hosted verification, and all final-head checks must still pass.

**Performance:** Read input is limited to the requested student but includes the live curriculum catalogue. No catalogue cache authorises permanent awards. Transactions use fail-fast per-student advisory locks and NOWAIT table locks. A disposable PostgreSQL two-session test held a mission-write transaction for two seconds; the contended merit confirmation failed closed in 41 ms, without writing an award (Actions run 46320099500). This demonstrates rejection of a pre-existing writer, not the maximum delay for a new classroom writer arriving after an award's table locks. Hosted teacher latency, peak-load contention and real submission coexistence remain release gates.

**PR #747:** The legacy `merit-review` endpoint must not remain an alternate award writer when these changes are released. Its stale-cache award eligibility and missing adaptive inputs require an explicit reconciliation/retirement plan. PR #747 remains untouched and unmerged. The new RPC names are separate; that does not alone establish compatibility.

**Deployment and rollback restrictions:** Stage the additive migration while the old teacher frontend remains active. Run the separate grant cutover only after the new teacher frontend and Edge route are verified. After separate release approval, validate the migration chain in a disposable environment, deploy and smoke-test the Edge endpoint, then publish the updated client in a coordinated change while keeping the pilot OFF. If the endpoint is unavailable, awards must fail closed without a browser INSERT fallback. Preserve all existing awards and wallet balances. Pilot rollback means disable the adaptive route first; it does not delete verified historical evidence or revoke awards. A coordinated rollback of the merit route would require separate authorisation and security review before restoring any direct insert capability.

**Economic policy boundary:** Until a separate explicit school policy decision, verified accelerated mastery contributes only the established pathway-mastery reward. Actual Recall/Mastery challenge responses are retained as evidence but not fabricated as five standard mission passes or rewarded as hypothetical mission equivalents.


## Cross-Set and changed-curriculum safety (branch implementation)

- The authoritative standard mission-start RPC validates exactly ten distinct published members and a contiguous published Set ladder. The final Set cannot spawn an unpublished Set.
- The final challenge-issue RPC override also checks that every preceding accelerated completion still matches the exact current ten-word membership. Historical evidence with retired targets cannot unlock subsequent accelerated Sets.
- If a previously verified Set has substituted targets, its immutable completion remains recorded while the changed Set can reopen as real standard learning. It must be re-demonstrated before current mastery counts.
- The disposable PostgreSQL adaptive scenarios verify final Set handling, incomplete prerequisites, changed-current-membership re-entry, and refusal of a stale accelerated prerequisite.
- Adaptive QA with migrations, marking, merit proof scenarios and Deno checks passed on commit 0745b242 (Actions run 46320895866). Any later commit requires final-HEAD checks.

## Non-production verification

Run all workflows on the final PR #767 head. In particular, `Vocabulary Adaptive V3.2b QA` exercises real disposable PostgreSQL migration and attempt-commit RPC scenarios, concurrent starts/attempts, isolated data tests, marking and Deno type-checking. Do not equate prior-head green workflows to final-head success. Also run teacher scoped access, merit equivalent calculation/integrated read, Rewards Shop wallet tests, Diagnostic exposure guard, Student Progress tests and Activity Checker.

A manual browser QA pass and an end-to-end live-auth synthetic pilot in an isolated Supabase project are still required before enabling the student-facing V3.2d interface. Preserve no-activation default.

## Production activation restrictions, rollback

Not authorised now: production migrations, Edge deployment, feature flag enablement, client publication, student progression record edits, wallet/merit mutations, PR merges. Any future rollout requires verified migration order, a disabled-by-default feature flag, backed-up configuration, observable eligibility and wallet parity, explicit teacher class scoping, and a documented disable-first rollback. Disabling the pilot must preserve verified completions and existing student progress while returning in-flight learners to supported standard learning; it must not revoke awarded merits or roll back historical XP purchases.

## Current-main integration and controlled pilot gates

This candidate integrates PR #767 onto the production baseline from #775. It includes the #773 paging error-code preservation needed by the adaptive reporting fallback. It excludes #772 and retains the #770 Meaning Quality Gate and #774 Classes logic. Previously versioned, unchanged browser dependencies keep their deployed keys. Changed Hub and Vocabulary graphs use `adaptive-v3-2c-v1`.

The service-managed enrollment table has no default rows. A later approved Unit 4 pilot requires an active student, explicit per-route enrollment and an enabled route flag. Restrict invitations to one agreed class, verify each synthetic or approved roster member before inserting their route enrollment, and keep both global flags disabled during deployment verification. Removing enrollment closes only that student's open challenge for that route. Turning a route off closes all its open challenges and leaves completed evidence and awards intact.

The designed best case is two ten-target challenge stages instead of five ten-question standard stages, a nominal 20 versus 50 questions per Set for a consistently successful learner. This is design arithmetic, not an observed classroom outcome. Compare prompts per completed Set and distinct-target coverage with matched standard learners. Track completion, supported fallback, interrupted-session recovery, settlements, report parity and duplicate awards. Require no evidence or reward integrity anomalies before expanding. Keep correct first typed responses on ten distinct targets in each stage as the qualifying gate.

Production release remains blocked pending the student-facing route and real-auth synthetic browser journey, review of merit writer deployment ordering and contention, and separate approval. The existing Hub browser app does not yet call the adaptive start/resume/settle endpoint. Deploying the experimental backend alone does not enable a usable pilot. Review the schema in timestamp order from 20261129210000 through 20261129220000 in an isolated project, verify Edge authentication and old/new client coexistence with the pilot off, then seek approval for coordinated backend and frontend publication. The atomic merit grant revocation must be coordinated with the updated teacher client. Emergency response starts with disabling route flags, then stopping recruitment or deleting enrollments, while retaining committed evidence, progress, XP and merits.

## Student client and #780 transition

The candidate now uses the Unit 4 Recommended route to start or resume an enrolled Meaning or Context challenge. The browser presents a typed prompt at a time, sends the issued challenge and question identity to the authoritative marking function and settles with the server after a completed stage or a non-qualifying answer. It keeps one submitted answer and its stable attempt ID on the device until acknowledged, reconciles against the server on reconnect, and returns to standard learning when the server directs that outcome. The unit view uses only current-membership-validated completion records to advance the visible Set. Tested synthetic controller outcomes and disposable SQL do not substitute for a browser journey with isolated Supabase Auth.

The Hub keeps #780's exact displayed entries, Clear and Clear all, duplicate-click protection, Clearing feedback and three-column presentation. The new client sends one Edge request. The authentication-bound Edge handler reads the full scoped batch, validates every selected number, and submits one transactional write that rechecks all proofs before inserting. A stale or denied selection must never partially confirm. Existing single-student callers retain their endpoint contract. Old browser writers still use their separately granted production path until the explicitly authorised cutover. The separately controlled supabase/operations/vocabulary-atomic-merit-cutover.sql removes the grant only after the additive migration, Edge and frontend verification. During coexistence the legacy writer still provides its current RLS guarantees. New writes use fresh proofs. At cutover stale browsers must refresh rather than silently retry as legacy writers. Database-only verification does not establish the production contention or rollout envelope.

## Production initiation incident, 3 December 2026

At 08:15:59 and 08:22:34 China time, the production database logged
`Adaptive XP wallet transition required` immediately before the adaptive Edge
Function returned HTTP 200. The issue RPC's insert was rejected by the XP
opening-balance trigger. The deployed Edge Function classified all issue RPC
errors as `issuance_not_eligible`, which sent Recommended to standard Recognise.

The test account was enrolled in both pilot routes and had a legacy wallet
without a writer boundary or opening baseline. Both Set 1 standard mission
starts are now recorded. Each route had six enrollments and five durable wallet
openings when checked. The production material snapshot passed the deployed
builder for all four Sets in each pathway, with ten distinct live members,
ten mapped live items and 20 assignments per Set.

The fix distinguishes the wallet prerequisite and other technical issuance
failures from the RPC's explicit progression rejections. The client offers a
bounded reconnect and keeps the intended Set available. Duplicate Recommended
clicks no longer fall through to the standard route while an adaptive journey
owns the launch. The existing XP and mission-start guards still apply.

Release requires the Edge Function bundle with JWT verification enabled and
the cache-revised browser assets. It requires no curriculum update or database
migration. Before production verification, obtain separate approval for the
test-account legacy wallet opening and identify an unopened eligible Set.
Set 2 is eligible only after Set 1 reaches Maintain or has current verified
adaptive mastery. Preserve both existing Set 1 starts unless a scoped test
reset is specifically approved. The existing owner-only wallet cutover
requires exact earned and spent values, and preserves wallet ownership and
equipment.
