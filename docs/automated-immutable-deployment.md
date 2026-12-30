# Automated Immutable Production Deployment & Rollback

Production (`https://tobypottas-sketch.github.io/igcse-self-study-hub/`) is published automatically from `main` via `.github/workflows/auto-publish-immutable-pages.yml` while preserving the immutable content-hashed release architecture (`scripts/build-immutable-release.mjs`).

## How routine frontend releases deploy

1. A pull request passes pre-merge CI and merges into `main`.
2. Post-merge CI workflows (`Vocabulary Builder CI`, `Runtime Smoke`, `Diagnostic exposure guard`, plus any path-matched `push` workflows) run on the exact merge commit SHA.
3. On workflow completion, `auto-publish-immutable-pages.yml` runs under `concurrency: { group: github-pages, cancel-in-progress: false }`:
   - Verifies that the exact target SHA is still `main` HEAD (newer commits supersede older queued runs).
   - Verifies all required post-merge CI workflows succeeded on that exact SHA and zero failed or remain in progress.
   - Reads live `release.json` to resolve the currently published production `sourceCommitSha` (using a bounded `main`-history hash match during transition from legacy manifests without `sourceCommitSha`).
   - Refuses to overwrite a newer production release if live `sourceCommitSha` is not an ancestor of target SHA.
   - Classifies changed files between `liveSourceSha..targetSha`:
     - **Frontend-only changes:** assemble immutable release with `--source-sha`, `--previous-sha`, and previous-release retention, publish via `actions/deploy-pages@v4`, and independently verify production via `scripts/verify-production-release.mjs`.
     - **Non-publishable changes** (docs/tests only): skip cleanly without unnecessary Pages rebuilds.
     - **Backend-dependent changes** (`supabase/migrations/**`, `supabase/functions/**`, `docs/vocabulary-content-updates/**`) or **high-risk destructive SQL**: block automatic publication with a clear diagnostic until backend changes are independently verified.

## Emergency manual publish and rollback

`.github/workflows/publish-immutable-pages.yml` remains available as an administrative fallback:

- **Backend-verified release:** choose `mode: publish`, enter `target_sha`, optionally leave `previous_sha` blank to auto-resolve from live `release.json`, set `backend_verified: true`, and enter `confirmation: VERIFIED`.
- **Rollback to a verified previous release:** choose `mode: rollback`, enter the previous verified `target_sha`, leave `previous_sha` blank (auto-resolves live SHA), and enter `confirmation: VERIFIED`. `planRollback()` blocks blind frontend rollback across backend migrations or edge-function changes unless `backend_verified: true` is explicitly confirmed.
- Every manual publish or rollback automatically runs `scripts/verify-production-release.mjs` after deployment.
