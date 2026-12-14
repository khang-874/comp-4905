# The paper (IEEEtran, conference format) and the report (Honours Project format)

Two front ends share one text. `main.tex` is the IEEE conference version; `report.tex` is the version for submission,
in the format of the SCS Honours Project FAQ (title page, abstract, acknowledgements, contents, lists of figures and
tables, 12 pt at 1.5 spacing, author-year references). Both `\input` `abstract.tex` and `sections.tex`, so edit the text
there once. Only the report has `acknowledgements.tex` and the related-work subsection `related.tex` (through the
`\relatedwork` hook at the end of the Background section, empty in `main.tex`). Build the report with
`make paper-report`; output `paper/out/report.pdf`.

`main.tex` is the source of truth from now on; `docs/report-draft.md` is where the text started.
`sections.tex`, `abstract.tex` and `appendix.tex` were generated once by
`python3 scripts/md2tex.py docs/report-draft.md --body` and are edited by hand. Do not regenerate them over edits.

- Build once: `make paper` (needs `latexmk`). Live rebuild on save: `make paper-watch`.
- Output: `paper/out/main.pdf`. `IEEEtran.cls` and `IEEEtran.bst` are vendored, so only a TeX Live base is needed.
- Cite with `\cite{eppstein2008skip}`; add entries to `references.bib`.
