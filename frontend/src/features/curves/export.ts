// Downloading a result document as a JSON file.

import type { ResultDoc } from "@/api/client";

// The name the backend gives a saved result file, so an exported file can be dropped into results/ as it is.
export function exportName(doc: ResultDoc): string {
  return `${doc.machine.host}-${doc.created.replaceAll(":", "-")}.json`;
}

// Offers the result set to the browser as a file download.
export function downloadResult(doc: ResultDoc): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = exportName(doc);
  a.click();
  URL.revokeObjectURL(url);
}
