# Intelligent release routing — rollout and evidence
## Baseline (#930, 15 Dec 2026 UTC)
GitHub Actions job timestamps, seconds (runner elapsed; summed jobs, not billing):
- Branch push: Vocabulary Builder CI 538s (npm test 406s); Runtime Smoke 221s (two jobs).
- PR: Homework browser QA 223s, Homework P0 40s, Runtime Smoke 206s, immutable verification 81s, diagnostic guard 10s.
- Merged SHA: Vocabulary Builder CI 497s (npm test 373s), Runtime Smoke 188s, diagnostic guard 13s.
- Publishing run 49433630246: build 41s, deploy 27s, verify 19s.
- Sum 2,104s = 35.1 runner-minutes across 11 measured workflow runs; excludes skipped/no-op deployment evaluators.
- Merge to independently verified production roughly 10 minutes; PR creation to verified production about 19 minutes (00:38 to 00:57 UTC).
## Workflow inventory and decisions
Audited 34 workflow files at PR #931 initial HEAD. Branch/PR duplication came from broad fix/** triggers in vocabulary and runtime CI; remove these and retain main/PR coverage. The separate security, assessment, adaptive, backend/SQL and specialist core workflows remain; no protection is replaced by a label. Two explicitly named design-branch preflight triggers are retained; broad fix/** duplication is removed.
The full suite retains PGlite, PostgreSQL concurrency, explicit adaptive/browser evidence and npm test. Independent route jobs run in parallel with existing smoke and exposure checks; no additional hosted infrastructure or paid service.
Caches contain package downloads and version/OS/architecture-specific Playwright binaries, never node_modules/auth state. Every run still installs pinned test tools and OS dependencies and runs tests.
## Allowlist pilot (deliberately small)
- Cosmetic: existing homework.css or demo.css only; no new remote-loading/transformation constructs.
- Scoped frontend: src/demo/showcase.js (isolated public demo; no genuine accounts) and optional demo.css, with sensitive code constructs rejected.
- All other paths, mixed modules, add/delete/rename/mode changes, unknown metadata, CI/policy changes and shared logic: full regression. Backend and security route full and existing backend verification still applies.
- Homework CSS cannot skip homework completion/keyboard/browser regressions; the central route runs both engines plus homework unit tests. Existing homework SQL integration remains, including CSS-triggered checks; the existing browser job defers to the central scoped job when its independent cumulative plan identifies that coverage.
- Demo scope requires WebKit module regression plus existing Chromium Runtime Smoke. Runtime Smoke and diagnostic guard remain mandatory for all main releases.
- Route selection uses NUL-delimited exact cumulative live-to-target diff with no rename detection; publishing recomputes it and checks the exact main push run's path, attempt, and actual successful jobs. Changed live predecessor, stale main target, missing, failed or skipped job evidence blocks release. Final pre-deploy recheck guards concurrent merge races.
- Bootstrap includes only a harmless demo.css comment to produce a new immutable version after the full pipeline verifies its own changes. No genuine student records or database are modified.
## Evidence approach
Synthetic Git history test exercises cosmetic/scoped/full classifications, mixed/renamed paths, absent manifests and stale/missing/cancelled/failed run evidence. Isolated release fixture builds, retains and independently verifies both fast route categories. The PR runs both scoped browser jobs as a bootstrap benchmark alongside full CI; subsequent eligible PRs run only relevant jobs. Real CI durations must be recorded from job timestamps rather than treating target timings as proven.

Isolated fixture branch pattern `ci/fixture/**` triggers the same routed vocabulary, runtime and diagnostic workflows without any pull request or production release. The publisher's main-only event/branch checks and exact-main job proof reject these branches. No fixture branch is merged. The final deployment job re-evaluates exact CI and live-source eligibility before deploying, then rechecks the same predecessor and main ref.
