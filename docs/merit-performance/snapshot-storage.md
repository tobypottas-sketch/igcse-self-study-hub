# Candidate merit snapshot storage

This is a **non-deployed candidate**. Apply only after isolated SQL and role tests.
Depends on the existing hosted merit_review_inputs RPC from #747 (the repository
migration is still unmerged); do not assume a fresh install has it. No changes
to learner writes or the award ledger.

Publish with a trusted service-side process: call export_merit_catalogue, run
the canonical offline coverage evaluator from #755 on its catalogue, validate
all units and served IDs, then call publish_merit_catalogue with the export's
revision, evaluator version, and units. A false return means content changed:
export again. No browser or teacher can publish. Keep service credentials off
the frontend. The existing stage-two CLI expects a SHA-256 fingerprint; its
adapter must be updated to carry the UUID revision, not fabricate a fingerprint.

Catalogue-only statement triggers invalidate on any insert/update/delete/truncate
(including edits outside the publishing script). Learning and award tables
receive no triggers. A stale or missing snapshot returns an explicit stale
response, not zero merits. The frontend must fall back to the existing path.
The read RPC uses the existing scoped input RPC and returns compressed evidence
plus the precomputed coverage. It is not yet a final small counter response;
measure and reduce payload before homepage integration.

Release gates: isolated database tests for staff scope, stale/missing snapshot,
publish race, catalogue mutation, rollback, and equivalence against legacy
counts; hosted role-scoped timing; verify non-service roles cannot publish;
verify catalogue writers use authorized roles that can invalidate the revision.
No production migration or frontend publication authorized by this commit.
