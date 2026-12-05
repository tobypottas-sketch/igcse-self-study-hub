# School merit recalibration V2

The current authoritative calculation is based on distinct qualifying mission credits plus a bonus for whole-unit pathway mastery. The class setting is present in the reporting model. The mission thresholds and pathway bonus determine eligibility. Counting rows in the pathway set table does not reproduce that calculation.

## Read-only production reconciliation

The production checks evaluated the existing merit evaluator on the scoped live inputs for the active roster. The remaining profiles were evaluated from their stored evidence using the same catalogue and evaluator. The checks used separate read-only requests. A transactionally consistent cutover total must be recomputed after obtaining the final evidence boundary.

| Cohort | Profiles | Recorded award numbers | Pending numbers | Profiles with partial progress |
|---|---:|---:|---:|---:|
| Active reporting scope | 273 | 117 | 20 | 82 |
| Outside active reporting scope | 7 | 1 | 0 | 1 |
| Total | 280 | 118 | 20 | 83 |

The candidate projection preserves 20 of 20 pending numbers and all 118 recorded award numbers. The production ledger has not been staged. No award, confirmation, XP or learning write was performed during these checks.

## Numbered ledger

The private tables retain the numbered opening, consumed logical sets, credit balance, and dated numbered earnings. An opening stores the catalogue and evidence digest alongside the cutoff. Staging requires an exact match to the existing award numbers, including any historical gaps. Replaying the same opening is a no-op. A mismatched replay fails.

The opening stores incomplete progress in fifteenths of a merit. A qualifying legacy mission before the first three-mission milestone contributes five fifteenths. Each remaining mission after the prior five-mission milestone contributes three. Newly mastered sets contribute three fifteenths each.

An eligible completion may consume 15 fifteenths and earn one merit. The wallet lock serialises processing for each learner. At most two numbered earnings can be recorded on an Asia/Shanghai school day. Later eligible sets on a capped day add to the balance. Midnight alone creates no award. A subsequent new eligible set can unlock at most one award using that balance, and the new day still permits only two earnings. A standard or adaptive replay of the same logical set adds no further credit. The pending projection returns all unconfirmed protected and newly earned numbers, regardless of the earning date.

## Rehearsal

Use a disposable local PostgreSQL database with the same migration stack. Install the test-only PostgreSQL driver from the repository root.

```sh
npm install --no-save --package-lock=false pg@8.16.3
MERIT_RECALIBRATION_TEST_DATABASE_URL=postgresql://postgres:test@localhost:5432/merit_cutover_test node --test tests/merit-recalibration-cutover.test.mjs
```

The integration fixture requires an empty database. It stages a synthetic learner with 16 awarded and seven pending merits, aborts activation while a concurrent completion holds the evidence lock, commits enough extra progress for another legacy merit and reconciles eight pending numbers at cutover. It reruns activation, earns a new numbered merit and verifies the balance across a committed freeze. The separate PostgreSQL runtime fixture exercises both trusted completion triggers, stale direct award rejection, assigned-class scope, student and staff balances, batch idempotency and post-freeze confirmation.

## Approved production sequence

1. Confirm the approved PR head and all release workflows. Merge and deploy the compatible Pages build and the versioned migrations in order, first `20261205123000_merit_recalibration_ledger.sql`, then `20261205124000_merit_recalibration_runtime.sql`. Use the repository's migration procedure for the production project. These migrations leave the policy in legacy mode. Deploy `vocabulary-merit-atomic` from the same approved commit. Verify staff reads and confirmation on the compatible deployment before opening the cutover window.
2. Configure `MERIT_RECALIBRATION_DATABASE_URL` with a privileged direct or session-level PostgreSQL connection. Run the default read-only report and record its aggregate output. Use no transaction pooler for the cutover. Industry-standard database credentials and approval environment variables belong in the operator session.
3. With explicit production approval, run the following from the deployed commit.

   ```sh
   node scripts/reconcile-merit-recalibration.mjs --report
   MERIT_RECALIBRATION_APPROVAL=activate node scripts/reconcile-merit-recalibration.mjs --activate
   ```

   The runner acquires bounded locks on the legacy evidence and award tables before taking its consistent snapshot. It calculates the current balances, stages all openings in one batch, verifies exact per-learner numbering and fractions, and switches policy in that transaction. It commits only after the pending projection matches every opening. A busy writer or any difference aborts the transaction. An active-policy retry does not restage data.
4. Retain aggregate output and its cutoff without exporting student details. Verify student and scoped staff reads and compare numbered entitlements with the SQL projection. Confirm that existing numbered award records and attribution still match the opening. Observe completion and confirmation errors and timings. Already-open tabs can request approval safely through the compatible endpoint. Old homepage notification code rejects the new response shape and requires a refresh to display the active policy.

## Post-activation rollback

With release operator authorisation, freeze prospective earning while retaining the compatible frontend, Edge Function and database readers.

```sh
MERIT_RECALIBRATION_APPROVAL=freeze node scripts/reconcile-merit-recalibration.mjs --freeze
```

Freeze takes the same learning-writer boundary locks and stops future school merit credits. Existing protected and prospective numbers and all teacher confirmations remain readable and confirmable. Learning and XP continue as usual. Freeze is terminal for this cutover. Reopening earning requires a separate reconciliation for learning during the freeze, with a new approval. Never drop the private ledger or restore a pre-activation database snapshot to roll back this policy.
