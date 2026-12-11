#!/usr/bin/env python3
"""Check that every file in results/ is accounted for in docs/results-index.md.

Files are read from results/ and results/archive/. A file is accounted for when its label, without a trailing " seed N", matches the pattern of a row of the index
(`*` matches any text) and that row names a section that exists in docs/findings.md. The row's `Where` column
(`results`, `archive` or `both`) must agree with the folder the file is in. Exits 1 otherwise.
AGENTS.md: a result file nobody refers to is data nobody can interpret.
"""
import fnmatch
import json
import pathlib
import re
import sys

root = pathlib.Path(__file__).resolve().parent.parent
index = (root / "docs/results-index.md").read_text()
headings = {m.group(1).strip() for m in re.finditer(r"^#{2,3} (.+)$", (root / "docs/findings.md").read_text(), re.M)}

rows = []  # (pattern, section, where)
for line in index.splitlines():
    cells = [c.strip() for c in line.strip().strip("|").split("|")]
    if len(cells) >= 5 and cells[0].startswith("`") and cells[0].endswith("`"):
        rows.append((cells[0].strip("`"), cells[-1], cells[-2]))

problems = []
for pattern, section, where in rows:
    if where not in ("results", "archive", "both"):
        problems.append(f"index row `{pattern}`: Where must be results, archive or both, not {where!r}")
    if section not in headings:
        problems.append(f"index row `{pattern}` names a section that is not in docs/findings.md: {section}")

used = set()
paths = [("results", p) for p in sorted((root / "results").glob("*.json"))]
paths += [("archive", p) for p in sorted((root / "results/archive").glob("*.json"))]
for folder, path in paths:
    shown = f"results/{path.name}" if folder == "results" else f"results/archive/{path.name}"
    try:
        label = json.loads(path.read_text()).get("label", "")
    except (OSError, ValueError) as e:
        problems.append(f"{shown}: unreadable ({e})")
        continue
    short = re.sub(r"\s*\bseed \d+\b", "", label).strip()
    hit = next((r for r in rows if fnmatch.fnmatchcase(short, r[0])), None)
    if hit is None:
        problems.append(f"{shown}: label {label!r} matches no row of docs/results-index.md")
    else:
        used.add(hit[0])
        if hit[2] in ("results", "archive") and hit[2] != folder:
            problems.append(f"{shown}: the row `{hit[0]}` says Where = {hit[2]}, but the file is in {folder}")

for pattern, _, _ in rows:
    if pattern not in used:
        print(f"note: index row `{pattern}` matches no result file")

if problems:
    print("\n".join(problems))
    print("Add a row to docs/results-index.md (and a section to docs/findings.md); do not delete result files unasked.")
    sys.exit(1)
print(f"all result files are in the index ({len(rows)} families)")
