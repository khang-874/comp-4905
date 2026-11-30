// Step 1 of the kd runner, the part that depends on where the points come from: the choice between generated points and
// a data set of the user's, the list of data sets with their summary, and the upload.

import { useRef, useState } from "react";
import { api, type DatasetInfo } from "@/api/client";
import { Choice } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fmtN } from "@/lib/format";
import { uploadName } from "./kdPlan";

const pct = (f: number) => `${Number((f * 100).toPrecision(2))}%`;

export function summaryOf(d: DatasetInfo): string {
  const dup = d.duplicates ? `, ${fmtN(d.duplicates)} repeated rows dropped` : "";
  return `${d.dim}D, ${fmtN(d.distinct)} points${dup} · up to ${fmtN(d.max_n)} per run · fills ${pct(d.extent)} of the space`;
}

export function KdDataStep(props: {
  source: "generated" | "dataset";
  onSource(s: "generated" | "dataset"): void;
  datasets: DatasetInfo[];
  dataset: string | undefined;
  onDataset(name: string): void;
  onUploaded(d: DatasetInfo): void;
  disabled: boolean;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = props.datasets.find((d) => d.name === props.dataset);

  const upload = async (f: File) => {
    setBusy(true);
    setError("");
    try {
      props.onUploaded(await api.uploadDataset(uploadName(f.name), f));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = ""; // the same file can be chosen again
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        className="w-fit"
        value={props.source}
        onValueChange={(v) => v && props.onSource(v as "generated" | "dataset")}
      >
        {(
          [
            ["generated", "Generated points"],
            ["dataset", "My data sets"],
          ] as const
        ).map(([v, text]) => (
          <ToggleGroupItem
            key={v}
            value={v}
            className="h-6 min-w-0 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
          >
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {props.source === "dataset" && (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            {props.datasets.length > 0 && (
              <Choice
                value={props.dataset ?? ""}
                onChange={props.onDataset}
                options={props.datasets.map((d) => [
                  d.name,
                  `${d.name} (${d.source === "upload" ? "uploaded" : "preset"})`,
                ])}
                className="w-64"
              />
            )}
            <input
              ref={file}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])}
            />
            <Button
              variant="outline"
              size="sm"
              className="h-7"
              disabled={busy || props.disabled}
              onClick={() => file.current?.click()}
            >
              {busy ? "Checking…" : "Upload a CSV file…"}
            </Button>
          </div>
          {error && <Note className="mt-0 text-destructive">{error}</Note>}
          {current ? (
            <Note className="mt-0">
              {summaryOf(current)}.
              {current.extent < 0.01 &&
                " The data fills a small part of the space: large boxes will return almost all of it, and PCL's octree may take minutes."}
              {current.dim === 3 && " The quadtree runs without its whole-cell shortcut in 3D."}
            </Note>
          ) : (
            !error && (
              <Note className="mt-0">
                {props.datasets.length ? "Choose a data set." : "No data set yet."} A CSV file with two columns (x, y)
                or three (x, y, z), a header line is fine; the file's columns set the dimension and the data is never
                projected. The server checks it and keeps it. At least 2,000 distinct points, 200 MB at most.
              </Note>
            )
          )}
        </div>
      )}
    </div>
  );
}
