#!/usr/bin/env python3
"""Draw the paper's figures into paper/figures/ as vector PDFs.

    python3 -m venv .venv && .venv/bin/pip install matplotlib && .venv/bin/python scripts/make_figures.py

The numbers are copied from docs/findings.md (the section each figure names); change them there first.
"""
import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

OUT = os.path.join(os.path.dirname(__file__), "..", "paper", "figures")
plt.rcParams.update({"font.family": "serif", "font.size": 8, "axes.linewidth": 0.6, "pdf.fonttype": 42})
COL = {"kd": "#7f7f7f", "off": "#d98c3f", "on": "#2b6fa8"}  # one colour per series in every figure
COLW = 3.4  # IEEE column width, inches


def shortcut():
    """findings 'Separating the whole-cell shortcut from the layout': median ns per box query, side 0.1."""
    labels = ["uniform\n100k", "clustered\n100k", "uniform\n1M", "clustered\n1M"]
    kd = [7896, 45851, 140370, 1229827]
    off = [11070, 71981, 148577, 1270993]
    on = [6907, 7523, 30423, 40299]
    fig, ax = plt.subplots(figsize=(COLW, 2.1))
    w = 0.26
    for k, (name, vals, c) in enumerate([("kd-tree", kd, COL["kd"]), ("tower32, shortcut off", off, COL["off"]),
                                         ("tower32, shortcut on", on, COL["on"])]):
        ax.bar([i + (k - 1) * w for i in range(4)], vals, w, label=name, color=c, linewidth=0)
    ax.set_yscale("log")
    ax.set_xticks(range(4), labels)
    ax.set_ylabel("median ns per box query")
    ax.set_ylim(3000, 4e6)
    ax.spines[["top", "right"]].set_visible(False)
    ax.legend(frameon=False, fontsize=7, loc="upper left")
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "shortcut.pdf"))


def morton():
    """Morton (Z) order on a 4 x 4 grid; the quadrant of cells 4 to 7 is shaded."""
    def code(x, y):
        c = 0
        for b in range(2):
            c |= ((x >> b) & 1) << (2 * b) | ((y >> b) & 1) << (2 * b + 1)
        return c
    fig, ax = plt.subplots(figsize=(1.9, 1.9))
    pos = {code(x, y): (x, y) for x in range(4) for y in range(4)}
    ax.add_patch(plt.Rectangle((2, 0), 2, 2, color=COL["on"], alpha=0.18, linewidth=0))
    for c, (x, y) in pos.items():
        ax.text(x + 0.5, y + 0.5, str(c), ha="center", va="center", fontsize=8, zorder=3,
                bbox={"boxstyle": "circle,pad=0.15", "fc": "white", "ec": "none"})
    pts = [(pos[c][0] + 0.5, pos[c][1] + 0.5) for c in range(16)]
    ax.plot([p[0] for p in pts], [p[1] for p in pts], color=COL["kd"], linewidth=0.7, zorder=0)
    for i in range(5):
        ax.axhline(i, color="#444", linewidth=0.3 if i % 2 else 0.8)
        ax.axvline(i, color="#444", linewidth=0.3 if i % 2 else 0.8)
    ax.set_xlim(0, 4); ax.set_ylim(0, 4); ax.set_aspect("equal"); ax.axis("off")
    fig.tight_layout(pad=0.1)
    fig.savefig(os.path.join(OUT, "morton.pdf"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    shortcut()
    morton()
