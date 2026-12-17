# Writing homework: disabled contract candidate

**Not a production migration.** It must remain in this candidate location until isolated database, full existing homework/vocabulary regressions, secure client integration, privacy approval and actual synthetic browser acceptance are complete. No production rows or secrets are changed.

## Decisions

- Reuses homework_assignments, homework_recipients, existing ownership, eligibility, archive snapshots, and retention version linkage. One explicit, durable version linked to the exact assignment completes it, including an unassessed version. Revisions never increase the completion count. Prompt matching never counts.
- Vocabulary rows retain the original required fields and vocabulary progress calculation; writing rows require app, exact task snapshot, stable ID and version. The old vocabulary revision route rejects writing assignments.
- The existing retention policy must be enabled AND a new homework_enabled flag explicitly approved before creation or new linked submissions. Both default disabled; disabling retention automatically clears the separate homework gate so re-enabling retention never silently reactivates writing homework. No live activation is authorised here.
- Retention/student-role gates and protected exam checks remain unchanged. Submission locks the assignment and recipient membership/class to serialise with closure and transfers. Homework delete rejects writing records, preserving historical evidence.
- Existing app clients still need explicit assignment context from an authorised student homework view; no client can derive an assignment ID from prompt text. Task snapshot and revision lineage must use exact stable IDs. Old cached clients must not display or start vocabulary actions against writing rows; activation is blocked until all client routes are updated.
- Fixture uses synthetic profiles and schema subset; the vocabulary progress function is a deterministic stub. It exercises real candidate SQL, not a full production schema replay. A complete disposable migration-chain test, actual vocabulary parity, concurrent closure/submission and transfer tests are still required.
- Next: integrate the Homework Centre composer, recipient management, student assignment launch, exact task selection/locked context in all three apps, completion label (one submission rather than missions), notifications and review filter. Verify disabled gate and non-leakage before any production deployment. No new paid service or competing assignment manager.

## Integrated application path (still disabled)

The existing composer adds a writing type and teacher-defined immutable task snapshot only when the frontend retention policy and authenticated server status both permit it. The student Homework Centre uses the same assignment list, deadline, membership and archive views; the shared writing assignment screen loads the exact authorised assignment from homework_read, then submits via the established version controller. A single submission completes the assignment, without requesting AI feedback. All three genres share this screen; the standalone practice apps and externally hosted Essay frame do not yet consume assignment context. No genuine student activation is requested. Browser fixture tests drive the existing composer and submission view using synthetic RPC responses; they do not replace real database/browser integration and full migration-chain validation.

The existing student notification feed now dispatches writing completion evidence without altering its vocabulary calculation. Vocabulary-specific student intelligence filters out writing assignments rather than interpreting them as null-unit vocabulary missions. Full real-schema regression remains required.
