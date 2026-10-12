import { Checkbox } from "@/components/ui/checkbox";
import type { Source } from "./metrics";

// The sweeps and result files that can be drawn; ticked ones are.
export function ResultSources({
  sources,
  onToggle,
}: {
  sources: Source[];
  onToggle(index: number, shown: boolean): void;
}) {
  return (
    <div className="mt-2.5 rounded-md border bg-card px-3 py-2.5">
      <h2 className="text-sm font-bold">Result sets</h2>
      <ul className="mt-1">
        {sources.map((s, i) => (
          <li key={s.name} className="flex items-baseline gap-1.5 py-px">
            <label className="inline-flex items-center gap-1.5">
              <Checkbox checked={s.shown} onCheckedChange={(c) => onToggle(i, c === true)} />
              {s.name}
            </label>
            <small className="text-subtle-foreground">
              {s.doc.machine.cpu} · {s.doc.runs.length} runs · {s.doc.created}
              {s.doc.label ? ` · ${s.doc.label}` : ""}
            </small>
          </li>
        ))}
        {!sources.length && (
          <li>
            <small className="text-subtle-foreground">
              Nothing yet. Run a sweep above, or put result files from `make bench` (on any machine) into results/.
            </small>
          </li>
        )}
      </ul>
    </div>
  );
}
