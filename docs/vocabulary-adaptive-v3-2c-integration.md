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

**Still blocked:** A server-atomic fresh-eligibility merit-award confirmation path, combined PR #747 compatibility, independently reconciled wallet/XP and reporting integration, comprehensive real-RPC isolated end-to-end journeys and hosted pilot verification. The mission-equivalent award policy is unresolved. None of these may be represented as complete merely because the existing adaptive QA suite is green.

## Non-production verification

Run all workflows on the final PR #767 head. In particular, `Vocabulary Adaptive V3.2b QA` exercises real disposable PostgreSQL migration and attempt-commit RPC scenarios, concurrent starts/attempts, isolated data tests, marking and Deno type-checking. Do not equate prior-head green workflows to final-head success. Also run teacher scoped access, merit equivalent calculation/integrated read, Rewards Shop wallet tests, Diagnostic exposure guard, Student Progress tests and Activity Checker.

A manual browser QA pass and an end-to-end live-auth synthetic pilot in an isolated Supabase project are still required before enabling the student-facing V3.2d interface. Preserve no-activation default.

## Production activation restrictions, rollback

Not authorised now: production migrations, Edge deployment, feature flag enablement, client publication, student progression record edits, wallet/merit mutations, PR merges. Any future rollout requires verified migration order, a disabled-by-default feature flag, backed-up configuration, observable eligibility and wallet parity, explicit teacher class scoping, and a documented disable-first rollback. Disabling the pilot must preserve verified completions and existing student progress while returning in-flight learners to supported standard learning; it must not revoke awarded merits or roll back historical XP purchases.
