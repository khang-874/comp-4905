// A titled box (title, description, legend) whose body fills the remaining height.

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// A titled box whose body fills the remaining height.
export function Panel(props: {
  title?: string;
  description?: ReactNode;
  legend?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("flex min-h-0 min-w-0 flex-col rounded-md border bg-card", props.className)}>
      {(props.title || props.description) && (
        <header className="px-2.5 pt-2 pb-1.5">
          {props.title && <h2 className="text-sm font-bold">{props.title}</h2>}
          {props.description && <p className="text-xs text-muted-foreground">{props.description}</p>}
        </header>
      )}
      {props.legend && <div className="px-2.5 pb-1.5">{props.legend}</div>}
      {props.children}
    </section>
  );
}
