import { MultiSelect } from "@/components/MultiSelect";
import type { Dimension, Excluded, Source } from "./metrics";
import { DIMENSIONS } from "./metrics";

const TITLES: Record<Dimension, string> = {
  variant: "Variants",
  op: "Operations",
  dist: "Distributions",
  alloc: "Node placement",
};

// The choosers above the charts: which result sets, then which settings of their runs.
export function CurveFilters(props: {
  sources: Source[];
  values: Record<Dimension, string[]>;
  excluded: Excluded;
  onExcluded(next: Excluded): void;
  onToggleSource(index: number, shown: boolean): void;
  onAllSources(shown: boolean): void;
}) {
  const { sources, values, excluded } = props;
  const setExcluded = (d: Dimension, list: string[]) => props.onExcluded({ ...excluded, [d]: list });
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2">
      <MultiSelect
        title="Result sets"
        options={sources.map((s) => ({
          value: s.name,
          label: s.name,
          hint: `${s.doc.machine.cpu} · ${s.doc.runs.length} runs · ${s.doc.created}${s.doc.label ? ` · ${s.doc.label}` : ""}`,
        }))}
        checked={new Set(sources.filter((s) => s.shown).map((s) => s.name))}
        onChange={(name, on) =>
          props.onToggleSource(
            sources.findIndex((s) => s.name === name),
            on,
          )
        }
        onAll={() => props.onAllSources(true)}
        onNone={() => props.onAllSources(false)}
        empty="Nothing yet. Run a sweep above, or put result files from `make bench` into results/."
      />
      {DIMENSIONS.map((d) => (
        <MultiSelect
          key={d}
          title={TITLES[d]}
          options={values[d].map((v) => ({ value: v, label: v }))}
          checked={new Set(values[d].filter((v) => !excluded[d].includes(v)))}
          onChange={(v, on) => setExcluded(d, on ? excluded[d].filter((x) => x !== v) : [...excluded[d], v])}
          onAll={() => setExcluded(d, [])}
          onNone={() => setExcluded(d, values[d])}
        />
      ))}
    </div>
  );
}
