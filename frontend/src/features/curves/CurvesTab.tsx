// Misses per operation as the tree grows. Runs sweeps on the backend and
// overlays saved result files, including ones produced on other machines.

import { useEffect, useMemo, useState } from "react";
import { useResults } from "@/state/results";
import { useStore } from "@/state/store";
import { MetricChart } from "./MetricChart";
import { allMetrics } from "./metrics";
import { ResultSources } from "./ResultSources";
import { SweepForm } from "./SweepForm";

const DEFAULT_CHARTS = [
  "Simulated L1 misses / operation (machine model)",
  "Measured L1d-load-misses / operation",
  "Measured time / operation (ns)",
  "Simulated misses / operation (ideal B=64 M=32768)",
];

// `active` is false while the tab is hidden. The charts cannot measure themselves then, so they are
// left out; the loaded results and chosen metrics are kept.
export function CurvesTab({ active }: { active: boolean }) {
  const machine = useStore((s) => s.machine)!;
  const sources = useResults((s) => s.sources);
  const load = useResults((s) => s.load);
  const add = useResults((s) => s.add);
  const toggle = useResults((s) => s.toggle);
  const [charts, setCharts] = useState(DEFAULT_CHARTS);
  const metrics = useMemo(() => allMetrics(sources), [sources]);

  useEffect(() => void load(), [load]);

  return (
    <div className="h-full overflow-y-auto">
      <SweepForm machine={machine} onResult={add} />
      <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(420px,1fr))] gap-2.5">
        {active &&
          charts.map((metric, i) => (
            <MetricChart
              key={i}
              sources={sources}
              metrics={metrics}
              metric={metric}
              onMetric={(m) => setCharts((c) => c.map((old, j) => (j === i ? m : old)))}
            />
          ))}
      </div>
      <ResultSources sources={sources} onToggle={toggle} />
    </div>
  );
}
