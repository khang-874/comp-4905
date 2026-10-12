import { AddressTime } from "./AddressTime";
import { MemoryMap } from "./MemoryMap";
import { Structure3d } from "./structure3d/Structure3d";

export function ExploreTab() {
  return (
    <div className="grid h-full grid-cols-[1.15fr_1fr] grid-rows-2 gap-2.5">
      <Structure3d className="row-span-2" />
      <AddressTime />
      <MemoryMap />
    </div>
  );
}
