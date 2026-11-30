#!/usr/bin/env python3
"""Checks of the symbol handling in scripts/md2tex.py. Run by `make test`."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from md2tex import convert, inline  # noqa: E402

cases = {
    "a grid of 2^32 points": r"$2^{32}$",
    "1.44 x 0.76 = 1.09": r"$1.44 \times$ 0.76",
    "(instruction ratio) x (kd IPC)": r"\times",
    "expected O(log n) time": r"$O(\log n)$",
    "O(log n + eps^(1-d) + k)": r"\varepsilon^{1-d}",
    "the `down` link and 50% of file_name": r"\code{down}",
    "about 50% of a_b": r"50\%",
    "see [the site](https://example.com/a_b)": r"\href{https://example.com/a_b}{the site}",
    "locate ≤ 2 → done ≈ 3": r"\ensuremath{\leq}",
    "**[YOU]** check": r"\textbf{[YOU]}",
    # the Docs export escapes markdown characters: they are unescaped, not typeset as backslashes
    r"**\[YOU\]** check": r"\textbf{[YOU]}",
    r"about O(log\_4(ns/B)) blocks": r"$O(\log_{4}(ns/B))$",
    r"file\_name": r"file\_name",
    r"&#91;embedded content: a chart\]": r"[embedded content: a chart]",
    r"a \* b \* c": r"a * b * c",
}
bad = [(s, want, inline(s)) for s, want in cases.items() if want not in inline(s)]
for s, want, got in bad:
    print(f"FAIL {s!r}: wanted {want!r} in {got!r}")
doc = convert("# T\n\n## 1. Intro\n\ntext 2^32\n\n| a | b |\n|---|---|\n| x | 1.5 |\n\n- one\n  - two\n1. three\n")
for need in (r"\section{Intro}", r"\begin{tabular}{lr}", r"\begin{itemize}", r"\end{document}"):
    if need not in doc:
        bad.append(need)
        print("FAIL document lacks", need)
sys.exit(1 if bad else 0)
