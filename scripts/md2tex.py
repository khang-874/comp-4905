#!/usr/bin/env python3
"""Turn the report's Markdown (an export of the Claude Docs draft, or docs/report-draft.md) into a LaTeX document.

    python3 scripts/md2tex.py report.md -o docs/report.tex      # then: latexmk -pdf docs/report.tex

Handles headings, paragraphs, bold, italics, code spans and fences, bullet and numbered lists (nested), pipe tables,
links, block quotes. Symbols are typeset as maths: "2^32" -> $2^{32}$, "1.44 x 0.76" -> $1.44 \\times 0.76$,
"O(log n)" -> $O(\\log n)$, "log_2" -> $\\log_{2}$, and the Unicode signs (approx, <=, >=, x, ->, +-) become maths too.
Charts of the Docs draft are not in a Markdown export; they stay out. No TeX is needed to run this script.
"""
import argparse
import re
import sys

PREAMBLE = r"""\documentclass[11pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{lmodern,microtype,amsmath,amssymb,booktabs,longtable,array,graphicx,xcolor,enumitem,textcomp}
\usepackage[a4paper,margin=2.4cm]{geometry}
\usepackage[hidelinks]{hyperref}
\usepackage{url}
\setlength{\parskip}{0.5em}\setlength{\parindent}{0pt}
\setlist{itemsep=0.1em,topsep=0.3em}
\newcommand{\code}[1]{\texttt{\small #1}}
\sloppy
"""

UNI = {"≈": r"\ensuremath{\approx}", "≤": r"\ensuremath{\leq}", "≥": r"\ensuremath{\geq}", "×": r"\ensuremath{\times}",
       "→": r"\ensuremath{\rightarrow}", "±": r"\ensuremath{\pm}", "≠": r"\ensuremath{\neq}", "–": "--", "—": "---",
       "‘": "`", "’": "'", "“": "``", "”": "''", "…": r"\ldots{}", "µ": r"\ensuremath{\mu}", "−": r"\ensuremath{-}"}
ESC = {"&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_", "{": r"\{", "}": r"\}", "~": r"\textasciitilde{}",
       "^": r"\textasciicircum{}", "\\": r"\textbackslash{}", "<": r"\textless{}", ">": r"\textgreater{}"}


def esc(s):
    return "".join(ESC.get(c, c) for c in s)


def math_inner(s):
    """The inside of an O(...) or exponent, typeset as maths."""
    s = re.sub(r"\^\(([^)]*)\)", r"^{\1}", s)
    s = re.sub(r"\blog_(\w+)", r"\\log_{\1}", s)
    s = re.sub(r"\blog\b", r"\\log", s)
    s = re.sub(r"\beps\b", r"\\varepsilon", s)
    s = s.replace("*", r"\cdot ")
    return s


