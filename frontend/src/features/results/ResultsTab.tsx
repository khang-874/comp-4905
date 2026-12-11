// Everything measured, on one page: run a sweep or load saved result files, choose a result set and settings to show,
// then pick a view in the one dropdown: a metric against n (misses, run time, ...), where the misses are by skip
// level, locate cost as the tree is updated, or the update-and-query workload. The comparison with a kd-tree has its
// own tab. One set of choices drives all of it, so there is no second place to pick data.

import { DownloadIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Choice } from "@/components/Field";
import { Button } from "@/components/ui/button";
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
import { SettingFilters } from "@/features/curves/CurveFilters";
import { MetricChart } from "@/features/curves/MetricChart";
import { downloadResult } from "@/features/curves/export";
import { facets, filterSources, NOTHING_EXCLUDED, type Excluded } from "@/features/curves/metrics";
import { SweepForm } from "@/features/curves/SweepForm";
import { ViewRow } from "@/features/compare/KdViewControls";
import { fitView, OTHER_VIEWS, setKey, sourcesOf, variantSets, viewsOf } from "./resultSets";
import { useResults } from "@/state/results";
import { useStore } from "@/state/store";

const DEFAULT_VIEW = "Simulated L1 misses / operation (machine model)";

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

// `active` is false while the tab is hidden. The charts cannot measure themselves then, so they are left out; the
// loaded results and chosen view are kept.
export function ResultsTab({ active }: { active: boolean }) {
  const machine = useStore((s) => s.machine)!;
  const sources = useResults((s) => s.sources);
  const load = useResults((s) => s.load);
  const add = useResults((s) => s.add);
  const [excluded, setExcluded] = useState<Excluded>(NOTHING_EXCLUDED);
  const [view, setView] = useState(DEFAULT_VIEW);
  // One result set at a time: the newest unless one was picked.
  const [wantSet, setWantSet] = useState<string | undefined>();
  const sets = useMemo(() => variantSets(sources), [sources]);
  const current = sets.find((x) => x.key === wantSet) ?? sets[0];
  const setSources = useMemo(() => (current ? sourcesOf(sources, current.key) : []), [sources, current]);
  // a session sweep is one source with no file; saved sets are already in results/
  const unsaved =
    current?.names.length === 1 && !current.names[0].endsWith(".json")
      ? setSources.find((s) => s.name === current.names[0])
      : undefined;
  const views = useMemo(() => viewsOf(setSources), [setSources]);
  const values = useMemo(() => facets(setSources), [setSources]);
  const visible = useMemo(() => filterSources(setSources, excluded), [setSources, excluded]);
  const oneSize = useOneSize(visible);

  // The parameters of a paper figure, set by `showFigure` (a preset run); the panels start from them. Picking a view
  // by hand clears them, so the panels then offer what the visible data has. The per-level view draws lines when the
  // figure is a "perlevel" one.
  const [figureView, setFigureView] = useState<SweepFigureView | null>(null);
  const [figureKey, setFigureKey] = useState(0);
  const [lines, setLines] = useState(false); // the breakdown view as lines per variant
  // A new set starts with no setting filters and its own default size, so a choice made on another set cannot hide
  // this one's data; the panels are keyed by the set so they start from its defaults too.
  // Selecting the set already shown (a sweep that grows request by request) keeps the user's choices.
  // Kept in a ref: a running sweep calls `onResult` from a closure made when it started, which would see the old set.
  const selectedKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    selectedKey.current = current?.key;
  });
  const pickSet = (key: string) => {
    if (key !== selectedKey.current) {
      setExcluded(NOTHING_EXCLUDED);
      setFigureView(null);
      oneSize.select({ n: undefined, dist: undefined, alloc: undefined });
    }
    setWantSet(key);
  };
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
  const showSet = (name: string, figure: SweepFigure) => {
    const src = useResults.getState().sources.find((s) => s.name === name);
    if (src) setWantSet(setKey(src));
    setExcluded(NOTHING_EXCLUDED);
    showFigure(figure.view);
  };
  // After a run, show the set it made.
  const onResult = (doc: Parameters<typeof add>[0], replace?: string) => {
    const name = add(doc, replace);
    pickSet(setKey({ name, doc, shown: true }));
    return name;
  };
  const fv = <K extends SweepFigureView["kind"]>(k: K) =>
    figureView?.kind === k ? (figureView as Extract<SweepFigureView, { kind: K }>) : undefined;

  useEffect(() => void load(), [load]);

  const shownView = fitView(view, views);
  const options: (string | [string, string])[] = [
    ...views.filter((v) => !v.startsWith("view:")),
    ...OTHER_VIEWS.filter(([v]) => views.includes(v)),
  ];
  const needsSize = shownView === "view:breakdown" || shownView === "view:churn";
  const setKeyed = current?.key ?? "";

  return (
    <div className="flex h-full min-h-0 gap-2">
      <ControlsCard>
        <SweepForm machine={machine} onResult={onResult} onShow={showSet} sets={sources.map((s) => s.name)} />
      </ControlsCard>
      <Panel className="min-h-0 min-w-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-2.5 pb-2.5">
          {!current || !shownView ? (
            <Note>
              No result set this tab can draw yet. Run a sweep on the left, or put result files from `make bench` into
              results/.
            </Note>
          ) : (
            <>
              <div className="text-xs text-muted-foreground">
                <ViewRow label="Result set">
                  <Choice
                    value={current.key}
                    onChange={pickSet}
                    options={sets.map(
                      (x, i) =>
                        [x.key, `${x.key} · ${when(x.created)}${i === 0 ? " (newest)" : ""}`] as [string, string],
                    )}
                    className="w-auto max-w-full"
                  />
                  {unsaved && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-1 h-7 gap-1 px-1.5 text-xs text-muted-foreground"
                      title="Download this result set as a JSON file; put it in results/ to keep it"
                      onClick={() => downloadResult(unsaved.doc)}
                    >
                      <DownloadIcon className="size-3" /> Export
                    </Button>
                  )}
                </ViewRow>
                <ViewRow label="View">
                  <Choice
                    value={shownView}
                    onChange={pickView}
                    options={options}
                    label="View"
                    className="w-auto max-w-full font-semibold"
                  />
                </ViewRow>
                <ViewRow label="Show">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <SettingFilters values={values} excluded={excluded} onExcluded={setExcluded} />
                    {needsSize && oneSize.bar}
                    {shownView === "view:breakdown" && (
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
                </ViewRow>
              </div>
              <div className="mt-1.5">
                {!active ? null : needsSize && !oneSize.where ? (
                  <Note>No results to show for these settings. Clear a setting filter.</Note>
                ) : shownView === "view:breakdown" ? (
                  <BreakdownPanel key={setKeyed} sources={visible} where={oneSize.where!} lines={lines} />
                ) : shownView === "view:sizebars" ? (
                  <SizeBarsPanel key={figureKey + setKeyed} sources={visible} {...fv("sizebars")} />
                ) : shownView === "view:onelocate" ? (
                  <OneLocatePanel key={figureKey + setKeyed} sources={visible} {...fv("onelocate")} />
                ) : shownView === "view:vsbaseline" ? (
                  <VsBaselinePanel key={figureKey + setKeyed} sources={visible} {...fv("vsbaseline")} />
                ) : shownView === "view:churn" ? (
                  <ChurnPanel key={setKeyed} sources={visible} where={oneSize.where!} />
                ) : shownView === "view:mixed" ? (
                  <MixedPanel key={setKeyed} sources={setSources} />
                ) : (
                  <MetricChart sources={setSources} excluded={excluded} metric={shownView} />
                )}
              </div>
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
