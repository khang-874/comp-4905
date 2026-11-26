import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { CursorTooltip } from "@/components/CursorTooltip";
import { ErrorText } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LayoutCompare } from "@/features/explore/layout/LayoutCompare";
import { MemoryTab } from "@/features/explore/MemoryTab";
import { Sidebar, SidebarFrame } from "@/features/explore/sidebar/Sidebar";
import { Structure2d } from "@/features/explore/structure/Structure2d";
import { Tree3d } from "@/features/explore/tree3d/Tree3d";
import { KdTab } from "@/features/kd/KdTab";
import { ResultsTab } from "@/features/results/ResultsTab";
import { usePersistentFlag } from "@/lib/usePersistentFlag";
import { useStore } from "@/state/store";

const TABS = [
  ["quadtree", "Quadtree"],
  ["memory", "Memory"],
  ["tree3", "3D tree"],
  ["layout", "Tower layout"],
  ["results", "Results"],
  ["kd", "Against a kd-tree"],
] as const;
type Tab = (typeof TABS)[number][0];

// Quadtree and Memory draw the session built with the controls on the left; the other tabs keep their own controls.
const SESSION_TABS: Tab[] = ["quadtree", "memory"];

// "#explore" was the one tab that held the quadtree, the memory plots, the 3D tree and the tower layout;
// "#curves" and "#compare" became Results. Older links still open the nearest tab.
const HASHES: Record<string, Tab> = {
  "#quadtree": "quadtree",
  "#explore": "quadtree",
  "#memory": "memory",
  "#tree3": "tree3",
  "#layout": "layout",
  "#results": "results",
  "#curves": "results",
  "#compare": "results",
  "#kd": "kd",
};
const tabFromHash = (): Tab => HASHES[location.hash] ?? "quadtree";

// The tab is kept in the URL hash, so a reload or a shared link opens the same one.
function useHashTab() {
  const [tab, setTab] = useState(tabFromHash);
  useEffect(() => {
    const onChange = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return [tab, (t: string) => (location.hash = t)] as const;
}

export function App() {
  const machine = useStore((s) => s.machine);
  const machineError = useStore((s) => s.machineError);
  const status = useStore((s) => s.status);
  const init = useStore((s) => s.init);
  const [tab, setTab] = useHashTab();
  const [leftOpen, setLeftOpen] = usePersistentFlag("panel-left-open", true);
  useEffect(() => void init(), [init]);

  if (!machine)
    return (
      <div className="grid h-full grid-cols-[330px_1fr]">
        <SidebarFrame>
          <ErrorText>{machineError}</ErrorText>
        </SidebarFrame>
      </div>
    );

  // All tabs stay mounted, so the camera and loaded results survive a switch.
  const content = "min-h-0 flex-1 px-3 pb-3 data-[state=inactive]:hidden";
  return (
    <div className="h-full">
      <Tabs value={tab} onValueChange={setTab} className="h-screen min-w-0 gap-0">
        <div className="flex items-center gap-2 px-3 pt-2">
          <TabsList variant="line" className="h-8 p-0">
            {TABS.map(([value, text]) => (
              <TabsTrigger
                key={value}
                value={value}
                className="rounded-b-none px-3 text-muted-foreground after:hidden data-[state=active]:bg-card! data-[state=active]:font-semibold data-[state=active]:text-foreground"
              >
                {text}
              </TabsTrigger>
            ))}
          </TabsList>
          <span className="ml-auto text-xs text-muted-foreground">{status}</span>
          {SESSION_TABS.includes(tab) && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={leftOpen ? "Collapse controls" : "Expand controls"}
              title={leftOpen ? "Collapse controls" : "Expand controls"}
              onClick={() => setLeftOpen(!leftOpen)}
            >
              {leftOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
            </Button>
          )}
        </div>
        {/* One controls column serves the two tabs that draw the session. It is hidden, not unmounted, on the other
            tabs and when collapsed, so it keeps its state. */}
        <div className="flex min-h-0 flex-1">
          <div className={leftOpen && SESSION_TABS.includes(tab) ? "h-full w-[330px] shrink-0" : "hidden"}>
            <Sidebar />
          </div>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <TabsContent value="quadtree" forceMount className={content}>
              <Structure2d className="h-full" />
            </TabsContent>
            <TabsContent value="memory" forceMount className={content}>
              <MemoryTab />
            </TabsContent>
            <TabsContent value="tree3" forceMount className={content}>
              {tab === "tree3" && <Tree3d className="h-full" />}
            </TabsContent>
            <TabsContent value="layout" forceMount className={content}>
              {tab === "layout" && <LayoutCompare className="h-full" />}
            </TabsContent>
            <TabsContent value="results" forceMount className={content}>
              <ResultsTab active={tab === "results"} />
            </TabsContent>
            <TabsContent value="kd" forceMount className={content}>
              <KdTab active={tab === "kd"} />
            </TabsContent>
          </div>
        </div>
      </Tabs>
      <CursorTooltip />
    </div>
  );
}
