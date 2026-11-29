# Merit coverage publication and refresh

Coverage is computed offline; student mission submissions never trigger it.
Catalogue edits (insert/update/delete/truncate on `vocabulary_items`,
`vocabulary_unit_occurrences`, `vocabulary_contexts`, `vocabulary_unit_activities`)
rotate `merit_catalogue_revision`. The homepage then gets `state:'stale'` and
uses the legacy loader until a new snapshot is published. Stale coverage never
decides eligibility.

## Refresh after a unit release or catalogue edit

Run from a trusted machine (never the browser, never a GitHub secret):

1. Export: `select public.export_merit_catalogue()` as `postgres`/`service_role`
   (revision and catalogue come from one statement).
2. Verify: `verifyLiveCandidate(candidate, export)` from
   `scripts/build-merit-release-candidate.mjs`. It checks the planner fingerprint,
   validates every unit/pathway/occurrence ID, and recomputes coverage with the
   canonical readiness evaluator. If the fingerprint differs (live content is not
   the released repo content), compute coverage from the export with
   `buildMeritCoverageSnapshot` + `validateMeritCoverageSnapshot`; never edit
   live content to make it match.
3. Publish: `select public.publish_merit_catalogue(<export revision>,'canonical-readiness-v1',<units>)`
   as `service_role`. `false` means the catalogue changed meanwhile: export again.
   `scripts/publish-merit-coverage.mjs` does steps 1-3 with `SUPABASE_URL` and a
   server-only `SUPABASE_SERVICE_ROLE_KEY`.
4. Confirm: `select s.revision = r.revision from merit_catalogue_snapshot s, merit_catalogue_revision r` is true.

The branch workflow builds a credential-free candidate artifact; it is not
authoritative until step 2 passes against a live export.
