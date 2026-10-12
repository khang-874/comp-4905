import { useState } from "react";

// A boolean kept in localStorage, so a reload restores it. Falls back to the default when storage is unavailable.
export function usePersistentFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? initial : saved === "1";
    } catch {
      return initial;
    }
  });
  const set = (next: boolean) => {
    setValue(next);
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {
      // Not persisted; the flag still works for this session.
    }
  };
  return [value, set] as const;
}
