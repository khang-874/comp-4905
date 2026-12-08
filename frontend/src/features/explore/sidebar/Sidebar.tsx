// Controls of the Quadtree tab (shown only there): build a tree, run operations, pick the operation and access to
// inspect.

import type { ReactNode } from "react";
import { ErrorText } from "@/components/StatTable";
import { useStore } from "@/state/store";
import { BuildSection } from "./BuildSection";
import { InspectSection } from "./InspectSection";
import { OperationsSection } from "./OperationsSection";

export function SidebarFrame({ children }: { children?: ReactNode }) {
  return (
    <aside className="h-full overflow-y-auto border-r bg-card px-3.5 py-3">
      <h1 className="mb-0.5 text-[15px] font-bold">Skip quadtree cache explorer</h1>
      {children}
    </aside>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mt-4 mb-1.5 text-xs font-bold tracking-wider text-muted-foreground uppercase">{children}</h3>;
}

export function Sidebar() {
  const error = useStore((s) => s.error);
  return (
    <SidebarFrame>
      <BuildSection />
      <OperationsSection />
      <InspectSection />
      <ErrorText>{error}</ErrorText>
    </SidebarFrame>
  );
}
