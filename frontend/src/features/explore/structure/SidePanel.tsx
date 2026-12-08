// Right-hand side of the Structure view: the quadtree of the shown level as a
// node diagram or a list. It collapses to a thin strip so the canvas gets the
// whole width.

import { ArrowDown, PanelRightClose, PanelRightOpen } from "lucide-react";
import type { TreeColumns } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStore, type SideView } from "@/state/store";
import { useSelection } from "./selection";
import { downRow, type Replay } from "./layout";
import { TreeDiagramGL } from "./TreeDiagramGL";
import { label, TreePanel } from "./TreePanel";
import { useTreeOpen } from "./useTreeOpen";

const VIEWS: { value: SideView; text: string }[] = [
  { value: "diagram", text: "Node diagram" },
  { value: "list", text: "List" },
];

export function SidePanel(props: {
  tree: TreeColumns & { z?: number[] };
  nodeRow: Map<number, number>;
  kids: Map<number, number[]>;
  replay: Replay;
  level: number;
  step: number;
  hot: Map<number, string> | null;
  onGoDown: (level: number) => void;
}) {
  const { tree, nodeRow, kids, replay, level, step, hot, onGoDown } = props;
  const sideView = useStore((s) => s.sideView);
  const setSideView = useStore((s) => s.setSideView);
  const sideOpen = useStore((s) => s.sideOpen);
  const setSideOpen = useStore((s) => s.setSideOpen);
  const { selectedRow, setSelectedRow } = useSelection();
  const { roots, open, toggle } = useTreeOpen(tree, nodeRow, replay, level);
  const below = selectedRow >= 0 ? downRow(tree, nodeRow, selectedRow) : undefined;

  const picker = (
    <Select value={sideView} onValueChange={(v) => setSideView(v as SideView)}>
      <SelectTrigger size="sm" className="h-7 text-xs" aria-label="Tree view">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {VIEWS.map((v) => (
          <SelectItem key={v.value} value={v.value}>
            {v.text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (!sideOpen)
    return (
      <div className="shrink-0 border-l p-1">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Expand tree panel"
          title="Expand tree panel"
          onClick={() => setSideOpen(true)}
        >
          <PanelRightOpen />
        </Button>
      </div>
    );

  const shared = { tree, kids, replay, step, roots, open, toggle };
  return (
    <div className={`flex min-h-0 shrink-0 flex-col border-l ${sideView === "diagram" ? "w-72" : "w-56"}`}>
      <div className="flex items-center justify-between gap-2 px-2 py-1.5">
        <span className="text-xs font-semibold">Tree of level {level}</span>
        <div className="flex items-center gap-1">
          {picker}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Collapse tree panel"
            title="Collapse tree panel"
            onClick={() => setSideOpen(false)}
          >
            <PanelRightClose />
          </Button>
        </div>
      </div>
      {sideView === "diagram" ? <TreeDiagramGL {...shared} level={level} hot={hot} /> : <TreePanel {...shared} />}
      <div className="border-t p-1.5">
        {selectedRow >= 0 && <div className="pb-1 text-xs text-muted-foreground">{label(tree, selectedRow)}</div>}
        <Button
          variant="outline"
          size="xs"
          className="w-full"
          disabled={below === undefined}
          onClick={() => {
            if (below === undefined) return;
            onGoDown(tree.level[below]);
            setSelectedRow(below);
          }}
        >
          <ArrowDown /> {below === undefined ? "Same cell, level below" : `Same cell on level ${tree.level[below]}`}
        </Button>
      </div>
    </div>
  );
}
