// Everything measured, on one page: run a sweep or load saved result files, choose which sets and settings to show,
// then pick a view in the one dropdown: a metric against n (misses, run time, ...), where the misses are by skip
// level, locate cost as the tree is updated, or the update-and-query workload. The comparison with a kd-tree has its
// own tab. One set of choices drives all of it, so there is no second place to pick data.

import { useEffect, useMemo, useState } from "react";
import { Choice } from "@/components/Field";
import { ControlsCard } from "@/components/ControlsCard";
import { Panel } from "@/components/Panel";
import { Note } from "@/components/StatTable";
import { BreakdownPanel } from "@/features/compare/BreakdownPanel";
import { ChurnPanel } from "@/features/compare/ChurnPanel";
import { MixedPanel } from "@/features/compare/MixedPanel";
import { useOneSize } from "@/features/compare/useOneSize";
import { ResultSetFilter, SettingFilters } from "@/features/curves/CurveFilters";
import { MetricChart } from "@/features/curves/MetricChart";
import { allMetrics, facets, filterSources, NOTHING_EXCLUDED, type Excluded } from "@/features/curves/metrics";
import { SweepForm } from "@/features/curves/SweepForm";
import { useResults } from "@/state/results";
import { useStore } from "@/state/store";

const DEFAULT_VIEW = "Simulated L1 misses / operation (machine model)";

// Views that are not a metric against n. The prefix cannot start a metric name.
const OTHER_VIEWS: [string, string][] = [
  ["view:breakdown", "Where the misses are, by skip level (at one size)"],
  ["view:churn", "Locate cost as the tree is updated (at one size)"],
  ["view:mixed", "Updates mixed with range queries, and when a rebuild pays"],
];

// `active` is false while the tab is hidden. The charts cannot measure themselves then, so they are left out; the
// loaded results and chosen view are kept.
export function ResultsTab({ active }: { active: boolean }) {
  const machine = useStore((s) => s.machine)!;
  const sources = useResults((s) => s.sources);
  const load = useResults((s) => s.load);
  const add = useResults((s) => s.add);
  const toggle = useResults((s) => s.toggle);
  const setAll = useResults((s) => s.setAll);
  const [excluded, setExcluded] = useState<Excluded>(NOTHING_EXCLUDED);
  const [view, setView] = useState(DEFAULT_VIEW);
  const metrics = useMemo(() => allMetrics(sources), [sources]);
  const values = useMemo(() => facets(sources), [sources]);
  const visible = useMemo(() => filterSources(sources, excluded), [sources, excluded]);
  const oneSize = useOneSize(visible);

  useEffect(() => void load(), [load]);

  const other = OTHER_VIEWS.some(([v]) => v === view);
  const options: (string | [string, string])[] = [
    ...(metrics.includes(view) || other ? metrics : [...metrics, [view, `${view} (no data)`] as [string, string]]),
    ...OTHER_VIEWS,
  ];
  const needsSize = view === "view:breakdown" || view === "view:churn";

  return (
    <div className="flex h-full min-h-0 gap-2">
      <ControlsCard>
        <SweepForm machine={machine} onResult={add} />
      </ControlsCard>
      <Panel className="min-h-0 min-w-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-2.5 pb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <ResultSetFilter sources={sources} onToggleSource={toggle} onAllSources={setAll} />
            <SettingFilters values={values} excluded={excluded} onExcluded={setExcluded} />
          </div>
          <div className="mt-1.5">
            <Choice value={view} onChange={setView} options={options} className="w-auto max-w-full font-semibold" />
          </div>
          {needsSize && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              {oneSize.bar}
            </div>
          )}
          <div className="mt-1.5">
            {!active ? null : needsSize && !oneSize.where ? (
              <Note>
                No results to show. Run a sweep on the left, or tick a result set or setting, or put result files from
                `make bench` into results/.
              </Note>
            ) : view === "view:breakdown" ? (
              <BreakdownPanel sources={visible} where={oneSize.where!} />
            ) : view === "view:churn" ? (
              <ChurnPanel sources={visible} where={oneSize.where!} />
            ) : view === "view:mixed" ? (
              <MixedPanel sources={sources} />
            ) : (
              <MetricChart sources={sources} excluded={excluded} metric={view} />
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}
