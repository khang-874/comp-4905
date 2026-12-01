// Small text blocks: a label/value table, a muted note and an error line.

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Label / value rows under a sidebar section.
export function StatTable({ rows, className }: { rows: [string, ReactNode][]; className?: string }) {
  return (
    <table className={cn("mt-2 w-full border-collapse text-xs text-muted-foreground", className)}>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <td className="py-px">{label}</td>
            <td className="py-px text-right text-foreground tabular-nums">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mt-1 text-xs text-subtle-foreground", className)}>{children}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <div className="mt-1.5 text-xs whitespace-pre-wrap text-destructive">{children}</div> : null;
}
