// One numbered step of a run form (Compare variants and Compare with libraries): a round number, a title, the choices.

import type { ReactNode } from "react";

export function Step(props: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[20px_1fr] gap-x-2">
      <span className="mt-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
        {props.n}
      </span>
      <div>
        <h3 className="text-xs font-bold">{props.title}</h3>
        <div className="mt-0.5">{props.children}</div>
      </div>
    </section>
  );
}
