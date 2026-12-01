// Labelled form controls for the sidebar and the run forms: a field wrapper, a choice among options, number and text inputs.

import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

// A labelled control on one row.
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="my-1.5 grid grid-cols-[96px_1fr] items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

const control = "h-7 w-full min-w-0 bg-white px-2 py-0.5 text-sm md:text-sm shadow-none";

// Options are values, or [value, text] pairs.
export function Choice(props: {
  value: string;
  onChange(value: string): void;
  options: (string | [string, string])[];
  className?: string;
}) {
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <SelectTrigger size="sm" className={cn(control, "data-[size=sm]:h-7", props.className)}>
        <span className="truncate">
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent>
        {props.options.map((o) => {
          const [value, text] = typeof o === "string" ? [o, o] : o;
          return (
            <SelectItem key={value} value={value}>
              {text}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

// Keeps what is typed, and reports every value that parses as a number.
export function NumberInput(props: {
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
}) {
  const [text, setText] = useState(String(props.value));
  // A valid number that differs from the value means the value changed elsewhere.
  const valid = text.trim() !== "" && Number.isFinite(+text);
  const shown = valid && +text !== props.value ? String(props.value) : text;
  return (
    <Input
      type="number"
      className={control}
      value={shown}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(+e.target.value)) props.onChange(+e.target.value);
      }}
    />
  );
}

export function TextInput(props: { value: string; onChange(value: string): void }) {
  return <Input type="text" className={control} value={props.value} onChange={(e) => props.onChange(e.target.value)} />;
}
