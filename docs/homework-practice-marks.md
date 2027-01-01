# Homework practice marks — evidence and release contract

## Audit

Base main: 8ff59fadaeb76081818141687c4b5802da7207e1 (PR #990). Independently read production `release.json` before work: 96e150b0d3253011342d73f0e57312ea6500b5b5 / 10364de1a367ca6322477e06; the unrelated release was still awaiting CI. No production changes made for marks.

- `private.homework_vocabulary_progress` determines qualifying ordinary Set/pathway missions with a completed server-issued start, eligible legacy pre-cutover missions, explicitly linked revision missions, verified accelerated completions, or exact-target rounds. It caps completion at the assignment target, using completion time (late permitted), and ends at cancellation/archive or membership termination. `homework_read` preserves recipient eligibility and archived snapshots.
- `record_vocabulary_mission` scores **finishing correct targets**, including recovery; neither this score nor stars/XP/merits is independent accuracy.
- Server-graded `activity_events` carry unique attempt_id, mission_id, occurrence_id, outcome, attempt_number, recovery, retry_used, support_level, unit, pathway, class, score/max_score. Existing indexed student/time and mission student/unit/pathway/time access is reused. Mission start/completion boundaries are applied. No per-student browser fetch, no response text is returned.
- Ten planned targets: one first non-recovery, non-retry record per occurrence; each valid correct unassisted (support_level=none) record earns 1; valid assisted or incorrect records earn 0. Distinct targets must match Set membership or linked revision plan when available. Multi-slot responses are server-marked as one response. Matching measures the primary evidence pair only: the source locks a correct pair on its first check; other pairs are formative and cannot earn extra marks. Historical full-grid accuracy is not available and is not claimed.
- A completed mission with missing, contradictory, duplicate, wrong-class, out-of-window or unverifiable first evidence contributes no numerical mark; it still counts for existing completion. Completed but missing evidence is **Insufficient evidence**, not 0. A valid all-incorrect mission is 0/10. Earliest qualifying evidence is ordered by completion timestamp then UUID (stable tie-break), capped before scoring; no later replacement or highest-score selection.
- Ordinary missions have no direct homework assignment ID. They are attributed by the same existing eligibility/time window, requiring the mission to have started after assignment and event class to match. Explicit revision linkage wins. If the mission is selected by another eligible overlapping assignment's first required evidence, it is ambiguous and both marks are withheld; an earlier already-fulfilled assignment does not block later evidence. Additional practice is never substituted. Exact target rounds have explicit assignment/attempt links; exactly ten planned questions can be marked, variable-length rounds have no valid /10 equivalence. Verified adaptive accelerated completions can represent multiple stages of ten questions; they count for completion but are not silently converted to /10. These limitations are intentional; a new assessment model would be outside scope.
- If all selected completed missions are verifiable and fewer than required, show provisional accuracy out of completed activities; final field stays blank. A learner with no completed missions has no mark. Only completed/late with all required missions verified receives a final /10, /20, /30, /40. Class average uses eligible final marks only, including genuine 0. Transferred/inactive recipients retain historic evidence, are identified and excluded from current class totals per existing completion logic; combined final requires both assignments' eligible recipients. Archived snapshots remain authoritative; disagreement between reconstructed and frozen counts fails closed.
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

5/5 currently qualifying missions verified; two assignment finals, one provisional, one combined /40 final in G9 ESL 4. No personally identifying output, no student records or assignments modified. Zero qualifying missions is not zero marks. The read-only query is included in docs for reproduction; it does not install the function.

## Security and release gate

Additive read-only RPC `homework_practice_marks(uuid[])`: explicit active staff role/password gate, existing `private.homework_can_manage` owner/class restrictions, one or two distinct vocabulary assignments in the same class. Empty/invalid identifiers denied; anon execute revoked; student authenticated invocation denied; private helper execute revoked. No other permissions or schema changed. Existing completion RPC remains untouched and is the authoritative completion status. UI gracefully handles unavailable RPC before backend deployment.

Do not apply SQL to production, merge, or deploy until teacher approves. Apply the additive migration first and verify RPC grants/ownership/read-only behavior in staging; rollback by dropping only the two new functions (public RPC first), then revert the frontend through existing immutable rollback. No data migration, destructive statements, AI, writing, XP, merits or moderated assessment changes. No paid service. Use synthetic QA only.
