// The controls above the kd chart: which queries, sizes and distributions are drawn, the one query place, leaf size and
// PCL depth, what is measured and how it is laid out. A checklist may be emptied (None); the chart then says so.

import { MultiSelect, type MultiOption } from "@/components/MultiSelect";
import { Choice } from "@/components/Field";
import { fmtN } from "@/lib/format";
import type { KdMetric, KdSetOptions, KdView } from "./kd";

export const queryPlace = (v: string) => (v === "data" ? "at stored points" : "at random points");

const METRICS: [KdMetric, string][] = [
  ["time", "time per operation"],
  ["l1", "L1 misses per operation"],
  ["llc", "last-level misses per operation"],
];

// A label in a fixed column and its control beside it, so every control of the panel starts at the same edge.
export const ViewRow = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="mt-1 flex flex-wrap items-start gap-x-2 gap-y-1">
    <span className="w-24 shrink-0 pt-0.5">{label}</span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

// A checklist (as in Compare variants) over a list of values; the ticked values stay in the options' order.
function Checklist(props: { title: string; options: MultiOption[]; value: string[]; onChange(value: string[]): void }) {
  const { options, value } = props;
  const pick = (keep: (v: string) => boolean) => props.onChange(options.map((o) => o.value).filter(keep));
  return (
    <MultiSelect
      title={props.title}
      options={options}
      checked={new Set(value)}
      onChange={(v, on) => pick((x) => (x === v ? on : value.includes(x)))}
      onAll={() => pick(() => true)}
      onNone={() => pick(() => false)}
    />
  );
}

export function KdViewControls(props: { options: KdSetOptions; view: KdView; onView(patch: Partial<KdView>): void }) {
  const { options: o, view, onView } = props;
  const several = o.depths.length > 0;
  return (
    <div className="mt-1 text-xs text-muted-foreground">
      <ViewRow label="Show">
        <div className="flex flex-wrap items-center gap-2">
          <Choice
            value={view.metric}
            onChange={(v) => onView({ metric: v as KdMetric })}
            options={METRICS}
            className="w-auto"
          />
          <Checklist
            title="Queries"
            options={o.queries.map((q) => ({ value: q.id, label: q.label }))}
            value={view.queries}
            onChange={(v) => onView({ queries: v })}
          />
          <Checklist
            title="Points"
            options={o.ns.map((n) => ({ value: String(n), label: fmtN(n) }))}
            value={view.ns.map(String)}
            onChange={(v) => onView({ ns: v.map(Number) })}
          />
          <Checklist
            title="Distributions"
            options={o.dists.map((d) => ({ value: d, label: d }))}
            value={view.dists}
            onChange={(v) => onView({ dists: v })}
          />
        </div>
      </ViewRow>
      {several && (
        <ViewRow label="Layout">
          <Choice
            value={view.layout}
            onChange={(v) => onView({ layout: v as KdView["layout"] })}
            options={[
              ["bars", "bars"],
              ["depth", "against PCL depth"],
            ]}
            className="w-auto"
          />
        </ViewRow>
      )}
      {o.queryModes.length > 1 && (
        <ViewRow label="Queries at">
          <Choice
            value={view.queryMode}
            onChange={(v) => onView({ queryMode: v })}
            options={o.queryModes.map((v) => [v, queryPlace(v)] as [string, string])}
            className="w-auto"
          />
        </ViewRow>
      )}
      {o.leaves.length > 1 && (
        <ViewRow label="kd leaf size">
          <Choice
            value={String(view.leaf)}
            onChange={(v) => onView({ leaf: Number(v) })}
            options={o.leaves.map(String)}
            className="w-auto"
          />
        </ViewRow>
      )}
      {several && view.layout === "bars" && view.depth !== undefined && (
        <ViewRow label="PCL depth">
          <Choice
            value={String(view.depth)}
            onChange={(v) => onView({ depth: Number(v) })}
            options={o.depths.map(String)}
            className="w-auto"
          />
        </ViewRow>
      )}
    </div>
  );
}
