# Student Learning Intelligence — Phase 3 progress ledger

Mandate: STUDENT_LEARNING_INTELLIGENCE_PHASE_3.md (23 December 2026). This ledger records implementation, deployment and acceptance separately. Scope authorised: Gate 0 and Phase 3A only. Budget: $0; no TinyFish.

| Gate/phase | Status | Implementation | Production | Acceptance |
|---|---|---|---|---|
| Gate 0 | Blocked — read-only/source audit partially complete | Not applicable | Baseline observed | Authenticated role and individual/class reconciliation pending |
| 3A | Not started — Gate 0 dependency | No application changes | Not deployed | Not accepted |
| 3B–3E | Not started — not authorised | None | None | None |

## 23 December 2026 — Gate 0 checkpoint
- Main SHA independently fetched: `b2a95c2b52559d8283657c1ba0d49562db3076d5`, merge PR #957. Main push CI observed: Diagnostic exposure guard #51226679695, Runtime Smoke #51226679630, Vocabulary Builder CI #51226679766, all successful. These are baseline checks, not Phase 3A CI.
- Actual production login page independently opened; DOM meta hub-release and immutable asset paths agree: `750b0765bfe666722832b091`. Source SHA correspondence, publication run and rollback pointer remain unverified (no workflow_dispatch run returned for queried main SHA); do not treat marker alone as deployed-SHA verification.
- Open PR search returned 25 unrelated proposals, including deferred adaptive #767/#769 and diagnostic #451/#452; no concurrent Phase 3A PR. Branch `feature/student-learning-intelligence-phase3a` is the single checkpoint branch. PR not yet opened to avoid CI before gate completion. This ledger is version-controlled on that branch, not merged.
- Local repository checkout is older and contains unrelated changes. Direct GitHub DNS is unavailable; gh, Docker, psql and Supabase CLI not found. Used GitHub connector with current main-pinned source, hosted read-only SQL, and local Node synthetic renderer tests. No modifications to existing checkout.
- Actual browser session reached unauthenticated sign-in. No existing authorised staff browser session. Exact rendered profile and class output, cross-role isolation, sandbox interaction, and performance not tested. Do not bypass the gate, change access policy, or impersonate a genuine student. Obtain authorised admin/teacher login and use authorised sandbox for write tests.

### Read-only data reconciliation
All-history totals (not independent assessments):
- 271 active student accounts and 271 current active-class memberships; 10 inactive accounts; 33 students with ended memberships. One admin-reward sandbox-bound active account. One active class matching TEST CLASS; exact returned class identity excluded via join for exploratory counts; 268 current cohort after excluding it and admin reward binding. Verify authoritative sandbox identities and eligibility contract before adopting exclusion in code (name lookup is discovery only).
- 33,843 vocabulary question_attempt rows, 33,843 distinct attempt IDs, 0 missing IDs and 0 invalid binary score/max_score; 26,224 first-attempt-labelled rows, 23,286 none/10,557 light presented support, 321 missing pathway. Reading/listening/standalone paraphrasing 625/383/185 question_attempt rows; these lack attempt IDs (legacy/module-specific semantics), not compatible with vocabulary attempt contract.
- 8,831 active_time rows, all 60-second increments, 529,860 summed recorded seconds. 2,775 have a same-user preceding event less than 60 seconds earlier; actual emission/overlap semantics need source confirmation. Estimated recorded time only, not verified learning duration.
- 268 homework recipient rows, 0 missing or mismatched membership IDs, 0 recipients with ended memberships in this snapshot. Not proof of historical completion or exact homework dashboard parity.
- 145 NGSL results, 140 distinct active students, 0 invalid totals/scores.
- 3 intervention recommendations, 0 recorded outcomes; 2 enabled adaptive routes, 12 enrollments, 1 adaptive attempt; 0 retention sandbox rows.
- Assessment schema: 0 approved genuine classes, 0 evidence cycles, 5 sessions and 1 submission (genuine status unverified), 1 sandbox writing cycle. 0 writing submissions, retained versions, teacher reviews or first-draft sessions. Writing retention/homework/first-draft flags false; receipt secret not configured (no secret values exposed).

Exploratory practice aggregation independently reproduced all six historical mandate counts using current active memberships, event timestamp >= membership start, matching/null event class, exact test-class ID resolved by unique match plus sandbox binding exclusion, first response, no presented support, valid score/outcome pair, known pathway, no preview/synthetic markers, distinct attempt IDs. Counts are pooled, not student-weighted and not a dashboard parity check:

| Pathway | Correct / attempts | Students >=10 attempts |
|---|---:|---:|
| Meaning | 6198 / 9142 | 108 |
| Context | 3621 / 4789 | 62 |
| Word Families | 1463 / 2112 | 44 |
| Paraphrasing | 1550 / 2792 | 41 |
| Precision & Use | 2057 / 2513 | 46 |
| Spelling & Recall | 660 / 870 | 17 |

These are current-membership practice signals. Different question exposure/difficulty preclude universal weakness or causal conclusions. No identifiers or individual records retained in ledger.

