// The chooser of which settings of a result set's runs to show; it sits beside the view dropdown above the chart.

import { MultiSelect } from "@/components/MultiSelect";
import type { Dimension, Excluded } from "./metrics";
import { DIMENSIONS } from "./metrics";

const TITLES: Record<Dimension, string> = {
  variant: "Variants",
  op: "Operations",
  dist: "Distributions",
  alloc: "Node placement",
};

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
