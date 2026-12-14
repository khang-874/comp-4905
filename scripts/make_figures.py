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
COL = {"kd": "#7f7f7f", "off": "#d98c3f", "on": "#2b6fa8", "pcl": "#5aa469", "v32": "#8a6bb1"}  # one colour per series
TREE = {"sqt": COL["on"], "kd": COL["kd"], "pcl": COL["pcl"]}
VARIANT = {"baseline": COL["kd"], "compact": COL["off"], "compact32": COL["v32"], "tower32": COL["on"]}
WIDE = 7.0  # IEEE page width, inches
COLW = 3.4  # IEEE column width, inches


def shortcut():
    """findings 'Separating the whole-cell shortcut from the layout': median ns per box query, side 0.1, exact queries
    (rows `exact` and `eps 0.0`), mean of seeds 1 and 2 (files 'step2 kd shortcut-on/off data seed 1, 2')."""
    labels = ["uniform\n100k", "clustered\n100k", "uniform\n1M", "clustered\n1M"]
    kd = [7910, 45905, 140465, 1230960]
    off = [12553, 67570, 140874, 1149265]
    on = [9572, 12178, 48387, 67323]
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


def ref():
    """The tagged 32-bit reference of `compact` and what it buys (backend/core/include/sqt/compact_quadtree.hpp)."""
    from matplotlib.patches import FancyArrowPatch, Rectangle
    fig, (a, b) = plt.subplots(2, 1, figsize=(COLW, 3.5), gridspec_kw={"height_ratios": [1.15, 1]})
    # (a) the reference and the two pools it points into
    a.set_xlim(0, 10); a.set_ylim(0, 5.2); a.axis("off")
    a.text(0, 5.0, "(a) a 32-bit reference", fontsize=8, weight="bold", va="top")
    a.add_patch(Rectangle((0.6, 3.5), 1.0, 0.8, fc=COL["off"], ec="k", lw=0.6))
    a.add_patch(Rectangle((1.6, 3.5), 5.0, 0.8, fc="white", ec="k", lw=0.6))
    a.text(1.1, 3.9, "tag", ha="center", va="center", fontsize=7)
    a.text(4.1, 3.9, "slot index (31 bits)", ha="center", va="center", fontsize=7)
    a.text(0.6, 4.45, "bit 31", fontsize=6, ha="center"); a.text(6.6, 4.45, "bit 0", fontsize=6, ha="center")
    for y, tag, name, size, c in [(1.9, "tag = 1", "leaf pool", "16-byte slots", COL["on"]),
                                  (0.3, "tag = 0", "internal-node pool", "64-byte slots", COL["kd"])]:
        a.add_patch(FancyArrowPatch((1.1, 3.5), (6.5, y + 0.55), arrowstyle="-|>", mutation_scale=7, lw=0.7, color="k",
                                    connectionstyle="arc3,rad=0.0"))
        mx, my = (1.1 + 6.5) / 2, (3.5 + y + 0.55) / 2
        a.text(mx, my, tag, fontsize=6.5, ha="center", va="center", bbox={"fc": "white", "ec": "none", "pad": 1})
        a.add_patch(Rectangle((6.5, y), 3.5, 1.1, fc=c, alpha=0.25, ec="k", lw=0.6))
        a.text(8.25, y + 0.7, name, ha="center", va="center", fontsize=6.5)
        a.text(8.25, y + 0.3, size, ha="center", va="center", fontsize=6.5)
    # (b) what one 64-byte cache line holds
    b.set_xlim(0, 10); b.set_ylim(0, 4); b.axis("off")
    b.text(0, 3.9, "(b) one 64-byte cache line", fontsize=8, weight="bold", va="top")
    b.text(0, 2.55, "baseline", fontsize=7, va="center")
    b.add_patch(Rectangle((2.4, 2.1), 7.2, 0.9, fc=COL["kd"], alpha=0.35, ec="k", lw=0.6))
    b.text(6.0, 2.55, "one leaf (64-byte node)", ha="center", va="center", fontsize=7)
    b.text(0, 1.0, "compact", fontsize=7, va="center")
    for i in range(4):
        b.add_patch(Rectangle((2.4 + i * 1.8, 0.55), 1.8, 0.9, fc=COL["on"], alpha=0.35, ec="k", lw=0.6))
        b.text(3.3 + i * 1.8, 1.0, "leaf", ha="center", va="center", fontsize=7)
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "ref.pdf"))


