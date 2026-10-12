import { useEffect, useRef } from "react";
import { useDefaultLayout, type GroupImperativeHandle, type PanelImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { AddressTime } from "./AddressTime";
import { MemoryMap } from "./MemoryMap";
import { Structure2d } from "./structure/Structure2d";

const COLS = { structure: 54, right: 46 };
const ROWS = { address: 50, map: 50 };

// Dragging a divider resizes the panels; the sizes are kept in localStorage and a double-click resets them.
// The right column collapses away entirely so the structure can use the full width.
export function ExploreTab({
  rightOpen,
  onRightOpenChange,
}: {
  rightOpen: boolean;
  onRightOpenChange: (open: boolean) => void;
}) {
  const cols = useDefaultLayout({ id: "explore-cols" });
  const rows = useDefaultLayout({ id: "explore-rows" });
  const colsRef = useRef<GroupImperativeHandle>(null);
  const rowsRef = useRef<GroupImperativeHandle>(null);
  const rightRef = useRef<PanelImperativeHandle>(null);

  useEffect(() => {
    const panel = rightRef.current;
    if (!panel || panel.isCollapsed() === !rightOpen) return;
    if (rightOpen) panel.expand();
    else panel.collapse();
  }, [rightOpen]);

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      groupRef={colsRef}
      defaultLayout={cols.defaultLayout}
      onLayoutChanged={cols.onLayoutChanged}
    >
      <ResizablePanel id="structure" defaultSize={`${COLS.structure}`} minSize="25">
        <Structure2d className="h-full" />
      </ResizablePanel>
      <ResizableHandle
        className={rightOpen ? "mx-1" : "hidden"}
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
          <ResizablePanel id="address" defaultSize={`${ROWS.address}`} minSize="15">
            <AddressTime className="h-full" />
          </ResizablePanel>
          <ResizableHandle
            className="my-1"
            onDoubleClick={() => rowsRef.current?.setLayout({ address: ROWS.address, map: ROWS.map })}
          />
          <ResizablePanel id="map" defaultSize={`${ROWS.map}`} minSize="15">
            <MemoryMap className="h-full" />
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
