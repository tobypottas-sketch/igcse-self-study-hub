# School merit recalibration draft

The current authoritative calculation is based on distinct qualifying mission credits plus a bonus for whole-unit pathway mastery. The class setting is present in the reporting model. The mission thresholds and pathway bonus determine eligibility. Counting rows in the pathway set table does not reproduce that calculation.

## Read-only production reconciliation

The production checks evaluated the existing merit evaluator on the scoped live inputs for the active roster. The remaining profiles were evaluated from their stored evidence using the same catalogue and evaluator. The checks used separate read-only requests. A transactionally consistent cutover total must be recomputed after obtaining the final evidence boundary.

| Cohort | Profiles | Recorded award numbers | Pending numbers | Profiles with partial progress |
|---|---:|---:|---:|---:|
| Active reporting scope | 273 | 117 | 20 | 82 |
| Outside active reporting scope | 7 | 1 | 0 | 1 |
| Total | 280 | 118 | 20 | 83 |

The candidate projection preserves 20 of 20 pending numbers and all 118 recorded award numbers. The production ledger has not been staged. No award, confirmation, XP or learning write was performed during these checks.

## Candidate ledger

The private tables retain the numbered opening, consumed logical sets, credit balance, and dated numbered earnings. An opening stores the catalogue and evidence digest alongside the cutoff. Staging requires an exact match to the existing award numbers, including any historical gaps. Replaying the same opening is a no-op. A mismatched replay fails.

The opening stores incomplete progress in fifteenths of a merit. A qualifying legacy mission before the first three-mission milestone contributes five fifteenths. Each remaining mission after the prior five-mission milestone contributes three. Newly mastered sets contribute three fifteenths each.

An eligible completion may consume 15 fifteenths and earn one merit. The wallet lock serialises processing for each learner. At most two numbered earnings can be recorded on an Asia/Shanghai school day. Later eligible sets on a capped day add to the balance. Midnight alone creates no award. A subsequent new eligible set can unlock at most one award using that balance, and the new day still permits only two earnings. A standard or adaptive replay of the same logical set adds no further credit. The pending projection returns all unconfirmed protected and newly earned numbers, regardless of the earning date.

## Rehearsal and release gate

Apply the private ledger migration only in an isolated disposable copy for rehearsal. With the PostgreSQL driver installed and the disposable database URL configured in `MERIT_RECALIBRATION_DATABASE_URL`, run:

```sh
node scripts/reconcile-merit-recalibration.mjs --report
node scripts/reconcile-merit-recalibration.mjs --rehearse
```

Report mode uses a read-only repeated snapshot. Rehearsal mode obtains evidence-table locks before reading its snapshot and requires a disposable loopback database. It stages all openings, replays them, compares exact numbered balances and rolls back. Report output contains aggregates only. Run the SQL fixture through Merit integrated read CI or with `psql` against an empty disposable PostgreSQL database.

This draft has no production activation entry point. The release sequence requires the following work before owner approval:

1. Attach set credit to both trusted standard and adaptive completion transactions. Check current published and verified membership through those existing authority paths. Handle new accounts, catalogue revision changes and submissions waiting across the cutover.
2. Route integrated, conditional, reporting and student reads and both atomic confirmation paths through the same active policy. Bind stale requests to the policy version and check current permission scope at confirmation time. Preserve the existing award table and remove the numbered confirmation limit mismatch before enabling new earnings.
3. Update the student explanation and progress indicators and disable class controls that could override the global policy. Rehearse a returning browser and concurrent confirmations.
4. Rehearse the full transaction with concurrent student learning and staff confirmation. Record the aggregate reconciliation for every profile, benchmark the read and submission paths, and verify the full regression suite.
5. After approval, deploy compatible readers and writers before taking the final evidence boundary. Stage and reconcile the exact baseline in the activation transaction. Abort if any opening differs from the legacy entitlement or if the bounded lock attempt times out.

Before activation the draft can be abandoned without altering legacy state. After activation a rollback must keep all recorded awards, existing protected pending numbers and prospective numbered earnings available for authorised confirmation. A rollback that simply restores legacy entitlement calculation or drops the ledger is unsafe. The active-policy rollback must be implemented and rehearsed before release.