def _clean(ax):
    ax.spines[["top", "right"]].set_visible(False)


def perlevel():
    """(a) nodes visited and blocks touched by one locate; (b) L1 misses per skip level of one locate.
    (a): findings 'Baseline: where the misses of one point location come from' and 'Compact32 and tower32'
    (100,000 uniform points; the counts do not depend on the machine model).
    (b): sqt_bench --n 100000 --alloc arena --variant baseline,tower32 --mode breakdown on the laptop model
    (L1 48 KiB), findings 'Baseline: where the misses of one point location come from'."""
    base = [2.09, 2.1, 2.09, 2.09, 2.05, 2.03, 1.93, 1.78, 1.54, 1.32, 0.87, 0.53, 0.24, 0.08, 0.02, 0, 0, 0, 0]
    tower = [1.33, 1.04, 1.04, 1.03, 1.01, 0.98, 0.85, 0.76, 0.47, 0.35, 0.16, 0.07, 0.02, 0, 0, 0, 0, 0, 0]
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(COLW, 3.4), gridspec_kw={"height_ratios": [0.8, 1.2]})
    # (a) nodes and blocks of one locate
    cats = ["nodes read", "blocks touched"]
    b_vals = [36.4, 36.4]
    t_vals = [27.8, 18.5]
    w = 0.3
    for off, vals, name in [(-w / 2, b_vals, "baseline"), (w / 2, t_vals, "tower32")]:
        pos = [i + off for i in range(2)]
        ax1.bar(pos, vals, w, color=VARIANT[name], label=name, linewidth=0)
        for x, v in zip(pos, vals):
            ax1.annotate(f"{v:.1f}", (x, v), xytext=(0, 2), textcoords="offset points", ha="center", va="bottom", fontsize=6.5)
    ax1.set_xticks(range(2), cats)
    ax1.set_ylim(0, 46)
    ax1.set_ylabel("per locate")
    ax1.set_title("(a) one locate, 100,000 points", fontsize=7.5, loc="left")
    ax1.legend(frameon=False, fontsize=6.5, loc="upper center", bbox_to_anchor=(0.5, -0.32), ncol=2, handlelength=1.2, columnspacing=1.5)
    _clean(ax1)
    # (b) L1 misses on each skip level; level 0 holds all points, the sparsest level is on the right
    x = list(range(len(base)))
    ax2.plot(x, base, "o-", ms=2.5, lw=1, color=VARIANT["baseline"], label="baseline (20.75 in all)")
    ax2.plot(x, tower, "o-", ms=2.5, lw=1, color=VARIANT["tower32"], label="tower32 (9.10 in all)")
    ax2.set_xlabel("skip level (0 = all points, 18 = sparsest)", fontsize=7)
    ax2.set_ylabel("L1 misses per locate")
    ax2.set_ylim(0, 2.9)
    ax2.set_title("(b) L1 misses on each skip level of one locate", fontsize=7.5, loc="left")
    ax2.text(2.5, 2.62, "large levels miss:\nabout 2 a level, tower32 about 1", fontsize=6, va="center", ha="left", color="#444")
    ax2.text(15.5, 1.0, "small levels\nstay in\nthe cache", fontsize=6, va="center", ha="center", color="#444")
    ax2.legend(frameon=False, fontsize=6.5, loc="upper right", bbox_to_anchor=(1.0, 0.8))
    _clean(ax2)
    fig.tight_layout(pad=0.4, h_pad=1.0)
    fig.savefig(os.path.join(OUT, "perlevel.pdf"))
    plt.close(fig)


