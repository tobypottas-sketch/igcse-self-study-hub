# Student Progress performance

## Production baseline

The owner reported about 17 seconds between reporting tabs and at least 10 seconds to change a period. The source baseline is `aaae1195ed3d87fb09ac35e6fe9fb9e91035ef24` (PR #838).

Read-only production inspection on 4 December found an estimated 24,465 activity rows and 1,984 global mastery rows. The legacy exact-count activity RPC averaged 447 ms across 884 completed calls and peaked at 7,077 ms. The newer scoped activity RPC averaged 104 ms across 47 completed calls and peaked at 1,211 ms. These are statement timings from different call populations. The sampled Postgres logs contained 15 statement timeout messages in 24 hours, none attributable to a reporting endpoint from the message text alone. No connection-pool contention or timeout attribution was established.

The previous Vocabulary Usage path read classes, assignments, memberships and profiles in sequence, then requested paginated events and global mastery. Pages within each of those two data streams were sequential and requested exact counts. Opening All recorded repeated the initial overhead and fetched history that the browser used only to increment counters. Class Overview waited for the vocabulary catalogue and a subsequent assigned-class request before showing the roster. A tab change could detach a completed DOM view, but in-flight requests and completed Overview periods did not share a keyed snapshot cache.

## Retrieval and cache

The Vocabulary Usage RPC authorises from the live actor profile and assigned active classes. The Admin All Classes view includes unassigned active students. The function emits period totals per active student and daily counts per authorised class and across the deduplicated scope. It counts attempts including retries, clamps nonpositive practice time by excluding those time rows, uses inclusive rolling cutoffs at an as-of timestamp, and groups the chart in UTC. Building plus secure remains Words in progress and secure alone remains Words secure. Both mastery counts reflect current status across all periods.

Class Overview publishes its roster without waiting for the occurrence catalogue. Its assigned-class and roster requests overlap. A separate scoped RPC batches current memberships, period activity, missions and writing submissions. It returns up to 20,000 evidence records, with a paged fallback above that size. Activity is limited to current enrolment and matching classes. The browser keeps the existing engagement and merit calculations, shares period-independent evidence for a matching roster, and calculates individual pathway details when viewed. Both student lists render ten rows initially, with search and sort applied to the full matching set. Cold Class Overview still reads paginated mastery, merit missions and adaptive evidence. Routine merit polling waits for a loading report. The alternative tab is fetched when selected to avoid competing with the initial load.

Caches are in memory. Model keys include account, role, scope and period as appropriate. The shared Class Overview evidence key also includes students, class memberships and merit thresholds. Concurrent reads for a key share one promise and can replay the roster or usage snapshot while loading. Views reject late results from an earlier generation. The cache keeps snapshots for multiple periods, reuses them fresh for 30 seconds, and labels retained figures during a refresh. Scope changes, sign-out, account changes and permission changes reported by the existing merit scope check clear reporting data. A changed merit snapshot invalidates Overview and its detail evidence. A server-side membership change can remain visible until the next scope check or reload. No cross-session storage is used. The detached view optimises repeated paints and its reuse is bounded by the underlying model's freshness.

## Database and payload checks

A bounded production `EXPLAIN` of the event aggregation for up to 30 active roster members selected an index-only scan on `one_active_class_per_student`, a nested-loop lookup using `activity_events_user_time_idx`, and a hash aggregate for UTC days. The request can use the existing student and timestamp index without adding write overhead to student submissions. The inspected mastery primary key already begins with student ID. A bounded follow-up execution completed in 750 ms and aggregated 3,170 event rows into 50 student-day rows, with shared-buffer hits and no disk reads reported. This sampled query covered the event aggregation shape only. The deployed RPC plans and concurrent workloads remain unverified.

The isolated PostgreSQL regression compares the usage migration against the original JavaScript calculations for all three periods and multiple class filters. It checks overlapping memberships, period boundaries, retries, nonpositive time, zero-activity students, historical membership, inactive accounts, teacher overlap, administrator scope, anonymous access and mandatory password reset. It enforces payload and row-count invariants. The evidence RPC tests also check the payload cap, reporting bounds, projected fields and exclusion of activity from an outside class.

| Students | Raw event and mastery records | Summary total and daily records | Legacy JSON bytes | Summary JSON bytes | Isolated summary SQL and decode |
|---:|---:|---:|---:|---:|---:|
| 85 | 5,785 | 453 | 815,453 | 52,316 | 32 ms |
| 250 | 17,005 | 948 | 2,405,924 | 133,343 | 89 ms |
| 500 | 160,005 | 2,202 | 22,757,922 | 284,639 | 575 ms |
| 1,000 | 320,005 | 3,702 | 45,682,696 | 531,368 | 1,827 ms |

JSON byte counts include the roster in both models. The SQL fixture varied event and mastery volume and retained about one year of activity in the larger cases. Elapsed times are local samples from embedded PostgreSQL and include decoding and actor setup. They are separate from the browser timings.

## Browser benchmark

The browser benchmark runs the real application entry point and measures interaction through the second animation frame after visible data. Its deterministic transport adds 80 ms per request and simulates JSON transfer at 100 Mbps. The synthetic browser fixture has 240 events and 120 mastery rows per learner, with 12 recent events per learner. It simulates server responses, so its timings exclude real database execution. Compare like-for-like browser runs against the baseline with `REPORTING_BENCHMARK_ROOT`. The browser regression checks one usage RPC, zero additional period, tab and detail reads, exactly one explicit refresh and ten visible rows. The live application emits aggregate-free, identifier-free User Timing entries for overview stages, vocabulary loading, cached tabs, period changes and student detail.

| Operation, 1,000 learners | Baseline | Candidate |
|---|---:|---:|
| Initial authorised class roster | 302 ms | 221 ms |
| Complete Class Overview | 1,951 ms | 1,354 ms |
| Cold Vocabulary Usage | 12,745 ms | 167 ms |
| Warm tab switch | 48 ms | 49 ms |
| 7-day switch | 55 ms | 38 ms |
| 30-day switch | 69 ms | 37 ms |
| First All recorded switch | 25,679 ms | 47 ms |
| Vocabulary Spotlight | 81 ms | 49 ms |

At 1,000 learners, Class Overview sorting took 564 ms before limiting table rendering and 24 ms afterwards. The candidate rendered Class Overview search in 21 ms and Vocabulary Usage search in 30 ms.

For the 1,000-learner simulated browser journey, cold Vocabulary Usage used 164 requests, 134,004 returned rows and 9,232,019 bytes on the baseline. The subsequent All recorded switch added 395 requests, 362,004 rows and 37,829,661 bytes. The candidate used one request, 5,010 rows and 260,932 bytes for cold Vocabulary Usage and all period switches combined. Cold Overview went from 78 requests, 3,005 rows and 286,229 bytes to 39 requests, 3,005 rows and 270,219 bytes. That fixture has a deliberately large single-class roster and a small synthetic Overview evidence pipeline. It does not establish an end-to-end production target.

Reproduce the browser benchmark with Playwright and Chromium installed and `CHROMIUM_PATH` set to the executable. Run `node --test tests/student-progress-browser.test.mjs` from the checkout. Set `REPORTING_BENCHMARK_ROOT` to serve an alternate checkout and exercise all four cohort sizes. Run `node scripts/test-vocabulary-reporting-summary.mjs` with the isolated PGlite dependency installed to reproduce the database comparison.

## Deployment and rollback

1. Run the reporting security workflow, release cache tests and normal repository checks. Keep the PR in review until the release checks and required performance evidence are available.
2. Apply both versioned reporting RPC migrations before deploying the app. Each function has an empty search path and an explicit authenticated grant. Existing clients continue using their previous readers. The new app supports those readers if PostgREST reports an RPC absent.
3. Deploy the approved app revision and use representative authorised staff sessions to confirm the RPC serves the new reader. Record synthetic or anonymised metrics for cold and warm desktop, tablet and mobile journeys. Check production request and statement durations and verify concurrent practice submissions, adaptive learning and merits.
4. Revert the app if needed. Existing clients can continue working with the additive migrations present. To remove the RPCs after reverting the app, drop `public.vocabulary_usage_summary(boolean,timestamptz)` and `public.teacher_progress_evidence(boolean,timestamptz,timestamptz,timestamptz)`. The migrations create no data, triggers or indexes.

An authenticated production browser benchmark and production regression pass have not been performed. The school-scale cold Vocabulary Usage target is especially close given the 1.83-second isolated database measurement. Class Overview still needs profiling of its remaining evidence reads and full-statistics rendering before claiming the under-two-second target across scopes. If indexed direct aggregation misses the cold Vocabulary Usage target in production, profile the deployed plan and history distribution before considering an incremental rollup.

## Cold Class Overview follow-up

In a signed-in production My Classes run on `ed584a39bb9053e9e968b7e6fbda9908970133bf`, the roster painted in 604 ms and completed statistics took 14.14 seconds. The evidence RPC took 952 ms upstream. The catalogue trace extended about 12 seconds beyond the first report request. The original loader re-read occurrences for every unit and waited for each group of three units to fetch its items, contexts and activities and calculate readiness before starting the next group. Lifetime mastery used one sequential paging chain. The two traces together identify separate catalogue and mastery bottlenecks.

The overview now reuses the existing staff-only published merit coverage snapshot when its revision and occurrence membership match. A cold visit reads the revision, occurrence list, compact snapshot and current revision. Subsequent complete loads can reuse the validated coverage for the same catalogue revision. Missing, invalid or stale snapshots use one batched read of the needed items, contexts and activities, reusing the report occurrence list. The canonical readiness evaluator still decides coverage. The fallback checks the revision again before committing figures when the revision endpoint exists. Unit registration follows the live occurrence list.

The mastery read overlaps independent global and contextual pages using the existing scoped RPC. Mission and verified evidence filters permit two outstanding ID chunks each. Both forms of mastery remain necessary for existing student detail and are retained. Unit mastery, missions and coverage still feed the existing merit calculations. No reporting write, production migration, new grant or index ships in this change.

### Reproduced performance

The browser fixture adds ten units, 500 occurrences, 3,000 contexts, four missions and 24 combined mastery rows per learner. The fixture uses an 80 ms request delay and simulated 100 Mbps transfer. These are single-run comparisons with the same fixtures on both revisions and no production database execution. The primary stress fixture places all students in one assigned class. The separate browser security flows cover both administrator scopes and desktop, tablet and mobile layouts. An additional cold administrator run switches from the initial My Classes shell to All Classes across four populated classes.

| Students | Cold My Classes before | Cold My Classes after | Roster before / after | Requests before / after | Rows before / after | JSON bytes before / after |
|---:|---:|---:|---:|---:|---:|---:|
| 85 | 1,307 ms | 392 ms | 143 / 126 ms | 53 / 17 | 7,140 / 3,143 | 1,346,591 / 454,490 |
| 250 | 1,336 ms | 579 ms | 137 / 129 ms | 63 / 27 | 12,255 / 8,258 | 2,079,654 / 1,187,554 |
| 500 | 1,799 ms | 933 ms | 131 / 133 ms | 75 / 39 | 20,005 / 16,008 | 3,191,168 / 2,299,068 |
| 1,000 | 3,203 ms | 1,763 ms | 220 / 213 ms | 103 / 67 | 35,505 / 31,508 | 5,414,302 / 4,522,202 |

Catalogue requests fell from 41 to four on the initial visits, including two revision checks. The separately instrumented full-catalogue fixture used the released content and an 80 ms per-request delay. Legacy readiness used 40 requests and 4.44 MB. Batched readiness used 15 requests and 4.35 MB, with exact canonical coverage parity. Published readiness used two requests and 52.7 KB, including one revision recheck and excluding the initial revision and occurrence requests common to the reporting pipeline. The sample observed 3.12 s, 2.46 s and 0.56 s respectively, with concurrent fixture CPU contention.

Cold administrator All Classes completed in 3,295 ms before and 1,762 ms after, with roster paint at 198 and 195 ms. The overlapping initial My Classes requests are included in the workspace counts of 109 and 74 requests.

At 1,000 learners the candidate mastery stage took 1.20 s and remains the longest operation. Direct production inspection found 498 live occurrences, 3,030 live contexts, a valid published revision and a 5.52 MB raw server export. The browser does not fetch that export. Published coverage reads the singleton catalogue tables through existing staff RLS. Existing mastery, mission and membership indexes are retained. Candidate database statement durations and authenticated production timings remain unmeasured.

### Release

Review the risk of changes during publication and verify the current published catalogue revision before rollout. Normal releases already publish a trusted revision-matched coverage snapshot. A stale publication remains usable through canonical batched coverage, with potentially higher latency. Deploy the frontend only after owner approval and verify fresh signed-in My Classes and All Classes, including the final mastery and pending merits stage. Revert the frontend commit to restore the earlier loader. No database rollback is required.