def inline(text):
    """Inline Markdown to LaTeX."""
    hold = []

    def keep(latex):
        hold.append(latex)
        return f"\x00{len(hold) - 1}\x00"

    # code spans first: their text is literal
    text = re.sub(r"`([^`]+)`", lambda m: keep(r"\code{" + esc(m.group(1)) + "}"), text)
    # the Docs export escapes markdown characters (\[ \] \_ \* ...) and writes "[" as &#91;: undo that, so the
    # characters are typeset as themselves. Brackets and asterisks are held back so that no later rule reads them.
    text = text.replace("&#91;", "\x01").replace("&#93;", "\x02")

    def unescape(m):
        c = m.group(1)
        if c in "[]*`":
            return keep(c)
        return keep(esc(c)) if c == "\\" else c

    text = re.sub(r"\\([\\`*_{}\[\]()#+\-.!|<>~])", unescape, text)
    text = text.replace("\x01", keep("[")).replace("\x02", keep("]"))
    # links [text](url); in-document anchors keep only the text
    def link(m):
        label, url = m.group(1), m.group(2)
        if url.startswith("#"):
            return label
        return keep(r"\href{" + url.replace("%", r"\%").replace("#", r"\#") + "}{") + label + keep("}")

    text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", link, text)
    # maths: O(...), 2^32, 10^-3, log_2, "a x b"
    text = re.sub(r"\bO\(([^()]*(?:\([^()]*\)[^()]*)*)\)", lambda m: keep(r"$O(" + math_inner(m.group(1)) + ")$"), text)
    text = re.sub(r"\b(\d+)\^(-?\d+)\b", lambda m: keep(f"${m.group(1)}^{{{m.group(2)}}}$"), text)
    text = re.sub(r"\blog_(\w+)\b", lambda m: keep(f"$\\log_{{{m.group(1)}}}$"), text)
    num = r"\d[\d,]*(?:\.\d+)?"
    text = re.sub(rf"(?<![\w.])({num}) x (?=[\d(])", lambda m: keep(f"${m.group(1)} \\times$ "), text)
    text = re.sub(r"(\)) x (?=[\d(])", lambda m: m.group(1) + keep(r" $\times$ "), text)
    # emphasis (not underscores: identifiers use them)
    text = re.sub(r"\*\*([^*]+)\*\*", lambda m: keep(r"\textbf{") + inline_plain(m.group(1), keep) + keep("}"), text)
    text = re.sub(r"(?<![*\w])\*([^*\n]+)\*(?![*\w])", lambda m: keep(r"\emph{") + inline_plain(m.group(1), keep) + keep("}"), text)
    text = inline_plain(text, keep)
    return re.sub(r"\x00(\d+)\x00", lambda m: hold[int(m.group(1))], text)


def inline_plain(text, keep):
    out = []
    for part in re.split(r"(\x00\d+\x00)", text):
        if part.startswith("\x00"):
            out.append(part)
            continue
        part = "".join(UNI.get(c, esc(c)) if (c in UNI or c in ESC) else c for c in part)
        out.append(part)
    return "".join(out)


def is_numeric(cell):
    return bool(re.fullmatch(r"[\s<>~+\-]*[\d][\d,.]*\s*(?:%|[a-zA-Z]{0,4})?", cell.strip())) or cell.strip() in {"-", ""}


def table(rows):
    head, body = rows[0], rows[2:]
    ncol = len(head)
    spec = "".join("r" if body and all(is_numeric(r[i]) for r in body if i < len(r)) and i > 0 else "l" for i in range(ncol))
    fmt = lambda r: " & ".join(inline(c) for c in (r + [""] * ncol)[:ncol]) + r" \\"
    size = r"\scriptsize" if ncol >= 8 else (r"\footnotesize" if ncol >= 5 else r"\small")
    lines = [r"\begin{center}", size, r"\begin{tabular}{" + spec + "}", r"\toprule", fmt(head), r"\midrule"]
    lines += [fmt(r) for r in body] + [r"\bottomrule", r"\end{tabular}", r"\end{center}"]
    if ncol >= 8:
        lines[2:3] = [r"\resizebox{\textwidth}{!}{%", r"\begin{tabular}{" + spec + "}"]
        lines[-2:] = [r"\end{tabular}}", r"\end{center}"]
        lines.insert(2, "")  # keep \scriptsize out of the way of resizebox
    if BODY_MODE:  # two-column paper: a full-width float; text columns wrap, numeric ones stay narrow
        ntext = spec.count("l")
        w = f"{0.9 / max(ntext, 1):.3f}" if ntext else "0.2"
        cols = "".join(r">{\raggedright\arraybackslash}p{" + w + r"\textwidth}" if c == "l" else "r" for c in spec)
        if ntext == ncol and ncol <= 3:
            cols = "".join(r">{\raggedright\arraybackslash}p{" + f"{0.9 / ncol:.3f}" + r"\textwidth}" for _ in spec)
        if ntext <= 1:  # mostly numbers: fits as is, scaled down if needed
            return "\n".join([r"\begin{table*}[t]", r"\centering", r"\scriptsize", r"\resizebox{\textwidth}{!}{%",
                              r"\begin{tabular}{" + spec + "}", r"\toprule", fmt(head), r"\midrule"]
                             + [fmt(r) for r in body] + [r"\bottomrule", r"\end{tabular}}", r"\end{table*}"])
        return "\n".join([r"\begin{table*}[t]", r"\centering", r"\footnotesize", r"\begin{tabular}{" + cols + "}",
                          r"\toprule", fmt(head), r"\midrule"] + [fmt(r) for r in body]
                         + [r"\bottomrule", r"\end{tabular}", r"\end{table*}"])
    return "\n".join(lines)