def simulated():
    """findings 'Compact32 and tower32': simulated L1 / last-level misses per locate, uniform points."""
    l1 = {"baseline": (20.75, 29.21), "compact": (14.33, 20.41), "compact32": (11.49, 16.50), "tower32": (9.10, 13.16)}
    ll = {"baseline": (4.79, 13.28), "compact": (2.78, 8.71), "compact32": (1.80, 6.72), "tower32": (1.74, 5.41)}
    fig, axs = plt.subplots(1, 2, figsize=(COLW, 2.1))
    for ax, data, title in [(axs[0], l1, "L1 misses"), (axs[1], ll, "last-level misses")]:
        w = 0.2
        for k, (name, vals) in enumerate(data.items()):
            xs = [i + (k - 1.5) * w for i in range(2)]
            ax.bar(xs, vals, w, color=VARIANT[name], label=name, linewidth=0)
            for x, v in zip(xs, vals):
                ax.annotate(f"{v:.2f}", (x, v), xytext=(0, 2.5), textcoords="offset points", ha="center", va="bottom", fontsize=5, rotation=90)
        ax.set_ylim(0, max(max(v) for v in data.values()) * 1.28)
        ax.set_xticks(range(2), ["100,000", "1,000,000"])
        ax.set_xlabel("points")
        ax.set_title(title, fontsize=8)
        _clean(ax)
    axs[0].set_ylabel("misses per locate")
    handles, labels = axs[0].get_legend_handles_labels()
    fig.legend(handles, labels, frameon=False, fontsize=6, loc="lower center", ncol=4, handlelength=1.2, columnspacing=1.2)
    fig.tight_layout(pad=0.3, rect=(0, 0.08, 1, 1))
    fig.savefig(os.path.join(OUT, "simulated.pdf"))


def hardware():
    """findings 'Step 5, hardware': tower32 against baseline on locate, percent fewer L1 misses and percent less time."""
    sets = ["uniform\n100k", "uniform\n1M", "GeoNames\n1M", "taxi\n1M"]
    sim, meas, time = [56, 55, 53, 53], [45, 49, 46, 47], [21, 41, 38, 38]
    fig, ax = plt.subplots(figsize=(COLW, 2.0))
    w = 0.26
    for k, (name, vals, c) in enumerate([("L1 misses, simulated", sim, COL["off"]), ("L1 misses, measured", meas, COL["v32"]),
                                         ("time", time, COL["on"])]):
        ax.bar([i + (k - 1) * w for i in range(4)], vals, w, label=name, color=c, linewidth=0)
    ax.set_xticks(range(4), sets)
    ax.set_ylabel("percent less than baseline")
    ax.set_ylim(0, 80)
    _clean(ax)
    ax.legend(frameon=False, fontsize=6.5, loc="upper left", ncol=3, columnspacing=0.8, handlelength=1)
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "hardware.pdf"))


def kdqueries():
    """Time per query of nanoflann and of the quadtree, GeoNames, 1,000,000 points, mean of two seeds, the occupied-cell
    rule (files 'occ-rule new geonames shortcut on n=1000000 seed 1' and 'seed 2', khang-tran-pc-2026-11-22T20-05-52 and
    T20-06-35; findings 'A real point set: GeoNames' and 'Why the taxi windows did not win')."""
    names = ["nearest stored point", "$\\varepsilon$-neighbourhood, ~100 points", "map window, ~100 points",
             "map window, ~1,000 points", "map window, ~10,000 points", "heat map 32$\\times$32",
             "move a point (erase + insert)"]
    kd = [593.5, 3803, 3950, 21672, 167615, 957017, 887]
    sq = [1535.5, 5574, 4198, 13478, 40659, 1248855, 665]
    fig, ax = plt.subplots(figsize=(COLW, 2.7))
    w = 0.36
    ys = list(range(len(names)))[::-1]
    for off, vals, name, col in [(w / 2, kd, "kd-tree (nanoflann)", VARIANT["baseline"]), (-w / 2, sq, "skip quadtree (tower32)", VARIANT["tower32"])]:
        ax.barh([y + off for y in ys], [v / 1000 for v in vals], w, color=col, label=name, linewidth=0)
        for y, v in zip(ys, vals):
            t = v / 1000
            lab = f"{t:.2f}" if t < 10 else f"{t:,.0f}"
            ax.text(t * 1.1, y + off, lab, va="center", ha="left", fontsize=6)
    ax.set_xscale("log")
    ax.set_xlim(0.2, 5000)
    ax.xaxis.set_minor_locator(plt.NullLocator())
    ax.set_xticks([1, 10, 100, 1000], ["1", "10", "100", "1,000"])
    ax.set_yticks(ys, names, fontsize=6.5)
    ax.set_xlabel("microseconds per query", fontsize=7)
    ax.legend(frameon=False, fontsize=6.5, loc="upper right", bbox_to_anchor=(1.0, 1.18), ncol=2, columnspacing=1.0, handlelength=1.2)
    _clean(ax)
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "kdqueries.pdf"))
    plt.close(fig)


