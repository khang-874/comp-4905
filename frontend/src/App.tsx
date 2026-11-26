import { Box, Layers, Network, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { CursorTooltip } from "@/components/CursorTooltip";
import { ErrorText } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ExploreTab } from "@/features/explore/ExploreTab";
import { Sidebar, SidebarFrame } from "@/features/explore/sidebar/Sidebar";
import { KdTab } from "@/features/kd/KdTab";
import { ResultsTab } from "@/features/results/ResultsTab";
import { usePersistentFlag } from "@/lib/usePersistentFlag";
import { useStore } from "@/state/store";

const TABS = [
  ["explore", "Explore a trace"],
  ["results", "Results"],
  ["kd", "Against a kd-tree"],
] as const;

// "#curves" and "#compare" are the two tabs that became Results, so older links still open it.
const tabFromHash = () =>
  location.hash === "#kd" ? "kd" : ["#results", "#curves", "#compare"].includes(location.hash) ? "results" : "explore";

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
  const [rightOpen, setRightOpen] = usePersistentFlag("panel-right-open", true);
  // The tree drawing is hidden by default; the memory map and address plots use the full width.
  const [structureOpen, setStructureOpen] = usePersistentFlag("panel-structure-open", false);
  // The tower-layout comparison replaces the Explore panels while it is open.
  const [layoutOpen, setLayoutOpen] = useState(false);
  // The 3D tree replaces them too; at most one of the two is open.
  const [tree3Open, setTree3Open] = useState(false);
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
          {tab === "explore" && (
            <>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={leftOpen ? "Collapse controls" : "Expand controls"}
                title={leftOpen ? "Collapse controls" : "Expand controls"}
                onClick={() => setLeftOpen(!leftOpen)}
              >
                {leftOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
              </Button>
              <Button
                variant={layoutOpen ? "secondary" : "ghost"}
                size="icon-xs"
                aria-label={layoutOpen ? "Hide tower layout" : "Show tower layout"}
                title={layoutOpen ? "Hide tower layout" : "Compare the memory layout of baseline and tower32"}
                onClick={() => (setLayoutOpen(!layoutOpen), setTree3Open(false))}
              >
                <Layers />
              </Button>
              <Button
                variant={tree3Open ? "secondary" : "ghost"}
                size="icon-xs"
                aria-label={tree3Open ? "Hide 3D tree" : "Show 3D tree"}
                title={tree3Open ? "Hide 3D tree" : "A small 3D tree (octree) and the path of one query"}
                onClick={() => (setTree3Open(!tree3Open), setLayoutOpen(false))}
              >
                <Box />
              </Button>
              {/* At least one of the two stays open, so the tab is never blank. */}
              <Button
                variant={structureOpen ? "secondary" : "ghost"}
                size="icon-xs"
                aria-label={structureOpen ? "Hide tree drawing" : "Show tree drawing"}
                title={structureOpen ? "Hide tree drawing" : "Show tree drawing"}
                disabled={structureOpen && !rightOpen}
                onClick={() => setStructureOpen(!structureOpen)}
              >
                <Network />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={rightOpen ? "Collapse right panel" : "Expand right panel"}
                title={rightOpen ? "Collapse right panel" : "Expand right panel"}
                disabled={rightOpen && !structureOpen}
                onClick={() => setRightOpen(!rightOpen)}
              >
                {rightOpen ? <PanelRightClose /> : <PanelRightOpen />}
              </Button>
            </>
          )}
        </div>
        {/* The controls (build, operations, cache model, inspect) belong to this tab only, as the other tabs keep
            theirs inside the tab. Hidden rather than unmounted, so they keep their state while collapsed. */}
        <TabsContent value="explore" forceMount className="flex min-h-0 flex-1 data-[state=inactive]:hidden">
          <div className={leftOpen ? "h-full w-[330px] shrink-0" : "hidden"}>
            <Sidebar />
          </div>
          <div className="min-h-0 min-w-0 flex-1 px-3 pb-3">
            <ExploreTab
              structureOpen={structureOpen}
              onStructureOpenChange={setStructureOpen}
              rightOpen={rightOpen}
              onRightOpenChange={setRightOpen}
              layoutOpen={layoutOpen}
              tree3Open={tree3Open}
            />
          </div>
        </TabsContent>
        <TabsContent value="results" forceMount className={content}>
          <ResultsTab active={tab === "results"} />
        </TabsContent>
        <TabsContent value="kd" forceMount className={content}>
          <KdTab active={tab === "kd"} />
        </TabsContent>
      </Tabs>
      <CursorTooltip />
    </div>
  );
}
