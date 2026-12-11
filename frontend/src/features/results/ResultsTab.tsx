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
import { OneLocatePanel } from "@/features/compare/OneLocatePanel";
import { SizeBarsPanel } from "@/features/compare/SizeBarsPanel";
import { VsBaselinePanel } from "@/features/compare/VsBaselinePanel";
import type { SweepFigure, SweepFigureView } from "@/features/compare/paperPresets";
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
  ["view:sizebars", "At each size, as bars"],
  ["view:onelocate", "One operation: nodes read and blocks touched"],
  ["view:vsbaseline", "Against the baseline, percent less"],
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

  // The parameters of a paper figure, set by `showFigure` (a preset run); the panels start from them. Picking a view
  // by hand clears them, so the panels then offer what the visible data has. The per-level view draws lines when the
  // figure is a "perlevel" one.
  const [figureView, setFigureView] = useState<SweepFigureView | null>(null);
  const [figureKey, setFigureKey] = useState(0);
  const [lines, setLines] = useState(false); // the breakdown view as lines per variant
  const pickView = (v: string) => {
    setFigureView(null);
    setView(v);
  };
  // Select the view of a figure with its parameters.
  const showFigure = (f: SweepFigureView) => {
    setFigureView(f);
    setLines(f.kind === "perlevel");
    if (f.kind === "perlevel") oneSize.select({ n: f.n });
    setFigureKey((k) => k + 1);
    setView(
      {
        sizebars: "view:sizebars",
        onelocate: "view:onelocate",
        perlevel: "view:breakdown",
        vsbaseline: "view:vsbaseline",
      }[f.kind],
    );
  };
  // A preset run shows only its own result set (sets of other machines or runs would mix into the same bars), with no
  // setting filters, and the figure's view.
  const showSet = (set: string, figure: SweepFigure) => {
    setAll(false);
    const i = useResults.getState().sources.findIndex((s) => s.name === set);
    if (i >= 0) toggle(i, true);
    setExcluded(NOTHING_EXCLUDED);
    showFigure(figure.view);
  };
  const fv = <K extends SweepFigureView["kind"]>(k: K) =>
    figureView?.kind === k ? (figureView as Extract<SweepFigureView, { kind: K }>) : undefined;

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
        <SweepForm machine={machine} onResult={add} onShow={showSet} sets={sources.map((s) => s.name)} />
      </ControlsCard>
      <Panel className="min-h-0 min-w-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-2.5 pb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <ResultSetFilter sources={sources} onToggleSource={toggle} onAllSources={setAll} />
            <SettingFilters values={values} excluded={excluded} onExcluded={setExcluded} />
          </div>
          <div className="mt-1.5">
            <Choice value={view} onChange={pickView} options={options} className="w-auto max-w-full font-semibold" />
          </div>
          {needsSize && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              {oneSize.bar}
              {view === "view:breakdown" && (
                <span className="inline-flex items-center gap-1.5">
                  drawn as
                  <Choice
                    value={lines ? "lines" : "bars"}
                    onChange={(v) => setLines(v === "lines")}
                    options={["bars", "lines"]}
                    className="w-24"
                  />
                </span>
              )}
            </div>
          )}
          <div className="mt-1.5">
            {!active ? null : needsSize && !oneSize.where ? (
              <Note>
                No results to show. Run a sweep on the left, or tick a result set or setting, or put result files from
                `make bench` into results/.
              </Note>
            ) : view === "view:breakdown" ? (
              <BreakdownPanel sources={visible} where={oneSize.where!} lines={lines} />
            ) : view === "view:sizebars" ? (
              <SizeBarsPanel key={figureKey} sources={visible} {...fv("sizebars")} />
            ) : view === "view:onelocate" ? (
              <OneLocatePanel key={figureKey} sources={visible} {...fv("onelocate")} />
            ) : view === "view:vsbaseline" ? (
              <VsBaselinePanel key={figureKey} sources={visible} {...fv("vsbaseline")} />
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
