# The paper (IEEEtran, conference format)

`main.tex` is the source of truth from now on; `docs/report-draft.md` is where the text started.
`sections.tex`, `abstract.tex` and `appendix.tex` were generated once by
`python3 scripts/md2tex.py docs/report-draft.md --body` and are edited by hand. Do not regenerate them over edits.

- Build once: `make paper` (needs `latexmk`). Live rebuild on save: `make paper-watch`.
- Output: `paper/out/main.pdf`. `IEEEtran.cls` and `IEEEtran.bst` are vendored, so only a TeX Live base is needed.
- Cite with `\cite{eppstein2008skip}`; add entries to `references.bib`.