def kdratio():
    """Median ns per box query of nanoflann and of the quadtree (shortcut on), 1,000,000 points, queries at stored
    points, mean of two seeds, the occupied-cell rule: files 'rerun step2 kd shortcut-on data seed 1' and 'seed 2'
    (khang-tran-pc-2026-11-22T20-46-06 and T20-52-26); findings 'Large boxes on clustered points'. The ratios are
    0.43, 0.045, 0.31 (clustered) and 1.19, 0.35, 0.92 (uniform)."""
    labels = ["side 0.01\nuniform", "side 0.01\nclustered", "side 0.1\nuniform", "side 0.1\nclustered",
              "thin box\nuniform", "thin box\nclustered"]
    kd = [3388, 73857, 140547, 1228072, 157814, 404241]
    sq = [4047, 32081, 48841, 55407, 145843, 123369]
    fig, ax = plt.subplots(figsize=(COLW, 2.1))
    w = 0.36
    for k, (name, vals, c) in enumerate([("kd-tree", kd, VARIANT["baseline"]), ("skip quadtree (tower32)", sq, VARIANT["tower32"])]):
        ax.bar([i + (k - 0.5) * w for i in range(6)], vals, w, label=name, color=c, linewidth=0)
    ax.set_yscale("log")
    ax.set_xticks(range(6), labels, fontsize=6)
    ax.set_ylabel("median ns per box query")
    ax.set_ylim(2000, 5e6)
    _clean(ax)
    ax.legend(frameon=False, fontsize=7, loc="upper left")
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "kdratio.pdf"))
    plt.close(fig)


def pcl():
    """findings 'The skip quadtree against PCL's octree' (scripts/pcl_table.py): 1,000,000 points, PCL at its automatic
    depth 8, queries at stored points. Order: sqt, kd, pcl. Top: ns per query, mean of 2 seeds, uniform and clustered
    points. Bottom: hardware counters per operation (untraced trees), L1d and last-level misses."""
    q = ["locate", "nearest", "box 0.01", "box 0.1", "ball 0.01"]
    data = {"uniform": [(446, 453, 1903), (848, 453, 1895), (4112, 3434, 5109), (48816, 142420, 236319),
                        (4597, 2844, 5808)],
            "clustered": [(463, 498, 38259), (941, 500, 38098), (32263, 74634, 104184), (54087, 1245903, 1190426),
                          (37744, 55205, 112147)]}
    cases = ["locate\nuniform", "locate\nclustered", "box 0.01\nuniform", "box 0.1\nuniform", "box 0.1\nclustered"]
    l1 = [(32.7, 58.0, 108.4), (33.6, 62.6, 2849.8), (280.5, 373.8, 506.9), (5951, 17279, 24274), (25809, 149783, 183905)]
    ll = [(2.3, 9.0, 17.1), (2.1, 9.1, 427.6), (52.8, 84.7, 115.8), (1041, 3885, 6036), (1459, 36318, 37123)]
    panels = [("(a) time per query, uniform points", q, data["uniform"], "ns per query"),
              ("(b) time per query, clustered points", q, data["clustered"], None),
              ("(c) L1 misses per operation", cases, l1, "misses per operation"),
              ("(d) last-level misses per operation", cases, ll, None)]
    fig, axs = plt.subplots(2, 2, figsize=(WIDE, 3.9))
    w = 0.26
    for ax, (title, xs, rows, ylab) in zip(axs.flat, panels):
        for k, (lab, key) in enumerate([("skip quadtree", "sqt"), ("nanoflann", "kd"), ("PCL octree", "pcl")]):
            ax.bar([i + (k - 1) * w for i in range(5)], [r[k] for r in rows], w, color=TREE[key], label=lab, linewidth=0)
        ax.set_yscale("log")
        ax.set_xticks(range(5), xs, fontsize=6.5)
        ax.set_title(title, fontsize=7.5, loc="left")
        if ylab:
            ax.set_ylabel(ylab)
        _clean(ax)
    axs[0, 0].set_ylim(200, 2e6)
    axs[0, 1].set_ylim(200, 2e6)
    handles, labels = axs[0, 0].get_legend_handles_labels()
    fig.legend(handles, labels, frameon=False, fontsize=7, loc="lower center", ncol=3)
    fig.tight_layout(pad=0.3, h_pad=1.0, rect=(0, 0.04, 1, 1))
    fig.savefig(os.path.join(OUT, "pcl.pdf"))
    plt.close(fig)