### Existing evidence/source map — partial (verify actual routes and complete parity before implementation)
- Individual: hosted `public.student_learning_intelligence` (stable security definer, empty search_path, active staff/active student/current class membership check; teacher assignment required; admin broad only when explicitly unscoped). Anonymous EXECUTE false, authenticated true; not a substitute for role-token tests. Uses vocabulary question_attempt events in bounded China-school-day window, dedups by attempt_id or fallback event id; prefers adaptive attempts over mirror events; correctness from aligned score/max/outcome, first response from metadata or challenge/question sequence. Support none currently mapped assisted=false, light unknown; adaptive assistance explicitly recorded. Counts known scored denominators, all attempt/retry numerator, current membership date; history on demand 1–50/offset <=5000, trouble 50, homework 250. Existing RPC uses all standard attempts for equal previous/current windows; known >=20 each and >=80% coverage in renderer, no matched content/condition check. Mission counts distinct passed pathway missions, not mastery. Daily sums bounded recorded increments; no scoped duration for unit/pathway. Homework lifetime visible recipient records, private.homework_vocabulary_progress with due/archive/cancel/membership cutoffs, independent of selected date; verify exact canonical parity.
- Existing `src/reporting/student-intelligence.js`, `src/views/student-progress.js`, `src/app.js`: six rows, path threshold >=10 known attempts and >=80% known coverage, UI uses correct/known and label “Independent” for no presented support/recorded no assistance across retries. Unit/pathway selection client-side for portions of report; main RPC always null unit/pathway, history independently scoped. Cache by actor/scope/student/period; generation and key guards exist, history additionally filter-key guard; preserve and test. Phase 2 document is stale about deployment (hosted RPC exists).
- Class Overview: `src/reporting/student-progress-overview.js` groups authorised Phase 1 snapshot by current class and unique student; enrolled denominator, observed via recorded/no-records status, active days >0 participation numerator; incomplete cohort suppresses totals/participation, time recorded sum and time-record coverage; lifetime merits, not period attainment. Exact snapshot source/RPC and raw parity outstanding.
- Retention: `src/reporting/vocabulary-retention-report.js` uses vocabulary_retention_class_report with class/date/assigned-only; correct/attempts, eligible/cohort, participating/eligible; seven intervals. `src/vocabulary/daily-review-session.js` typed word from definition, max 10, server marked, retry journal; source comment not mounted in production. Actual routing/eligibility unverified; zero sandbox rows, no demonstrated real delayed recall.
- Educational Impact: `src/assessment/impact-evidence.js` defines completed/eligible immutable eligibility, released submitted scores including zero, matched follow-up minus baseline percentage points only moderated comparable for headline; delayed correct/attempted; sandbox writing matched moderated Content /6, Language /9, Total /15; no genuine writing/reading/listening matched evidence. Assessment schema counts above; actual route/eligibility and exact parity pending.
- Interventions: `src/vocabulary/interventions.js` builds student/group recommendation with student IDs, unit, strand, vocabularyIds, adaptive/timed session, invokes existing learning-intervention-action. Existing follow-up plan source inspected; exact target support and teacher confirmation/auth route pending. No recommendation created during audit.
- NGSL: private results total/correct/bands; `ngsl-entry-policy.js` enables completion gate. Existing adaptive routes remain enabled as authorised; no verified NGSL-to-question-selector linkage; do not alter gate or selection.
- Writing Activity: `src/writing/teacher-report.js` active current class/roster, Asia/Shanghai date/app/task filters, submitted unique student rows over roster, no recorded submission distinct from low marks; retained route requires server flag. Existing writing policy false. Exact RLS, source submission and filtered parity pending.
- This map is not complete: inspect migration history/current RPC dependencies, actual report routes, time writer and canonical test identifiers, exact class/student/homework denominators, auth tests, rollback and deployed SHA before editing.

### Verified defects for 3A (do not implement before Gate 0)
Local Node executed six assertions against current main renderer using entirely synthetic payloads. Two baseline controls passed: pathway threshold marks 3 known as insufficient, absent row marks not attempted. Four 3A desired assertions failed (expected baseline gaps):
1. 3 attempts, 1 correct and 2 wrong in paraphrasing still generates “Recommended next focus” although pathway insufficient.
2. Single recovery_count=1 labels “Improving · recheck”. Hosted words/recovery aggregations include retries, and recovery uses distinct session/attempt fallback without first-response check. Repeated errors may simply be retries.
3. Unit selected filters pathway rows/trouble but top summary remains all-unit; history scope differs. No clear scope exception.
4. Synthetic equal periods with 20 known each, 8→16 correct displays +40 percentage points despite no content/condition comparability evidence.
Other source-confirmed issues: standard no-presented-support called independent; unknown support does not establish unaided work. Dedup takes earliest duplicate even if conflicting; missing canonical ID fallback; stable occurrence exists but recommendation API needs verified vocabulary ID/context; no existing direct action on priority. Require conservative deterministic first-response opportunities, coverage and comparable-condition rules, preserve all six pathways and established navigation. No production feature change made.

### Release / safeguards / next action
- PR: none; ledger branch only. Phase 3A commit/release: none. Production existing release untouched. Rollback reference: unverified; required before release. No real student data writes or assignments; no permissions or activation changed; no AI calls, TinyFish or additional expenditure.
- Next authorised action: obtain authenticated staff/sandbox access; reconcile exact student/class outputs and server-side role denials against raw aggregates, complete gate map and release/rollback baseline. Then implement 3A in this same branch, targeted unit/SQL/auth/browser tests plus required full CI, merge and immutable publish only after gates. Record exact commit/release and independent acceptance. Do not start 3B without completed 3A report and separate authorisation.
