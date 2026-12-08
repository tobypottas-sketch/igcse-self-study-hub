# Merit Recalibration V3 — release and activation runbook

**State:** draft; no production V3 migrations, merge or activation authorised. Additional expenditure: $0.

## Policy and trusted evidence

1. **One school merit = 120 integer units.** Each newly verified canonical stage = 15 units. Each V2 fifteenth = 8 units. A student's legacy outstanding balance is the greater of V2 current wallet and the V3 reconstructed entitlement net of V2-earned merits; two calculations are **alternatives, never added**.
2. Eligible standard stages are Recognise, Match, Apply, Recall, Mastery, keyed once by student, unit, pathway, set, stage. The trusted pathway set-progress writer must record the mission ID, passing outcome and newly completed stage, and the published set must contain ten valid live occurrences.
3. Adaptive Unit 4 V1 verified accelerated outcomes demonstrate **Recall and Mastery only**, each with ten correct, typed, unassisted question answers and verified assignment identity/membership. Do **not** award the three earlier stages without separate trusted standard evidence.
4. No daily earning cap, no midnight reset of residual units. The five-merit China-school-day threshold is teacher-facing **informational review only**, never an earning or approval restriction.
5. Reconciliation seeds the earliest verified historical canonical stage identity (including pre-V2 pass evidence) to block repeats across the cutover. Legacy confirmed and protected-pending records remain unchanged. Retro-generated merit numbers remain pending for teacher confirmation.

## Required verification before PR approval

- GitHub workflow **Merit V3 PostgreSQL and frontend** green, with test output and screenshots inspected.
- Existing Vocabulary Builder, Merit integrated read, Adaptive, Battles, Rewards and Runtime Smoke checks green.
- In disposable PostgreSQL 17, rehearse migration of active V2, 7/8/16/24/32/40/48/64 stages, source trust, duplicate routes, teacher confirmation, new/returning students, idempotent activation, concurrent mission completion and activation, frozen mode and approval permissions.
- Repeat live read-only projection with owner-scoped reporting using the same class assignment filters as teacher reports. Record old confirmed, protected pending, residual units, credits and stage counts immediately before activation. Investigate any unexplained change.
- Test live and demo student layouts on desktop/tablet/mobile, keyboard/focus, acknowledgement once per student, no production demo requests, school-day attribution and performance before/after.
- Do not merge while any mandatory test is missing or failing.

## Preparation and deployment sequence (requires explicit owner approval)

1. Approve and merge PR only after all preceding gates pass. **Merged is not activated.**
2. Verify GitHub Pages frontend deployment and the V3 assets. Student components will remain live-ledger-gated until V3 policy activation; staff Sandbox and public demo use isolated simulated V3 values.
3. Verify the existing trusted Edge/mission writer deployments; no new Edge service or paid infrastructure is required. Do not change adaptive algorithms, XP, rewards or Battles.
4. Apply the *reviewed* SQL migrations in order:
   - `20261208130000_merit_recalibration_v3_ledger.sql`
   - `20261208131000_merit_recalibration_v3_runtime.sql`
   - `20261208132000_merit_recalibration_v3_acknowledgement.sql`
   Confirm `private.merit_v3_policy.mode = 'standby'` and `private.merit_v2_policy.mode = 'active'`. All V2 writes continue during dormant migration.
5. In an authorised **direct PostgreSQL session**, provision `MERIT_V3_DATABASE_URL` without committing it. Run:
   ```bash
   MERIT_V3_DATABASE_URL='<direct-db-connection>' \
   MERIT_V3_OWNER_PROFILE_ID='<authorised-teacher-uuid>' \
   node scripts/reconcile-merit-v3.mjs --report
   ```
   This is read-only, not an entitlement grant. Record the result; compare school-wide vs exact owner assigned-class figures.
6. Stop release if the projection disagrees with trusted source history, if any preexisting confirmed or pending merit is missing, if the adaptive equivalence changes without review, or if the direct connection cannot obtain bounded locks.
7. With explicit owner *activation* approval, use the same vetted direct connection:
   ```bash
   MERIT_V3_DATABASE_URL='<direct-db-connection>' \
   MERIT_V3_APPROVAL=activate \
   MERIT_V3_OWNER_PROFILE_ID='<authorised-teacher-uuid>' \
   node scripts/reconcile-merit-v3.mjs --activate
   ```
   The script locks evidence and teacher awards with `NOWAIT`, recomputes a transactionally consistent boundary, inserts canonical identities/openings/wallets/retrospective pending numbers, checks SQL-vs-JS entitlement parity, then switches policy to `active` in **one transaction**. On any validation/lock failure it rolls back everything.
8. Verify independently: policy active; all previously confirmed merit numbers, original awarding teachers/timestamps, protected pending numbers, banked credit, 8-stage progression, teacher approval, no caps and no duplications. Do not auto-confirm pending merits.
9. Verify student progress bar and acknowledgement against live server balance, teacher exceptional flags, sandbox and no-network public demo; record before/after load and completion latency.

## Freeze and recovery

A confirmed emergency freeze can be invoked only with explicit approval:

```bash
MERIT_V3_DATABASE_URL='<direct-db-connection>' MERIT_V3_APPROVAL=freeze \
 node scripts/reconcile-merit-v3.mjs --freeze
```

Frozen mode pauses both V3 stage earning and V2 fallback earning but **does not cancel teacher confirmation of existing pending numbers**. Learning completed while frozen is not automatically paid retroactively on resume. Recovery after freeze requires a separate owner-approved, evidence-based reconciliation before a new active epoch; never simply toggle the policy back to active.

## Distinct rollout checkpoints

| Checkpoint | Verify |
|---|---|
| PR merged | Approved exact commit merged into main |
| Frontend deployed | GitHub Pages serves new assets |
| Compatible trusted backend | Deployed existing mission/adaptive writers verified |
| Migrations applied | Policy standby; existing V2 earning remains live |
| Reconciliation completed | Consistent snapshot and complete historical stage ledger |
| V3 activated | Policy active after a committed activation transaction |
| Production verified | Existing numbers intact; new stages mint expected pending numbers |

**No secrets, student-identifying exports, production writes, or extra paid hosting should be placed in CI, screenshots, PR discussion or documentation.**
