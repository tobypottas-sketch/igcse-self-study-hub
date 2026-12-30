# Homework Centre Phase 1

Teachers publish Vocabulary Builder assignments to their active classes, select the whole eligible class or named students, and monitor verified mission progress. Students open My Homework from the Hub and launch the normal Vocabulary pathway. The assignment title, instructions and deadline can be changed after publication. Change the unit, pathway or target by cancelling the old assignment and publishing a replacement.

## Evidence and permissions

- Standard credit comes from server-settled pathway missions linked to matching completed server-issued starts. Mixed practice, diagnostic work, and preview activity are excluded. A verified accelerated challenge counts as one mission at the timestamp of its committed Mastery settlement. Recall alone does not count.
- Publication is the inclusive lower bound for completion, including when a teacher explicitly adds a recipient later. Starting a mission before publication is allowed if completion occurs afterward. The same mission may satisfy overlapping assignments independently.
- Deadlines use Asia/Shanghai in the UI and timestamptz in the database. Completion exactly at the deadline is on time. A deadline extension recalculates whether the existing completion was on time.
- Transfers preserve assignment history and freeze the evidence window at the original membership end. Cancellation and archival also close the evidence window. Archiving an overdue assignment closes outstanding work, so use it only after the late-submission window has ended.
- An active teacher must own the assignment and still have access to the class. Active administrators can manage any assignment. A student sees only their own rows. Authenticated clients have no direct access to homework tables. RPCs return homework counts and status without returning individual learning events.
- No homework operation awards XP or merits, writes learning history, or posts to Microsoft Teams. Existing writing assignments are independent.

## Release

1. Verify the authenticated Supabase integration workflow and browser checks on the draft head.
2. After release approval, apply the additive migration to production and verify the RPC catalogue and grants.
3. Merge the approved frontend and verify the Pages deployment. Validate visibility with approved test accounts.
4. To roll back the frontend, revert the release commit. Retain assignment and audit data. If the backend needs to be disabled, revoke authenticated execution of the five homework RPCs. Restore grants after fixing the issue. The Hub homepage treats an unavailable homework count as optional.

The isolated workflow reuses the existing Ubuntu 24.04 and pinned Supabase CLI runner. It exercises the actual authenticated adaptive journey and standard settlement, with homework reads against both.
