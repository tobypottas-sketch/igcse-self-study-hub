# Assessment Centre: release and school pilot protocol

## Production gate

- Review exact PR head, all applicable workflow conclusions, authenticated teacher/student browser journey, disposable database scenario, full existing regression, and immutable release verification.
- No real school student activation on deployment. Keep ASSESSMENT_CENTRE_ENABLED=false, SUPERVISED_ASSESSMENT_ENABLED unset/false and approved_classes empty.
- The Edge Function defaults to administrator-only sandbox mode after deployment. Sandbox scope is checked for every session operation; no genuine class, reward, mission, homework or mastery data is written. SUPERVISED_ASSESSMENT_SANDBOX_ENABLED=false disables even this surface.
- Apply only the reviewed exact candidate SQL as a tracked migration; then install the deadline scheduler (pg_cron once per minute). Verify function privilege revocations, the private schema, RLS on every private table, zero approved classes, and job registration. Do not enable genuine students.
- Deploy Edge Function with its exact relative dependencies; verify unauthenticated and ordinary student sandbox requests are denied, and an administrator can use the sandbox. Publish via the existing immutable Pages workflow, not an in-place overwrite.
- Rollback: disable assessment flags, disable scheduler, retain all historical evidence and existing release bundles. No deletion of results.

## Approval and pilot

The baseline and follow-ups are planned for weeks 0, 2, 4, 6, 8 and 10. Week 8 is the immediate endpoint and week 10 the delayed endpoint. Treat class dates as local China time. The teacher moderates every draft, including explicit permitted spelling variants and equivalent benchmark coverage. Use reusable exact snapshots for matched comparisons; independent unseen parallel-form validation and Cambridge-style transfer are optional additional assessments, not inferred from Hub practice.

Use consistent instructions, duration and supervision, and provide approved accommodation through a specifically authorised separate sitting with extended time, where appropriate. Do not automatically penalise absences, network problems or advisory integrity events. Make-up evidence is linked to its original session and is retained separately; absence and incomplete outcomes are not zeros. Collect observed Hub activity separately from independent outcome assessment.

No real assessment may start until administrator acceptance and required school approval. For any balanced comparison groups, obtain school authorisation and agree allocation, comparable practice time and analysis before collecting data. Never claim causal learning gains from observational associations alone. Use aggregate CSV or printable SLT report, not the identifiable teacher-private student table. Report missing outcomes, sample sizes, uncertainty and negative/inconclusive results. External exposure cannot be observed by the Hub.
