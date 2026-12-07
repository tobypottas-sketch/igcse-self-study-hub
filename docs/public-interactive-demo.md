# Public Interactive Demo

The GitHub Pages entry is `demo.html`. It loads a dedicated ES module entry, uses hash navigation, and receives no credentials or production identity. Its Content Security Policy disables network connections initiated through fetch, XHR, WebSocket and related APIs. It also disables frames, workers and form navigation. Static assets and modules load from the host origin. The app ignores the query string and rejects unknown hash routes.

Demo state is versioned and scoped to `igcse-hub:public-demo:v1`. It contains demo mission results, evidence, purchases, equipment, writing drafts, sample results and notification acknowledgements. The only provider with an RPC-shaped interface is a local homework adapter. Its operations are explicitly allowlisted. No browser data read by the demo grants any production capability. Production auth, SSO, telemetry and RLS code are outside the demo entry.

## Learning content

Use `node scripts/build-demo-units.mjs` after publishing a vocabulary release or changing the canonical Set membership. The generated index carries release titles, word counts and Set member IDs. Actual words, contexts and activities are read from the existing release modules on demand. The demo uses the existing question planner, marker, renderer, grading thresholds and Set progression model.

## Scope in this draft

| Feature | Status | Scope |
| --- | --- | --- |
| Home and navigation | Functional | Shared student launcher and isolated demo routes |
| Vocabulary Builder | Functional with limits | Units 1–12, published pathways and Sets, browser-only evidence, completion, recovery, demo XP, Vocabulary Bank and existing games |
| Mixed Practice | Limited | One sample Meaning review route |
| Unit Check | Limited | Published Form A in the existing assessment view, scored locally |
| Verified adaptive challenge | Unavailable | Depends on the authenticated challenge lifecycle and verified evidence |
| Rewards Shop | Functional | Shared Sandbox renderer and client catalogue metadata, local balance, purchases, inventory, equipment and effect previews |
| Achievements | Limited | Two samples and two locally earned achievements |
| Diagnostic | Limited | Six original sample items, local results |
| Review Writing Academy | Functional with limits | Shared Academy pathways, models, tasks, and full Review Writing Studio with local drafts and progress. Feedback services are unavailable |
| Email and Essay | Limited | Sample prompts, drafting, planning, word count and checklist in isolated routes |
| Reading and Listening | Unavailable | Authenticated application routes |
| Paraphrasing | Limited | Opens the published Vocabulary Builder unit for practice |
| Homework and notifications | Simulated | Shared student views with sample tasks, local mission credit, completion and read state |
| Leaderboards and Class Battles | Simulated | Invented peers, local ranking, timed practice against a simulated opponent |

The demo has no external services, billing changes, database migrations or paid requests. This draft requires release-gate verification before it can be merged.