def profile():
    """Hardware counters of one locate, tower32 against nanoflann, 1,000,000 uniform points, queries at stored points, the
    PC, release build (findings 'Why fewer cache misses did not make the quadtree faster': the profile table)."""
    panels = [("time (ns)", (448, 456)), ("instructions", (1799, 2588)), ("cycles", (2094, 2292)),
              ("instr. per cycle", (0.86, 1.13)), ("branch misses", (14.2, 10.8)), ("L1d misses", (62.3, 29.0)),
              ("dTLB misses", (13.5, 3.4)), ("last-level miss.", (9.4, 2.0))]
    fig, axs = plt.subplots(2, 4, figsize=(COLW, 2.3))
    w = 0.7
    for ax, (title, vals) in zip(axs.flat, panels):
        top = max(vals)
        for k, (name, col) in enumerate([("nanoflann", COL["kd"]), ("skip quadtree (tower32)", COL["on"])]):
            ax.bar([k], [vals[k]], w, color=col, label=name, linewidth=0)
            v = vals[k]
            ax.text(k, v + top * 0.03, f"{v:,.2f}" if top < 10 else (f"{v:,.1f}" if top < 100 else f"{v:,.0f}"),
                    ha="center", va="bottom", fontsize=5.5)
        ax.set_ylim(0, top * 1.25)
        ax.set_xticks([])
        ax.set_title(title, fontsize=6.5)
        ax.tick_params(axis="y", labelsize=5.5, pad=1)
        _clean(ax)
    handles, labels = axs[0, 0].get_legend_handles_labels()
    fig.legend(handles, labels, frameon=False, fontsize=6.5, loc="lower center", ncol=2)
    fig.tight_layout(pad=0.3, w_pad=0.5, rect=(0, 0.07, 1, 1))
    fig.savefig(os.path.join(OUT, "profile.pdf"))
    plt.close(fig)


def pcldepth():
    """scripts/pcl_table.py, 'PCL depth on clustered ...', seed 1: PCL's locate and box 0.1 on clustered points as the
    depth grows; dashed: the skip quadtree from the same run."""
    d = [8, 10, 12, 14]
    locate, box = [38620, 3575, 2028, 2086], [1313565, 1975163, 7649446, 16654475]
    fig, axs = plt.subplots(1, 2, figsize=(COLW, 2.0))
    for ax, vals, ref, title in [(axs[0], locate, 473, "locate"), (axs[1], box, 61414, "box of side 0.1")]:
        ax.plot(d, vals, "o-", ms=3, lw=1, color=COL["pcl"], label="PCL")
        ax.axhline(ref, color=COL["on"], lw=1, ls="--", label="skip quadtree")
        ax.set_yscale("log")
        ax.set_xticks(d)
        ax.set_xlabel("PCL depth")
        ax.set_title(title, fontsize=8)
        _clean(ax)
    axs[0].set_ylabel("ns per query")
    axs[0].legend(frameon=False, fontsize=6.5, loc="upper right")
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "pcldepth.pdf"))


