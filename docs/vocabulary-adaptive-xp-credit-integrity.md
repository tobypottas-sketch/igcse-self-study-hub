# Permanent adaptive XP credit integrity

## Reproduction on main

Baseline: d5649775d77cfddb29cbadcc117fa0426d45abef.

An isolated PGlite database ran the existing wallet synchronisation SQL with a synthetic active student. The fixture used the production membership filter and modeled a 125 XP pathway bonus with 100 XP of other earnings. The initial 225 XP synchronisation succeeded. After recording 35 XP spent, replacing one member removed the completion from the current membership filter. Adding 20 XP produced a 120 XP recalculated total. The RPC rejected it with `Verified XP regression requires investigation`. The wallet remained at 225 earned and 35 spent. This reproduces the filter-to-RPC failure path with modeled XP values. It does not exercise authenticated Edge Functions.

## Design constraints

Wallet sync, individual audit and cohort audit currently calculate XP from mutable mastery and current membership. Keep that membership filter for progression and reporting. Permanent reward credit needs stable award identities shared by standard and adaptive evidence. Set revision numbers must not create a new XP identity. A lifetime maximum protects the current balance but still delays new earnings. An offset derived from a wallet total alone cannot identify which historical mastery awards were already paid.

Resolve these before enabling credit writes:

- Identify the authoritative transaction or revision boundary that can capture awards before curriculum changes. Recording awards only during wallet sync would miss verified achievements earned before a revision and synced afterward.
- Reconcile existing wallets against historical evidence. Explicitly identify cases where the recorded lifetime amount cannot be attributed to award identities. Preserve spending records and avoid treating unidentified awards as new credit.
- Apply stored credit and wallet updates atomically with per-student serialization. Give both read-only audits the same entitlement calculation using batched cohort reads.
- Verify synthetic standard and adaptive earn–revise–earn, successive revisions, retries, concurrent sync, spent balances, revoked enrolment, disabled flags, invalid evidence and audit agreement in isolated Supabase.

## Implemented foundation

The additive migration defines a private ledger with a unique student, category and earning key. The transaction-local recorder accepts identical retries and rejects conflicting amounts atomically. Application roles have no access. Wallet and audit code still use the existing calculation. The migration creates no credit rows and changes no balances.

## Reconciliation blocker

The old wallet writer persists a scalar earned total and spending separately. For example, one wallet total can reflect a formerly mastered Meaning pathway or a formerly mastered Context pathway of the same value. If both are now absent from current evidence, those points of XP are indistinguishable from the wallet record. When Meaning is mastered again, treating it as new could duplicate credit, while treating it as paid could withhold legitimate credit. Spending history does not resolve the award identity.

Only seed identities from evidence that can be reconciled to a specific paid award. Preserve ambiguous wallets with their existing earned and spent values and keep them on the existing path until a verified reconciliation or an explicitly approved treatment is available. No historical awards are seeded by this draft.

The isolated SQL scenario exercises deduplication, conflict rollback and role isolation. Authoritative evidence-commit wiring, wallet and audit cutover, concurrent settlement and authenticated integration are pending. Keep the pilot disabled.

## Explicit baseline and transition policy

Capture the wallet's earned and spent totals under its existing row lock. The snapshot is written once and retains its original timestamp on retries. The snapshot timestamp is diagnostic. The cutover transaction must also fence legacy synchronisation and establish a boundary shared by the authoritative evidence writers. A snapshot by itself does not enable ledger accounting.

For legacy wallets, preserve all existing earned credit as an unattributed opening balance. Credit new missions only from authoritative first commits after the boundary, using the original mission identity across resubmissions. Leave outstanding pre-cutover evidence outside automated crediting. Keep all one-time milestone identities from pre-cutover curriculum and rules ineligible for automatic awards on legacy wallets, even if a revised Set makes one newly attainable. Only identities provably introduced after the boundary may be credited. Set revisions do not introduce a new identity. The conservative rule can withhold some justified milestone credit for existing learners until independent attribution or explicit remediation is available. It cannot distinguish that credit from an award already included in the opening balance.

Time-based bonuses require a complete post-cutover period before automated award. Mission rate limits and personal-best comparisons still need authoritative state carried across the boundary so a cutover cannot reset the applicable allowance or best score. A genuinely new wallet is only eligible for an empty baseline after the system proves there is no earlier earning history. An absent wallet alone is insufficient.

The snapshot migration and isolated database check implement the opening balance primitive. Neither initializes a live wallet nor enables new award writes. The evidence fence, canonical event derivation, wallet and audit integration, and authenticated concurrency tests remain pending.

## Writer boundary checkpoint

The private cutover primitive locks the existing wallet first and then the student's boundary row. It captures the exact earned and spent opening balance and rejects a stale diagnostic snapshot. Standard mission inserts and verified adaptive completion inserts use the same boundary row and append the source identity and evidence in their own transaction after cutover. The adaptive journal retains the membership snapshot. Individual sync and cohort funding use the same legacy RPC and cannot write an inconsistent earned total past the wallet guard. Purchases keep their existing wallet row lock and update spending separately.

This migration starts zero cutovers. The journal records authoritative source evidence. Standard mission commits now derive capped mission, personal-best and eligible post-cutover weekly awards in the same transaction. Adaptive milestone entitlement and legacy ambiguity reporting remain unimplemented. Private settlement reconciles the current wallet from the opening amount and the incrementally maintained ledger total without a full credit scan. The reconciliation read exposes pending credit separately from spendable XP. Keep the owner-only cutover primitive unused until the following are implemented:

1. Capture all XP-relevant mastery state and published coverage at the authoritative change boundary. Derive route-independent milestone identities before revision can remove evidence.
2. Verify mission eligibility against the real authenticated source under concurrency. The SQL preserves historical allowance and best-score comparisons, only credits missions completed after the boundary, and applies the remaining daily allowance in commit order. A late submission cannot reorder or reduce an earlier award.
3. Prove when an empty opening balance is valid, implement conservative legacy eligibility and expose withheld milestones distinctly from credited rewards.
4. Wire the private settlement and entitlement read through authenticated, scoped endpoints for individual and cohort use. Carry the same figures into both audit views.
5. Verify both adaptive drafts and the current baseline in disposable Supabase using actual authentication, both learning routes, revision, spending, retries and concurrent same-student and classroom requests.

Once the implementation is ready, separately approve additive, inactive deployment and compare synthetic reconciliation before enabling any student. Recovery must stop new cutovers, retain the journal and credits, and preserve purchases. Keep the fence for already transitioned students and fix forward from the durable evidence. Restoring the mutable legacy calculation for those students risks losing XP.

## Prospective accounts

Owner-only empty cutover requires an Auth account created after the opening policy was installed, before its first sign-in and with no session, existing wallet or observed learning history. Existing accounts with missing records stay on the legacy path. The private reconciliation read distinguishes prospective balances from unattributed opening XP and flags potential legacy milestone credit as unresolved.

Proven empty accounts earn the six mission-derived achievement identities directly at mission commit and can earn the weekly goal in their first partial week. Progress-derived achievements, stable mastery identities, and endpoint integration remain release gates.
