# The report's [YOU] and [CHECK] notes, taken out of the draft for now

**Abandoned (2026-12-14).** The report is now the LaTeX paper in `paper/`; these notes refer to the old Claude Docs
draft and are not tracked any more. Kept for history only.

Taken out of the Claude Doc "Skip quadtree cache efficiency: draft report" (and so out of `docs/report-draft.md`) on
2026-12-03, at the owner's request, to read the report without them. Nothing here is resolved: each note is still open.
To put one back, insert its text where the "Where" column says; the section numbers are those after the 2026-12-03
reordering. The doc's version history also holds rev 92, the last version with all of them.
**[YOU]** = only the author can supply or decide it; **[CHECK]** = a claim to verify.

## [YOU]

| Where | The note |
|---|---|
| Header, after "(the same text is `docs/report-draft.md`)." | Rewrite it in your own words. **[YOU]** marks what only you can supply or decide; **[CHECK]** marks a claim to verify. |
| Abstract, end | **[YOU]** check that these are the claims you want in the abstract. |
| 1. Introduction, a paragraph of its own | **[YOU]** Motivation: why cache behaviour matters for pointer-based spatial structures, and the application the supervisor had in mind. The plan asked "which application" and it was never answered; map windows, nearest neighbour and LiDAR-style queries are what the application benchmark mimics. |
| 2. Background, "Where we differ from the paper", end | **[YOU]** say whether that is acceptable; it was never confirmed with the supervisor. |
| 4. Analysis, first paragraph, end | **[YOU]** ask the supervisor whether a proved I/O bound is expected or whether this measured analysis is enough. |
| 5. Method, "Machines" (the fact stays in the text; only the marker went) | **[YOU]** the plan's step 0 check, reproducing one laptop result on the PC, was not done. |
| 6.2 The layout, on the hardware, the L1 gap bullet, end | **[YOU]** say "unexplained" or spend time on it; a first test is a locate loop over a plain array of the same footprint. |
| 6.6 Updates, tombstone paragraph, end | **[YOU]** decide the default threshold (0.5 is provisional) and whether to present the tombstone as a bounded gain. |
| 7. Discussion, "Threats to validity" (only the marker went) | Threats to validity **[YOU]**: |
| 8. Future work, end | **[YOU]** pick the three that matter. |
| 10. Use of AI, last paragraph | **[YOU]** decide whether to attach the full transcript of the 2026-11-03 exchange as an appendix, whether before-and-after screenshots of the interface should go in the table, and whether your course asks for a statement on AI use in a particular form. |

## [CHECK]

| Where | The note |
|---|---|
| 2. Background, "Related work", end | **[CHECK]** the Foresight details against the paper before citing; only part of it was read. |
| 2. Background, "Why the reference tag is lighter", end | **[CHECK]** this comparison rests on the Foresight details flagged above, which were only partly read. |
| 4. Analysis, "Proved in the paper, not by us" | (Eppstein, Goodrich and Sun 2008, Section 5; **[CHECK]** the theorem numbers) |
| 4. Analysis, "Layout changes the constant, not the growth" | (Prokop 1999; Bender, Demaine and Farach-Colton 2000; **[CHECK]** the citations) |
| 4. Analysis, "Cache-oblivious or cache-aware?" | (… Frigo, Leiserson, Prokop and Ramachandran 1999, **[CHECK]** the citation) |
| 4. Analysis, "A proof for tower32 …", after its second sentence | **[CHECK]** the proofs were written by the author alone and nobody has read them. |
| 5. Method, "Data", end | **[CHECK]** the taxi licence wording; an agent wrote it and it was not verified. |
| 6.3 Against a kd-tree, "Honest summary" | (72 with the whole-cell shortcut's arrays, section 3.3; **[CHECK]** which figure applies to the tree of the comparison) |

## The section "Before you submit" (the last section, and its line in the contents)

1. **[YOU]** Read sections 1, 2 and 6 first; they hold the most judgement. Rewrite the abstract once the claims are settled.
2. **[CHECK]** The taxi licence wording, the Foresight citation and every number you copy. The tables can be regenerated with `scripts/hw5_table.py` and `scripts/sweep5_table.py`.
3. **[YOU]** Decide the tombstone default threshold, the move radius scaling, whether to fix the insert-operand seed artifact, and whether to explain the L1 gap and the 100,000-point erase time first.
4. Run `make fmt` where `clang-format` exists, then `make test` and `make e2e`.
5. Look at the Octree and Memory tabs yourself; they are checked only by tests and screenshots.
6. Two measurements were never made: step 0's reproduction on the PC, and 3D counters.
