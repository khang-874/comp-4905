// Result files grouped into sets (one campaign, its seeds together) and the views each set has data for.
// Plain functions, no React.

import { allMetrics, type Source } from "@/features/curves/metrics";
import { setOf, mixedChoices } from "@/features/compare/kd";
import { locateSizes, locateVariants } from "@/features/compare/figureChoices";
import { DEFAULT_GROUPS, sizeBars, vsBaseline } from "@/features/compare/figures";

export const OTHER_VIEWS: [string, string][] = [
  ["view:breakdown", "Where the misses are, by skip level (at one size)"],
  ["view:churn", "Locate cost as the tree is updated (at one size)"],
  ["view:mixed", "Updates mixed with range queries, and when a rebuild pays"],
  ["view:sizebars", "At each size, as bars"],
  ["view:onelocate", "One operation: nodes read and blocks touched"],
  ["view:vsbaseline", "Against the baseline, percent less"],
];

// A saved file belongs to the set of its label without the seed; a session sweep is already unique by name.
export const setKey = (s: Source): string => (s.name.endsWith(".json") ? setOf(s.doc) : s.name);

export interface VariantSet {
  key: string;
  created: string;
  names: string[];
}

// Sets with something the Compare variants tab can draw, newest first.
export function variantSets(sources: Source[]): VariantSet[] {
  const sets = new Map<string, VariantSet>();
  for (const s of sources) {
    if (!s.doc.runs.some((r) => r.sim || r.hw || r.breakdown || r.churn || r.mixed)) continue;
    const key = setKey(s);
    const set = sets.get(key) ?? { key, created: s.doc.created, names: [] };
    set.names.push(s.name);
    if (s.doc.created > set.created) set.created = s.doc.created;
    sets.set(key, set);
  }
  return [...sets.values()].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
}

// The sources of one set, shown. A saved set's seed files become one source (the set's key as name and label, the
// newest creation time, all runs), so the views average over the seeds; an unsaved sweep is already one source.
export function sourcesOf(sources: Source[], key: string): Source[] {
  const mine = sources.filter((s) => setKey(s) === key);
  const saved = mine.filter((s) => s.name.endsWith(".json"));
  if (saved.length === 0) return mine.map((s) => ({ ...s, shown: true }));
  const created = saved.reduce((m, s) => (s.doc.created > m ? s.doc.created : m), saved[0].doc.created);
  const merged: Source = {
    name: key,
    shown: true,
    doc: { ...saved[0].doc, file: undefined, label: key, created, runs: saved.flatMap((s) => s.doc.runs) },
  };
  return [merged, ...mine.filter((s) => !s.name.endsWith(".json")).map((s) => ({ ...s, shown: true }))];
}

// The views with data: the metrics, then the other views whose panel would find something (same conditions as the
// panels' data functions in compare/).
export function viewsOf(sources: Source[]): string[] {
  const runs = sources.filter((s) => s.shown).flatMap((s) => s.doc.runs);
  const has = new Set<string>();
  if (runs.some((r) => r.breakdown)) has.add("view:breakdown");
  if (runs.some((r) => r.config.op === "locate" && r.breakdown)) has.add("view:onelocate");
  if (runs.some((r) => r.config.op === "locate" && r.churn)) has.add("view:churn");
  if (mixedChoices(sources.filter((s) => s.shown)).dists.length > 0) has.add("view:mixed");
  const shown = sources.filter((s) => s.shown);
  if (
    sizeBars(shown, "L1", locateVariants(shown), locateSizes(shown)).some((r) =>
      Object.values(r.values).some((v) => v !== undefined),
    )
  )
    has.add("view:sizebars");
  if (
    vsBaseline(shown, "tower32", "baseline", DEFAULT_GROUPS).some(
      (r) => r.simL1 !== undefined || r.hwL1 !== undefined || r.time !== undefined,
    )
  )
    has.add("view:vsbaseline");
  return [...allMetrics(sources), ...OTHER_VIEWS.map(([v]) => v).filter((v) => has.has(v))];
}

export const fitView = (want: string, views: string[]): string | undefined => (views.includes(want) ? want : views[0]);
