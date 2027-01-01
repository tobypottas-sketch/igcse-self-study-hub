# Homework practice marks — evidence and release contract

## Audit

Base main: 8ff59fadaeb76081818141687c4b5802da7207e1 (PR #990). Independently read production `release.json` before work: 96e150b0d3253011342d73f0e57312ea6500b5b5 / 10364de1a367ca6322477e06; the unrelated release was still awaiting CI. No production changes made for marks.

- `private.homework_vocabulary_progress` determines qualifying ordinary Set/pathway missions with a completed server-issued start, eligible legacy pre-cutover missions, explicitly linked revision missions, verified accelerated completions, or exact-target rounds. It caps completion at the assignment target, using completion time (late permitted), and ends at cancellation/archive or membership termination. `homework_read` preserves recipient eligibility and archived snapshots.
- `record_vocabulary_mission` scores **finishing correct targets**, including recovery; neither this score nor stars/XP/merits is independent accuracy.
- Server-graded `activity_events` carry unique attempt_id, mission_id, occurrence_id, outcome, attempt_number, recovery, retry_used, support_level, unit, pathway, class, score/max_score. Existing indexed student/time and mission student/unit/pathway/time access is reused. Mission start/completion boundaries are applied. No per-student browser fetch, no response text is returned.
- Ten planned targets: one first non-recovery, non-retry record per occurrence; each valid correct unassisted (support_level=none) record earns 1; valid assisted or incorrect records earn 0. Distinct targets must match Set membership or linked revision plan when available. Legacy missions without a reconstructable Set or explicit revision plan retain completion but cannot earn a mark. Multi-slot responses are server-marked as one response. Matching measures the primary evidence pair only. A new first-complete-Check raw answer is captured before any early return; the Edge grades it using the same authoritative accepted-answer rules and persists only a boolean `match_first_check_correct`. A positive historical matching record without that marker is unverifiable, regardless of eventual success. A known wrong first record is zero. Other pairs never count. No raw answers are added to event metadata.
- A completed mission with missing, contradictory, duplicate, wrong-class, out-of-window or unverifiable first evidence contributes no numerical mark; it still counts for existing completion. Completed but missing evidence is **Insufficient evidence**, not 0. A valid all-incorrect mission is 0/10. Earliest qualifying evidence is ordered by completion timestamp then UUID (stable tie-break), capped before scoring; no later replacement or highest-score selection.
- Ordinary missions have no direct homework assignment ID. They are attributed by the same existing eligibility/time window, requiring the mission to have started after assignment and event class to match. Explicit revision linkage wins. If the mission is selected by another eligible overlapping assignment's first required evidence, it is ambiguous and both marks are withheld; an earlier already-fulfilled assignment does not block later evidence. Additional practice is never substituted. Exact target rounds have explicit assignment/attempt links; exactly ten planned questions can be marked, variable-length rounds have no valid /10 equivalence. Verified adaptive accelerated completions can represent multiple stages of ten questions; they count for completion but are not silently converted to /10. These limitations are intentional; a new assessment model would be outside scope.
- If all selected completed missions are verifiable and fewer than required, show provisional accuracy out of completed activities; final field stays blank. A learner with no completed missions has no mark. Only completed/late with all required missions verified receives a final /10, /20, /30, /40. Class average uses eligible final marks only, including genuine 0. Transferred/inactive recipients retain historic evidence, are identified and excluded from current class totals per existing completion logic; combined final requires both assignments' eligible recipients. Archived completion snapshots remain authoritative. The reporting RPC now writes a private immutable grade snapshot only when the first fully verified final is available. The key is assignment/student, maximum and raw earned are fixed alongside selected mission IDs, scoring version, actor and time; conflict does not overwrite. Reopening/exporting reads that snapshot, even if later practice changes candidate evidence. Existing published assignment edits only allow title/instructions and deadline extensions, not unit/pathway/target changes. A mismatch with completion or original target is explicitly withheld. No correction UI or unaudited overwrite is permitted; a future authorised correction requires a documented administrative decision and additive audit mechanism, not direct editing.
- Combined grade only after explicit selection of a second distinct vocabulary assignment in the same authorised class. Both marks must be final and evidence IDs disjoint. An incomplete/intersecting/unassigned or excluded record cannot produce a combined final. Combined export uses the union of recipients with clear evidence status. This intentionally does not combine unrelated assignments by title/date.
- CSV UTF-8 BOM, standard quoted fields, formula-leading text escaped, stable ID and school number when available, blanks for non-final, maximum, rounded accuracy, status, timestamp and recipient scope. No claim of direct Teams import compatibility.

## Read-only retrospective check
The calculation CTE was executed as SELECT only against production for the eight due 3 January 2027 20:00 China time. Results are aggregate only, a point-in-time snapshot (more work may have been completed since).

| Class | Unit/path | Required | Recipients | Qualifying missions | Verified missions | Final marks | Provisional |
|---|---|---:|---:|---:|---:|---:|---:|
| G9 ESL 2 | 4 Meaning | 3 | 22 | 1 | 1 | 0 | 1 |
| G9 ESL 2 | 5 Context | 1 | 22 | 0 | 0 | 0 | 0 |
| G9 ESL 4 | 5 Context | 3 | 20 | 3 | 3 | 1 | 0 |
| G9 ESL 4 | 4 Meaning | 1 | 20 | 1 | 1 | 1 | 0 |
| G10 ESL 5 | 7 Paraphrasing | 2 | 15 | 0 | 0 | 0 | 0 |
| G10 ESL 5 | 6 Paraphrasing | 2 | 15 | 0 | 0 | 0 | 0 |
| G11 ESL 2 | 6 Paraphrasing | 2 | 18 | 0 | 0 | 0 | 0 |
| G11 ESL 2 | 3 Meaning | 2 | 18 | 0 | 0 | 0 | 0 |

Re-executed with the strict first-check rule: 5/5 currently qualifying missions verified; two assignment finals, one provisional, one combined /40 final in G9 ESL 4. No personally identifying output, no student records or assignments modified.

| Class | Both complete | Learners with ≥1 verified final | Individual verified marks | Verified combined /40 | Insufficient evidence learners |
|---|---:|---:|---:|---:|---:|
| G9 ESL 2 | 0 | 0 | 0 | 0 | 0 |
| G9 ESL 4 | 1 | 1 | 2 | 1 | 0 |
| G10 ESL 5 | 0 | 0 | 0 | 0 | 0 |
| G11 ESL 2 | 0 | 0 | 0 | 0 | 0 |

Most learners have not started; this is not zero attainment. The 50 qualifying first-response records cover definition-to-word, meaning-in-context, meaning-match, type-in-passage, type-missing-word and which-situation-fits; none are positive historical word-definition matching records. Zero qualifying missions is not zero marks. The read-only query is included in docs for reproduction; it does not install the function.

## Security and release gate

Additive teacher reporting RPC `homework_practice_marks(uuid[])`: explicit active staff role/password gate, existing `private.homework_can_manage` owner/class restrictions, one or two distinct vocabulary assignments in the same class. Empty/invalid identifiers denied; anon execute revoked; student authenticated invocation denied; private helper execute revoked. New private RLS-enabled final-mark table, no direct student or staff access. Other permissions and existing completion schema remain unchanged. Existing completion RPC remains untouched and is the authoritative completion status. UI gracefully handles unavailable RPC before backend deployment.

Do not apply SQL to production, merge, or deploy until teacher approves. Apply the additive migration first and verify RPC grants/ownership and immutable snapshot behavior in staging; rollback by dropping only the two new functions (public RPC first), preserve the private snapshot table until an authorised archival decision, revert the Edge function to the prior version, then revert the frontend through existing immutable rollback. No backfill of student data, destructive statements, AI, writing, XP, merits or moderated assessment changes. No paid service. Use synthetic QA only.

## Activity-type integrity audit

The 52 currently accepted/legacy question types are explicitly enumerated by the new regression matrix. The server's `markCuratedAnswer` accepts authored equivalent/spelling variants rather than comparing display strings in SQL, uses context-specific answers for production/recall, designated meanings for meaning-in-context, and the authored distractor rules for identify-inaccurate/spot-meaning-change. The UI has separate choice/evidence click, matching Check, drag-gap submit, typed, spelling, tile and multi-slot paths. Invalid/empty values do not enqueue attempts. Multi-slot answers are encoded as a single response and marked all-or-nothing. Existing standard choices, word banks and spelling cues are the question itself, not extra assistance; lower-stage support, retries and recovery are flagged. The new matching marker is special because primary locking can defer the first persisted answer. Independent means no recorded in-app assistance; external help in unsupervised practice cannot be ruled out. These are formative practice marks only.

No migration or Edge change may be deployed before approval. SQL migration `20270101021003_homework_practice_marks.sql` was generated with the Supabase CLI. The reporting RPC creates only new private final snapshots, not changes to authentic homework/attempt records. The retrospective SQL is strictly SELECT-only and does not generate snapshots.
