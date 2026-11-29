# Credential-free candidate build

No GitHub repository secret or production service-role key is needed. The branch
push workflow builds a candidate from the checked-in released vocabulary using
the canonical readiness evaluator. It uploads only coverage and a fingerprint
of the normalized planner input; no student evidence or credentials.

A candidate is NOT a live snapshot. At the trusted publication boundary,
export the live catalogue and revision together, check the fingerprint, validate
all target IDs, and recompute coverage using verifyLiveCandidate. Reject any
mismatch; never assign the live revision to unchecked release content. Use the
existing service-only revision-checked publish RPC for the final write. The
privileged runner for that final step remains to be established; do not weaken
permissions or publish an unverified artifact to compensate.

The candidate workflow runs on branch pushes without default-branch registration.
No production database calls are made by GitHub Actions. No production migration
or homepage activation is included in this change.