def updates():
    """(a) findings 'Updates: which half is slow' (median of three seeds, uniform): ns per erase and per insert.
    (b) scripts/pcl_table.py: ns per erase + insert pair, 1,000,000 points, mean of two seeds."""
    fig, axs = plt.subplots(1, 2, figsize=(WIDE, 2.0), gridspec_kw={"width_ratios": [1, 1]})
    a, b = axs
    labels = ["erase\n100k", "insert\n100k", "erase\n1M", "insert\n1M"]
    sqt, kd = [483, 359, 944, 683], [74, 608, 192, 915]
    w = 0.34
    a.bar([i - w / 2 for i in range(4)], sqt, w, color=TREE["sqt"], label="skip quadtree", linewidth=0)
    a.bar([i + w / 2 for i in range(4)], kd, w, color=TREE["kd"], label="nanoflann", linewidth=0)
    a.set_xticks(range(4), labels); a.set_ylabel("ns per call"); a.set_title("(a) uniform points", fontsize=8)
    a.set_ylim(0, 1150)
    a.legend(frameon=False, fontsize=7, loc="upper left")
    pair = {"uniform": (799, 572, 258), "clustered": (839, 616, 508)}
    for k, (lab, key) in enumerate([("skip quadtree", "sqt"), ("nanoflann", "kd"), ("PCL octree", "pcl")]):
        b.bar([i + (k - 1) * 0.26 for i in range(2)], [pair[n][k] for n in pair], 0.26, color=TREE[key], label=lab,
              linewidth=0)
    b.set_xticks(range(2), list(pair)); b.set_ylabel("ns per erase + insert pair")
    b.set_title("(b) 1,000,000 points", fontsize=8)
    b.set_ylim(0, 1150)
    b.legend(frameon=False, fontsize=7, loc="upper center", ncol=3, columnspacing=0.8, handlelength=1)
    _clean(a); _clean(b)
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "updates.pdf"))


def leafgain():
    """Splitting a leaf into an internal node with 4 children: 1 leaf becomes 4, a net gain of 3 = 2^d - 1 (d = 2)."""
    fig, ax = plt.subplots(figsize=(COLW, 1.75))
    ax.set_xlim(0, 12)
    ax.set_ylim(0.2, 5.6)
    ax.axis("off")
    LEAF = COL["on"]

    def node(x, y, leaf):
        ax.plot(x, y, "s" if leaf else "o", ms=6, mfc=LEAF if leaf else "white", mec=LEAF if leaf else "black", mew=0.8, zorder=3)

    def edge(x0, y0, x1, y1):
        ax.plot([x0, x1], [y0, y1], color="black", lw=0.6, zorder=1)

    # (a) one leaf
    node(0.8, 3.6, True)
    ax.text(0.8, 5.2, "start", ha="center", fontweight="bold")
    ax.text(0.8, 1.9, "1 leaf", ha="center")
    # (b) the leaf becomes internal with 4 children
    ax.annotate("", xy=(2.7, 3.6), xytext=(1.5, 3.6), arrowprops=dict(arrowstyle="->", lw=0.7))
    node(4.6, 4.6, False)
    for x in (3.4, 4.2, 5.0, 5.8):
        edge(4.6, 4.6, x, 3.0)
        node(x, 3.0, True)
    ax.text(4.6, 5.2, "split", ha="center", fontweight="bold")
    ax.text(4.6, 1.9, "4 leaves (+3)", ha="center")
    # (c) one child split again
    ax.annotate("", xy=(6.9, 3.6), xytext=(6.1, 3.6), arrowprops=dict(arrowstyle="->", lw=0.7))
    node(9.4, 4.6, False)
    top = (7.6, 8.6, 10.2, 11.2)
    for x in top:
        edge(9.4, 4.6, x, 3.4)
    for x in (top[0], top[2], top[3]):
        node(x, 3.4, True)
    node(top[1], 3.4, False)
    for x in (7.9, 8.4, 8.9, 9.4):
        edge(top[1], 3.4, x, 2.4)
        node(x, 2.4, True)
    ax.text(9.4, 5.2, "split one child", ha="center", fontweight="bold")
    ax.text(9.4, 1.2, "7 leaves (+3)", ha="center")
    ax.plot([], [], "s", color=LEAF, ms=5, label="leaf")
    ax.plot([], [], "o", mfc="white", mec="black", ms=5, label="internal node")
    ax.legend(loc="lower left", fontsize=6.5, frameon=False, bbox_to_anchor=(0.0, 0.0), ncol=1)
    fig.savefig(os.path.join(OUT, "leafgain.pdf"), bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    shortcut()
    morton()
    ref()
    perlevel()
    simulated()
    hardware()
    kdratio()
    kdqueries()
    pcl()
    pcldepth()
    profile()
    updates()
    leafgain()
