// The parameter controls of the run forms: a row of buttons that are pressed when chosen, a "+" for one more number,
// and a labelled row. Shared by the sweep form (Compare variants tab) and the kd runner.

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parseCount } from "@/features/curves/sizes";

// Each choice is a button that is pressed when chosen. Kept in the order the server lists them.
export function Chips(props: {
  names: string[];
  value: string[];
  onChange(value: string[]): void;
  text?(name: string): string;
  extra?: ReactNode; // after the last choice, in the same wrapping row (a "+" button)
}) {
  return (
    <ToggleGroup
      type="multiple"
      variant="outline"
      size="sm"
      spacing={1}
      className="flex-wrap gap-1"
      value={props.value}
      onValueChange={(v) => props.onChange(props.names.filter((n) => v.includes(n)))}
    >
      {props.names.map((n) => (
        <ToggleGroupItem
          key={n}
          value={n}
          className="h-6 min-w-0 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          {props.text ? props.text(n) : n}
        </ToggleGroupItem>
      ))}
      {props.extra}
    </ToggleGroup>
  );
}

// A "+" button that asks for one more number (a point count unless told otherwise).
export function AddSize({
  onAdd,
  what = "a point count",
  example = "e.g. 250000 or 250k",
}: {
  onAdd(n: number): void;
  what?: string;
  example?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const n = parseCount(text);
  const add = () => {
    if (n === undefined) return;
    onAdd(n);
    setText("");
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-6 px-2 text-xs" aria-label={`Add ${what}`}>
          +
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-2">
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={example}
            className="h-7 text-sm"
          />
          <Button type="submit" size="sm" className="h-7" disabled={n === undefined}>
            Add
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// Exactly one of a few numbers.
export function OneOf(props: { options: number[]; value: number; onChange(value: number): void }) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      spacing={1}
      value={String(props.value)}
      // Pressing the chosen one again would clear it; keep it.
      onValueChange={(v) => v && props.onChange(Number(v))}
    >
      {props.options.map((k) => (
        <ToggleGroupItem
          key={k}
          value={String(k)}
          className="h-6 min-w-0 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          {k}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="my-1 flex flex-col gap-1">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
