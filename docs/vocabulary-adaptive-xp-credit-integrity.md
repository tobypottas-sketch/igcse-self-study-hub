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

Implementation, migration and authenticated integration are pending. Keep the pilot disabled.