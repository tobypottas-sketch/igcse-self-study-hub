# Retention-disabled assessor upload preparation

This offline planner is deliberately tied to the eight module hashes from the immutable Hub source 9d4dd6feba78a7db891b1d70a1d9636a121c49d1. It does not replace the historical two-module deployment planner or perform a network request.

Cloudflare documents the Worker versions endpoint and direct version-specific binding inheritance:
https://developers.cloudflare.com/api/workers/versions/methods/create/
https://developers.cloudflare.com/workers/versions-and-deployments/

The existing deployed assessor uses AI, FEEDBACK_QUOTA_SECRET, HUB_ORIGIN, SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY; confirm the complete active version metadata, actual compatibility flags/settings, and exact code diff immediately before staging. Missing, unknown or unexpected metadata is a stop, not a reason to infer settings. The plan inherits the active quota secret and existing public bindings from the exact version ID, explicitly sets WRITING_RETENTION_ENABLED=false and never includes a receipt secret. The upload request is deploy=false; no traffic is promoted by this tool.

Before staging: verify access and preview restrictions, Workers Logs/traces/tails and AI Gateway content capture disabled, free plan and actual quota headroom for synthetic tests, current production source/marking behaviour, DB retention false and secret absent, live student assessments disabled, and recoverable previous Worker version. Do not create a credential, change logging, spend money, or publish using the quick editor as a shortcut. If required access or permissions are unavailable, use an administrator-approved existing credential through the documented API; do not request or paste secrets into chat.

After staging, inspect exact module hashes and binding names/types, run only approved synthetic authenticated preview checks, ensure no genuine data persisted and active deployment unchanged. Promote only after these gates and explicit authorisation where applicable; independently verify all app routes and fallback/recovery. No actual Worker deployment or marking change has taken place merely by adding this plan.
