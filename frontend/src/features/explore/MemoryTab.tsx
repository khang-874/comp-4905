import { useRef } from "react";
import { useDefaultLayout, type GroupImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { AddressTime } from "./AddressTime";
import { MemoryMap } from "./MemoryMap";

const ROWS = { map: 60, address: 40 };

// The memory map above the address-over-time plot: both draw the trace of the session built with the controls on the
// left. Dragging the divider resizes them (kept in localStorage); a double-click resets it.
export function MemoryTab() {
  const rows = useDefaultLayout({ id: "explore-rows" });
  const rowsRef = useRef<GroupImperativeHandle>(null);
  return (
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
  );
}
