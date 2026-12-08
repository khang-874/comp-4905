// The choosers: which result sets to show (with export), and which settings of their runs. Both sit beside the view dropdown
// above the chart.

import { DownloadIcon } from "lucide-react";
import { MultiSelect } from "@/components/MultiSelect";
import { Button } from "@/components/ui/button";
import { downloadResult } from "./export";
import type { Dimension, Excluded, Source } from "./metrics";
import { DIMENSIONS } from "./metrics";

const TITLES: Record<Dimension, string> = {
  variant: "Variants",
  op: "Operations",
  dist: "Distributions",
  alloc: "Node placement",
};

export function ResultSetFilter(props: {
  sources: Source[];
  onToggleSource(index: number, shown: boolean): void;
  onAllSources(shown: boolean): void;
}) {
  const { sources } = props;
  return (
    <MultiSelect
      title="Result sets"
      options={sources.map((s) => ({
        value: s.name,
        label: s.name,
        action: (
          <Button
            variant="ghost"
            size="sm"
            className="h-5 gap-1 px-1.5 text-xs text-muted-foreground"
            title="Download this result set as a JSON file; put it in results/ to keep it"
            onClick={() => downloadResult(s.doc)}
          >
            <DownloadIcon className="size-3" /> Export
          </Button>
        ),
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
      empty="Nothing yet. Run a sweep on the left, or put result files from `make bench` into results/."
    />
  );
}

// One chooser per setting of the runs; they sit beside the view dropdown above the chart.
export function SettingFilters(props: {
  values: Record<Dimension, string[]>;
  excluded: Excluded;
  onExcluded(next: Excluded): void;
}) {
  const { values, excluded } = props;
  const setExcluded = (d: Dimension, list: string[]) => props.onExcluded({ ...excluded, [d]: list });
  return (
    <>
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
    </>
  );
}
