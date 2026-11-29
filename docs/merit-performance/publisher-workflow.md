# Controlled publisher execution

The workflow is manually triggered only. It never runs against production on a pull request or push. Check mode exports vocabulary metadata only and performs no writes. Publish mode calls the revision-guarded publisher and logs only the revision and unit count. Do not upload the service key as an artifact, include it in a commit, or paste it into chat.

GitHub requires a workflow_dispatch workflow to exist on the default branch before it can be manually dispatched. PR #757 is still a draft; the new workflow cannot be launched until a separately authorized default-branch registration or merge. No production migration or homepage change is performed by the workflow itself.

Required repository Actions secret: SUPABASE_SERVICE_ROLE_KEY. Use an existing secret if configured. The connection available to this chat cannot list or create repository secrets or dispatch arbitrary workflows. A repository maintainer can verify the secret name in Settings > Secrets and variables > Actions. Do not expose its value.

Deployment order: verify credentials availability, apply reviewed additive SQL with a short lock timeout, run check mode, run publish mode, validate current snapshot and measure read-only scoped retrieval. Stop on errors; no real merit awards or changes to student submissions. The homepage remains on the legacy path until hosted verification and explicit release approval.

A missing/obsolete snapshot must fall back to the existing path. A successful disposable fixture test is not proof of hosted authorization or performance. The full production RLS and payload comparison remain mandatory.
