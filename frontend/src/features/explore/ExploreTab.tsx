import { useRef } from "react";
import { useDefaultLayout, type GroupImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { AddressTime } from "./AddressTime";
import { MemoryMap } from "./MemoryMap";
import { Structure3d } from "./structure3d/Structure3d";

const COLS = { structure: 54, right: 46 };
const ROWS = { address: 50, map: 50 };

// Dragging a divider resizes the panels; the sizes are kept in localStorage and a double-click resets them.
export function ExploreTab() {
  const cols = useDefaultLayout({ id: "explore-cols" });
  const rows = useDefaultLayout({ id: "explore-rows" });
  const colsRef = useRef<GroupImperativeHandle>(null);
  const rowsRef = useRef<GroupImperativeHandle>(null);

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      groupRef={colsRef}
      defaultLayout={cols.defaultLayout}
      onLayoutChanged={cols.onLayoutChanged}
    >
      <ResizablePanel id="structure" defaultSize={`${COLS.structure}`} minSize="25">
        <Structure3d className="h-full" />
      </ResizablePanel>
      <ResizableHandle
        className="mx-1"
        onDoubleClick={() => colsRef.current?.setLayout({ structure: COLS.structure, right: COLS.right })}
      />
      <ResizablePanel id="right" defaultSize={`${COLS.right}`} minSize="25">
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
