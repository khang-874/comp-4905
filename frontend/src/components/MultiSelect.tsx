// A button that opens a checklist, built on the shadcn popover.

import type { ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface MultiOption {
  value: string;
  label: string;
  hint?: ReactNode;
  // Shown at the end of the row, outside the checkbox label.
  action?: ReactNode;
}

// A button that opens a checklist, built on the shadcn popover.
export function MultiSelect(props: {
  title: string;
  options: MultiOption[];
  checked: Set<string>;
  onChange(value: string, checked: boolean): void;
  onAll(): void;
  onNone(): void;
  empty?: string;
  className?: string;
}) {
  const { options, checked } = props;
  const count = options.filter((o) => checked.has(o.value)).length;
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border bg-white px-2 text-sm",
          props.className,
        )}
      >
        <span className="text-muted-foreground">{props.title}</span>
        <b>{count === options.length ? `all ${count}` : `${count} of ${options.length}`}</b>
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="z-50 max-h-80 w-max max-w-[min(36rem,90vw)] overflow-y-auto rounded-md border bg-popover p-2 text-sm text-popover-foreground shadow-md"
      >
        <div className="mb-1 flex gap-3 text-xs">
          <button
            type="button"
            className="cursor-pointer text-muted-foreground hover:text-foreground"
            onClick={props.onAll}
          >
            All
          </button>
          <button
            type="button"
            className="cursor-pointer text-muted-foreground hover:text-foreground"
            onClick={props.onNone}
          >
            None
          </button>
        </div>
        <ul>
          {options.map((o) => (
            <li key={o.value} className="flex items-baseline gap-2 py-px">
              <label className="flex cursor-pointer items-baseline gap-1.5">
                <Checkbox
                  className="translate-y-0.5"
                  checked={checked.has(o.value)}
                  onCheckedChange={(c) => props.onChange(o.value, c === true)}
                />
                <span>{o.label}</span>
                {o.hint && <small className="text-subtle-foreground">{o.hint}</small>}
              </label>
              {o.action && <span className="ml-auto">{o.action}</span>}
            </li>
          ))}
          {!options.length && <li className="text-subtle-foreground">{props.empty ?? "Nothing to choose."}</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
