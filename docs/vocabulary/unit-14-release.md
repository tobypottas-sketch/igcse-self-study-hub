# Unit 14 — Medical Care Release Notes

- **Unit:** 14 (`Medical Care`)
- **Authoritative targets:** 46 (exact source order from `0511_UNIT_14.docx`, British English, retaining both `antibiotic` and `antibiotics` as distinct targets)
- **Registry configuration:** `expectedWords: 46` in `content/vocabulary/unit-registry.js`
- **All 6 pathways LIVE:** Meaning (`42/46`), Context (`42/46`), Word Families (`34/46` natural families), Paraphrasing (`46/46`), Precision & Use (`46/46`), Spelling & Recall (`46/46`)
- **Legitimate exclusions:**
  - `infected`, `offended`, `firmly`, `rapidly` excluded from 4-option same-POS Match/Context stages (authoritative list contains only 2 adjectives and 2 adverbs).
  - 12 multi-word/single-form terms (`casualty ward`, `antiseptic`, `antibiotic`, `germs`, `hygiene practice`, `breakthrough`, `household`, `era`, `hygiene standards`, `antibiotics`, `hygiene awareness`, `handwashing`) excluded from Word Families.
- **Publication SQL (apply in order after approval):**
  1. `docs/vocabulary-content-updates/unit-14-sync-chunk-1.sql`
  2. `docs/vocabulary-content-updates/unit-14-sync-chunk-2.sql`
  3. `docs/vocabulary-content-updates/unit-14-sync-chunk-3.sql`
  4. `docs/vocabulary-content-updates/unit-14-sync-chunk-4.sql`
  5. `docs/vocabulary-content-updates/unit-14-sync-chunk-5.sql`
  6. `docs/vocabulary-content-updates/unit-14-set-membership.sql`
  7. `supabase/migrations/20261214120000_vocabulary_battle_unit_14_range.sql` + redeploy `vocabulary-battles`
