#!/usr/bin/env python3
"""Check that every file in results/ is accounted for in docs/results-index.md.

A file is accounted for when its label, without a trailing " seed N", matches the pattern of a row of the index
(`*` matches any text) and that row names a section that exists in docs/findings.md. Exits 1 otherwise.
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

rows = []  # (pattern, section)
for line in index.splitlines():
    cells = [c.strip() for c in line.strip().strip("|").split("|")]
    if len(cells) >= 5 and cells[0].startswith("`") and cells[0].endswith("`"):
        rows.append((cells[0].strip("`"), cells[-1]))

problems = []
for pattern, section in rows:
    if section not in headings:
        problems.append(f"index row `{pattern}` names a section that is not in docs/findings.md: {section}")

used = set()
for path in sorted((root / "results").glob("*.json")):
    try:
        label = json.loads(path.read_text()).get("label", "")
    except (OSError, ValueError) as e:
        problems.append(f"results/{path.name}: unreadable ({e})")
        continue
    short = re.sub(r"\s*\bseed \d+\b", "", label).strip()
    hit = next((p for p, _ in rows if fnmatch.fnmatchcase(short, p)), None)
    if hit is None:
        problems.append(f"results/{path.name}: label {label!r} matches no row of docs/results-index.md")
    else:
        used.add(hit)

for pattern, _ in rows:
    if pattern not in used:
        print(f"note: index row `{pattern}` matches no result file")

if problems:
    print("\n".join(problems))
    print("Add a row to docs/results-index.md (and a section to docs/findings.md); do not delete result files unasked.")
    sys.exit(1)
print(f"all result files are in the index ({len(rows)} families)")