BODY_MODE = False


def convert(md, body_only=False):
    lines = md.splitlines()
    out, i, title = [], 0, None
    list_stack = []  # (indent, env)

    def close_lists(to=0):
        while len(list_stack) > to:
            out.append(r"\end{" + list_stack.pop()[1] + "}")

    para = []

    def flush():
        if para:
            out.append(inline(" ".join(s.strip() for s in para)))
            out.append("")
            para.clear()

    while i < len(lines):
        ln = lines[i]
        if ln.strip().startswith("```"):
            flush(); close_lists()
            code = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i]); i += 1
            out += [r"\begin{small}", r"\begin{verbatim}"] + code + [r"\end{verbatim}", r"\end{small}", ""]
            i += 1
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", ln)
        if m:
            flush(); close_lists()
            level, text = len(m.group(1)), m.group(2).strip()
            if level == 1 and title is None:
                title = text
            else:
                numbered = re.match(r"^\d+(\.\d+)*\.?\s+", text)
                text = re.sub(r"^\d+(\.\d+)*\.?\s+", "", text)
                cmd = {1: "section", 2: "section", 3: "subsection"}.get(level, "subsubsection")
                out.append("\\" + cmd + ("" if numbered else "*") + "{" + inline(text) + "}")
                out.append("")
            i += 1
            continue
        if ln.lstrip().startswith("|") and i + 1 < len(lines) and re.match(r"^\s*\|[\s:|-]+\|\s*$", lines[i + 1]):
            flush(); close_lists()
            rows = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                rows.append([c.strip() for c in re.split(r"(?<!\\)\|", lines[i].strip().strip("|"))])
                i += 1
            out += [table(rows), ""]
            continue
        m = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)$", ln)
        if m:
            flush()
            indent, marker, text = len(m.group(1)), m.group(2), m.group(3)
            env = "enumerate" if marker[0].isdigit() else "itemize"
            while list_stack and list_stack[-1][0] > indent:
                out.append(r"\end{" + list_stack.pop()[1] + "}")
            if not list_stack or list_stack[-1][0] < indent:
                list_stack.append((indent, env)); out.append(r"\begin{" + env + "}")
            out.append(r"\item " + inline(text))
            i += 1
            continue
        if list_stack and ln.startswith((" ", "\t")) and ln.strip():
            out[-1] += " " + inline(ln.strip())  # a continuation line of the last item
            i += 1
            continue
        if ln.startswith(">"):
            flush(); close_lists()
            q = []
            while i < len(lines) and lines[i].startswith(">"):
                q.append(lines[i].lstrip("> ")); i += 1
            out += [r"\begin{quote}", inline(" ".join(q)), r"\end{quote}", ""]
            continue
        if re.match(r"^(-{3,}|\*{3,})\s*$", ln):
            flush(); close_lists(); out.append(r"\bigskip\hrule\bigskip"); i += 1
            continue
        if not ln.strip():
            flush(); close_lists()
        else:
            if list_stack:
                close_lists()
            para.append(ln)
        i += 1
    flush(); close_lists()
    if body_only:
        return "\n".join(out) + "\n"
    head = PREAMBLE + "\\title{" + inline(title or "Report") + "}\n\\author{}\n\\date{}\n"
    return head + "\\begin{document}\n\\maketitle\n\n" + "\n".join(out) + "\n\\end{document}\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("markdown")
    ap.add_argument("-o", "--output", default="-")
    ap.add_argument("--body", action="store_true", help="only the sections, no preamble or title (for paper/main.tex)")
    a = ap.parse_args()
    global BODY_MODE
    BODY_MODE = a.body
    tex = convert(open(a.markdown, encoding="utf-8").read(), body_only=a.body)
    if a.output == "-":
        sys.stdout.write(tex)
    else:
        open(a.output, "w", encoding="utf-8").write(tex)


if __name__ == "__main__":
    main()
