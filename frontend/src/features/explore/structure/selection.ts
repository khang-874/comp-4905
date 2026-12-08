// Which node is hovered and which is selected, for the components that show a tree's nodes (the list, the node diagram,
// the open/closed state). The Quadtree tab keeps it in the session store; another tab, such as the Octree, provides its
// own through SelectionProvider, so the same components serve both.

import { createContext, useContext } from "react";
import { useStore } from "@/state/store";

export interface Selection {
  selectedRow: number; // -1 = none
  hoverRow: number;
  setSelectedRow(row: number): void;
  setHoverRow(row: number): void;
}

const Provided = createContext<Selection | null>(null);
export const SelectionProvider = Provided.Provider;

export function useSelection(): Selection {
  const provided = useContext(Provided);
  const selectedRow = useStore((s) => s.selectedRow);
  const hoverRow = useStore((s) => s.hoverRow);
  const setSelectedRow = useStore((s) => s.setSelectedRow);
  const setHoverRow = useStore((s) => s.setHoverRow);
  return provided ?? { selectedRow, hoverRow, setSelectedRow, setHoverRow };
}
