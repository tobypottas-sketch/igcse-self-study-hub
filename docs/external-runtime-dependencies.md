# External runtime dependencies

Audited 2026-11-29 at main `05e892f8`. Every page served from GitHub Pages loads its scripts,
stylesheets, fonts (system font stacks only; no `@font-face`), icons, artwork and sound from
`tobypottas-sketch.github.io`. No third-party CDN is used. This is enforced by
`tests/external-runtime-dependencies.test.mjs` (static) and `tests/external-cdn-resilience.spec.mjs` (browser).

| Dependency | Category | Used by | Purpose | If unavailable |
|---|---|---|---|---|
| `grjshlamooglytsajoun.supabase.co` (`src/config.js`) | Required external service | All apps | Auth, data, progress, realtime (Class Battles) | Sign-in and saving fail; pages still render and show retry/errors |
| `src/vendor/supabase-2.117.3.js` | Essential, bundled locally | All apps | Supabase browser client (PR #750) | Startup error HUB-START-01 with Try again |
| `login.microsoftonline.com` (via Supabase OAuth) | Required external service | Microsoft sign-in | Staff/student SSO | Password sign-in still works |
| `igcse-writing-assessor.toby-pottas.workers.dev` (`src/assessor/*client.js`) | Required external service | Email, Essay, Review writing feedback | AI estimate/feedback | Request times out with a message; drafts are kept |
| `tobypottas-sketch.github.io/igcse-{essay-writing,reading,listening,paraphrasing}/` | Same host as the Hub (iframes) | Essay, Reading, Listening, Paraphrasing | Separate skill sites; local CSS, images and MP3s; no CDNs | Same availability as the Hub |
| `www.cambridgeinternational.org` (`src/assessor/view.js`) | Optional link | Teacher assessor | Specimen mark scheme PDF, opened on click | Link does not open; nothing else affected |
| `tools/supabase-browser/` (npm, esbuild) | Development-only | Maintainers | Rebuilds the vendored bundle | None at runtime |

## Supabase bundle update

See `tools/supabase-browser/README.md`. Rebuilding 2.117.3 with `npm ci --ignore-scripts && node build.mjs`
reproduces the committed `src/vendor` files byte-for-byte (SHA-256 `dda3d185…` bundle, `9e33fb0c…` licences).

## Known risks

- `*.workers.dev` hostnames are frequently unreachable from mainland China without a VPN. Moving the assessor to a
  custom domain needs a domain and hosting change, so it is out of scope here.
- Reachability of `supabase.co` and `github.io` from mainland China is outside this repository's control. The browser
  tests simulate blocked CDNs only and are not evidence of mainland China access.
