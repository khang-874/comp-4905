// Quadtree tab sidebar, section 3: what the operation does, what this run of it did, and a step-by-step walk through its
// accesses.

import type { OpInfo } from "@/api/client";
import { Field } from "@/components/Field";
import { Note, StatTable } from "@/components/StatTable";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { fieldName, servedLabel } from "@/lib/format";
import { useStore } from "@/state/store";
import { describe, levelsVisited } from "./explain";
import { SectionTitle } from "./Sidebar";

const KINDS = ["read", "write", "allocate", "free"];
const point = (p: number[]) => `(${p.map((v) => v.toFixed(4)).join(", ")})`;

function outcome(o: OpInfo): string {
  if (o.type === "locate") return o.found ? "found" : "not stored";
  if (o.type.startsWith("range")) return `${o.reported} points reported`;
  if (o.type === "nn") return o.nearest ? `nearest ${point(o.nearest)}` : "empty tree";
  return o.changed ? "tree changed" : "no change";
}

export function OperationSection() {
  const t = useStore((s) => s.trace);
  const s = useStore((s) => s.sim);
  const tree = useStore((s) => s.tree);
  const nodeRow = useStore((s) => s.nodeRow);
  const selectedOp = useStore((s) => s.selectedOp);
  const step = useStore((s) => s.step);
  const setStep = useStore((s) => s.setStep);
  const o = t?.ops[selectedOp];
  const last = Math.max(0, (o?.count ?? 1) - 1);
  const e = o && step >= 0 ? o.first + step : -1;
  const row = t && e >= 0 ? nodeRow.get(t.events.node[e]) : undefined;
  const levels = t && o ? levelsVisited(t.events, o) : null;
  const offset = t && tree && row !== undefined ? t.events.addr[e] - tree.addr[row] : 0;
  return (
    <>
      <SectionTitle>3 · The operation</SectionTitle>
      {o && <p className="text-xs text-muted-foreground">{describe(o.type)}</p>}
      <Field label="Step">
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="icon-xs"
            aria-label="Previous step"
            disabled={step < 0}
            onClick={() => setStep(step - 1)}
          >
            <ChevronLeft />
          </Button>
          <Slider min={-1} max={last} step={1} value={[step]} onValueChange={([v]) => setStep(v)} />
          <Button
            variant="outline"
            size="icon-xs"
            aria-label="Next step"
            disabled={step >= last}
            onClick={() => setStep(step + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </Field>
      {t && o && (
        <>
          <StatTable
            rows={[
              ["Query point", point(o.point)],
              ["Result", outcome(o)],
              ["Accesses", o.count],
              ...(levels ? [["Skip levels read", `${levels.top} down to ${levels.bottom}`] as [string, string]] : []),
              ...(s ? [[`${s.levels[0].name} misses`, s.op_misses[selectedOp]] as [string, number]] : []),
            ]}
          />
          {e >= 0 && tree ? (
            <StatTable
              className="mt-1.5"
              rows={[
                [`Step ${step + 1} of ${o.count}`, KINDS[t.events.access[e]]],
                ["Node", `#${t.events.node[e]}, skip level ${t.events.level[e]}`],
                [
                  "Field",
                  row === undefined ? "node no longer exists" : fieldName(offset, t.events.size[e], tree.node_bytes),
                ],
                ["Address", `0x${t.events.addr[e].toString(16)}`],
                ...(s && s.served[e] !== 255
                  ? [["Served by", servedLabel(s.served[e], s.levels)] as [string, string]]
                  : []),
              ]}
            />
          ) : (
            <Note>Drag Step to walk through this operation one access at a time.</Note>
          )}
        </>
      )}
    </>
  );
}
