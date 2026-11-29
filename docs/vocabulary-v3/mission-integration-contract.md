# Adaptive mission integration contract (draft)
Production remains unchanged. Pilot only Unit 4 Meaning/Context, explicit opt-in for unopened sets.
## Issuance
Use the existing student advisory lock and set row lock. Bind each challenge to student, unit, pathway, set, membership snapshot, route version, stage and server-issued mission ID. Persist ten distinct assigned question identities with expected question family and context/variant. Never expose marking answers. Resume the same assignment; abandonment cannot erase failed challenge eligibility. Existing sets and legacy calls retain current behavior.
## Attempts
Accept only the assigned question identity and authenticated owner. Serialize attempt recording with settlement; derive first response from persisted attempts, not request flags. Mark with existing curated server marking. Disable hints/reveal/retry in challenge UI; any server-provided assistance invalidates challenge eligibility. Existing client-accessible content means this is not a secure examination and cannot prove absence of external assistance. Require distinct target coverage and separate Recall/Mastery prompt identities.
## Settlement
In one transaction lock mission and set, verify open identity and membership snapshot, evaluate persisted evidence, settle once. Recall success permits Mastery; failure routes to standard Recognise. Mastery success records separate verified accelerated completion, not fabricated lower-stage passes; failure routes to supported learning. Preserve all prior attempts and rewards. Do not enable accelerated completion until merit predicates and reporting recognize the distinct evidence.
## Release gates
Test concurrent start/attempt/settlement, duplicate submissions, stale missions, changed membership, abandoned challenge, unauthorized target, wrong question family, hint/retry, legacy client, rollback, reward parity and UI recovery. No deployment before gates pass.
