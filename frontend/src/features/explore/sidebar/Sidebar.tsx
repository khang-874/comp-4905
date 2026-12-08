// Controls of the Quadtree tab (shown only there): build a tree, run one operation, and read it step by step.

import type { ReactNode } from "react";
import { ErrorText } from "@/components/StatTable";
import { useStore } from "@/state/store";
import { BuildSection } from "./BuildSection";
import { OperationSection } from "./OperationSection";
import { QuerySection } from "./QuerySection";

export function SidebarFrame({ children }: { children?: ReactNode }) {
  return (
    <aside className="h-full overflow-y-auto rounded-md border bg-card px-3.5 py-3">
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
      <QuerySection />
      <OperationSection />
      <ErrorText>{error}</ErrorText>
    </SidebarFrame>
  );
}
