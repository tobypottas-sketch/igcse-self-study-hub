# Vocabulary V3 — adaptive progression pilot (proposal, not runtime behaviour)

## Baseline
Each ten-word set requires five ten-question stages. Unit 4 Meaning and Context have four sets each: 400 questions on a perfect first pass. The current server trigger private.vocabulary_set_apply_mission advances after a fresh recovery attempt regardless of score, including final Maintain. Maintain is therefore completion, not necessarily verified mastery.

## Proposed bounded pilot
Start with Meaning and Context only. Existing active sets continue under their original contract; completed sets, granular evidence, XP and merits are never rewritten. New sets may opt into a versioned server-issued challenge. Begin with productive Recall (ten distinct targets, first response, no hints). A perfect score permits a separate typed Mastery transfer challenge covering the same ten targets using different prompts. Only perfect clean transfer qualifies for accelerated completion in this conservative pilot. Otherwise route to appropriate supported learning, preserving evidence; do not claim untested lower stages were individually passed. Keep a distinct accelerated evidence record. Do not change merit eligibility until the existing granular evidence and award predicates have been reconciled. Never accept client-supplied scores or route decisions.

Fast route: 20 questions per set, 160 for the two Unit 4 pathways, versus 400 (60% reduction). This is a design estimate, not measured savings. Standard and support route workload must be separately simulated; avoid adding mandatory diagnostic overhead to learners who need instruction. Provide a standard learning choice.

## Validation before implementation
Inspect actual generated prompts and accepted answers, including answer leakage, repeated fingerprints, cue strength, productive versus recognition mode, and target coverage. Validate server-issued mission identity, attempt marking, first-response and hint evidence, settlement idempotency, concurrent tabs, stale missions, membership versions and legacy clients. Distinguish verified mastery from completed-with-support. Test all routes, retries, reloads and rollback. Historical scores alone cannot establish counterfactual performance on a challenge never attempted; report only observed evidence and scenario estimates. No production migration or rollout until these checks pass.

## Reporting
Show overall progress, completed sets, current stage, selected-period questions and accuracy separately. Keep prior completion distinct from completion during homework. Do not conflate catalogue availability with student achievement.
