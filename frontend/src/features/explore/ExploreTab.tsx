import { useEffect, useRef } from "react";
import { useDefaultLayout, type GroupImperativeHandle, type PanelImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { AddressTime } from "./AddressTime";
import { LayoutCompare } from "./layout/LayoutCompare";
import { MemoryMap } from "./MemoryMap";
import { Tree3d } from "./tree3d/Tree3d";
import { Structure2d } from "./structure/Structure2d";

const COLS = { structure: 54, right: 46 };
const ROWS = { map: 60, address: 40 };

// Dragging a divider resizes the panels; the sizes are kept in localStorage and a double-click resets them.
// Either column collapses away entirely so the other can use the full width.
export function ExploreTab({
  structureOpen,
  onStructureOpenChange,
  rightOpen,
  onRightOpenChange,
  layoutOpen,
  tree3Open,
}: {
  structureOpen: boolean;
  onStructureOpenChange: (open: boolean) => void;
  rightOpen: boolean;
  onRightOpenChange: (open: boolean) => void;
  // Show the tower-layout comparison instead of the panels below (they stay mounted).
  layoutOpen: boolean;
  // Show the 3D tree instead (also instead of the panels below).
  tree3Open: boolean;
}) {
  const cols = useDefaultLayout({ id: "explore-cols" });
  const rows = useDefaultLayout({ id: "explore-rows" });
  const colsRef = useRef<GroupImperativeHandle>(null);
  const rowsRef = useRef<GroupImperativeHandle>(null);
  const structureRef = useRef<PanelImperativeHandle>(null);
  const rightRef = useRef<PanelImperativeHandle>(null);

  useEffect(() => {
    const panel = structureRef.current;
    if (!panel || panel.isCollapsed() === !structureOpen) return;
    if (structureOpen) panel.expand();
    else panel.collapse();
  }, [structureOpen]);

  useEffect(() => {
    const panel = rightRef.current;
    if (!panel || panel.isCollapsed() === !rightOpen) return;
    if (rightOpen) panel.expand();
    else panel.collapse();
  }, [rightOpen]);

  return (
    <>
      {layoutOpen && <LayoutCompare className="h-full" />}
      {tree3Open && <Tree3d className="h-full" />}
      <div className={layoutOpen || tree3Open ? "hidden" : "h-full"}>
        <ResizablePanelGroup
          orientation="horizontal"
          groupRef={colsRef}
          defaultLayout={cols.defaultLayout}
          onLayoutChanged={cols.onLayoutChanged}
        >
          <ResizablePanel
            id="structure"
            panelRef={structureRef}
            defaultSize={`${COLS.structure}`}
            minSize="25"
            collapsible
            collapsedSize="0"
            onResize={(size) => size.asPercentage === 0 && onStructureOpenChange(false)}
          >
            <Structure2d className="h-full" />
          </ResizablePanel>
          <ResizableHandle
            className={rightOpen && structureOpen ? "mx-1" : "hidden"}
            onDoubleClick={() => colsRef.current?.setLayout({ structure: COLS.structure, right: COLS.right })}
          />
          <ResizablePanel
            id="right"
            panelRef={rightRef}
            defaultSize={`${COLS.right}`}
            minSize="25"
            collapsible
            collapsedSize="0"
            onResize={(size) => size.asPercentage === 0 && onRightOpenChange(false)}
          >
            <ResizablePanelGroup
              orientation="vertical"
              groupRef={rowsRef}
              defaultLayout={rows.defaultLayout}
              onLayoutChanged={rows.onLayoutChanged}
            >
              <ResizablePanel id="map" defaultSize={`${ROWS.map}`} minSize="15">
                <MemoryMap className="h-full" />
              </ResizablePanel>
              <ResizableHandle
                className="my-1"
                onDoubleClick={() => rowsRef.current?.setLayout({ map: ROWS.map, address: ROWS.address })}
              />
              <ResizablePanel id="address" defaultSize={`${ROWS.address}`} minSize="15">
                <AddressTime className="h-full" />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </>
  );
}
