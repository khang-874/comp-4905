// A point count typed by the user: "250000", "250k" or "1.5M". Undefined when it is not a usable count.
export function parseCount(text: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kKmM]?)\s*$/.exec(text);
  if (!m) return undefined;
  const n = Math.round(Number(m[1]) * ({ "": 1, k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1));
  return n >= 1 && n <= 1e7 ? n : undefined;
}
