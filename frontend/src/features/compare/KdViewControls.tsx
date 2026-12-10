// The controls above the kd chart: which queries, sizes and distributions are drawn, the one query place, leaf size and
// PCL depth, what is measured and how it is laid out. Unticking the last box of a row is refused.

import { Chips } from "@/components/Chips";
import { Choice } from "@/components/Field";
import { fmtN } from "@/lib/format";
import type { KdMetric, KdSetOptions, KdView } from "./kd";

export const queryPlace = (v: string) => (v === "data" ? "at stored points" : "at random points");

const METRICS: [KdMetric, string][] = [
  ["time", "time per operation"],
  ["l1", "L1 misses per operation"],
  ["llc", "last-level misses per operation"],
];

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="mt-1 flex flex-wrap items-start gap-x-2 gap-y-1">
    <span className="w-24 shrink-0 pt-0.5">{label}</span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

export function KdViewControls(props: { options: KdSetOptions; view: KdView; onView(patch: Partial<KdView>): void }) {
  const { options: o, view, onView } = props;
  const several = o.depths.length > 0;
  // an empty list is ignored: at least one stays ticked
  const keep = (apply: (v: string[]) => Partial<KdView>) => (v: string[]) => v.length && onView(apply(v));
  return (
    <div className="mt-1 text-xs text-muted-foreground">
      <Row label="Queries">
        <Chips
          names={o.queries.map((q) => q.id)}
          value={view.queries}
          text={(id) => o.queries.find((q) => q.id === id)?.label ?? id}
          onChange={keep((v) => ({ queries: v }))}
        />
      </Row>
      <Row label="Points">
        <Chips
          names={o.ns.map(String)}
          value={view.ns.map(String)}
          text={(n) => fmtN(Number(n))}
          onChange={keep((v) => ({ ns: v.map(Number) }))}
        />
      </Row>
      <Row label="Distributions">
        <Chips names={o.dists} value={view.dists} onChange={keep((v) => ({ dists: v }))} />
      </Row>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {o.queryModes.length > 1 && (
          <span className="inline-flex items-center gap-1.5">
            queries
            <Choice
              value={view.queryMode}
              onChange={(v) => onView({ queryMode: v })}
              options={o.queryModes.map((v) => [v, queryPlace(v)] as [string, string])}
              className="w-auto"
            />
          </span>
        )}
        {o.leaves.length > 1 && (
          <span className="inline-flex items-center gap-1.5">
            kd leaf size
            <Choice
              value={String(view.leaf)}
              onChange={(v) => onView({ leaf: Number(v) })}
              options={o.leaves.map(String)}
              className="w-auto"
            />
          </span>
        )}
        {several && view.layout === "bars" && view.depth !== undefined && (
          <span className="inline-flex items-center gap-1.5">
            PCL depth
            <Choice
              value={String(view.depth)}
              onChange={(v) => onView({ depth: Number(v) })}
              options={o.depths.map(String)}
              className="w-auto"
            />
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          Show
          <Choice
            value={view.metric}
            onChange={(v) => onView({ metric: v as KdMetric })}
            options={METRICS}
            className="w-auto"
          />
        </span>
        {several && (
          <span className="inline-flex items-center gap-1.5">
            Layout
            <Choice
              value={view.layout}
              onChange={(v) => onView({ layout: v as KdView["layout"] })}
              options={[
                ["bars", "bars"],
                ["depth", "against PCL depth"],
              ]}
              className="w-auto"
            />
          </span>
        )}
        {view.layout === "bars" && (
          <Chips
            names={["ratios"]}
            value={view.ratios ? ["ratios"] : []}
            onChange={(v) => onView({ ratios: v.length > 0 })}
          />
        )}
      </div>
    </div>
  );
}
