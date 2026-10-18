// The tree itself: per skip level, one LineSegments for the cells and one
// Points for the leaves. Colours are rewritten in place when the simulation
// changes, so the vertex buffers are only rebuilt for a new tree.

import { useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { IDLE, hexToRgb, ramp } from "@/lib/colors";
import { useStore } from "@/state/store";
import { CELL_VERTS, buildLevels } from "./geometry";

function geometry(positions: Float32Array): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(positions.length), 3));
  return g;
}

const colorOf = (g: THREE.BufferGeometry) => g.getAttribute("color") as THREE.BufferAttribute;
const idle = hexToRgb(IDLE);

export function TreeLevels() {
  const tree = useStore((s) => s.tree);
  const nodeRow = useStore((s) => s.nodeRow);
  const sim = useStore((s) => s.sim);
  const pointSize = useStore((s) => s.pointSize);
  const invalidate = useThree((s) => s.invalidate);

  const built = useMemo(() => {
    if (!tree) return null;
    const data = buildLevels(tree);
    return { ...data, meshes: data.levels.map((l) => ({ cells: geometry(l.cellPos), leaves: geometry(l.leafPos) })) };
  }, [tree]);

  useEffect(() => () => built?.meshes.forEach((m) => (m.cells.dispose(), m.leaves.dispose())), [built]);

  // Idle grey everywhere, then the blue ramp by miss count for touched nodes.
  useEffect(() => {
    if (!built) return;
    for (const m of built.meshes)
      for (const attr of [colorOf(m.cells), colorOf(m.leaves)]) {
        for (let v = 0; v < attr.count; v++) attr.setXYZ(v, idle[0], idle[1], idle[2]);
        attr.needsUpdate = true;
      }
    if (sim) {
      let max = 1;
      for (const m of sim.by_node.misses) max = Math.max(max, m);
      sim.by_node.id.forEach((id, i) => {
        const s = built.slot[nodeRow.get(id) ?? -1];
        if (!s) return;
        // Log scale: a few hot nodes near the roots would flatten everything else.
        const rgb = hexToRgb(ramp(Math.log1p(sim.by_node.misses[i]) / Math.log1p(max)));
        const attr = colorOf(s.leaf ? built.meshes[s.level].leaves : built.meshes[s.level].cells);
        const verts = s.leaf ? 1 : CELL_VERTS;
        for (let v = 0; v < verts; v++) attr.setXYZ(s.index * verts + v, rgb[0], rgb[1], rgb[2]);
      });
    }
    invalidate();
  }, [built, sim, nodeRow, invalidate]);

  if (!built) return null;
  return (
    <>
      {built.meshes.map((m, level) => (
        <group key={level}>
          <lineSegments geometry={m.cells}>
            <lineBasicMaterial vertexColors />
          </lineSegments>
          <points geometry={m.leaves} visible={built.drawLeaves}>
            <pointsMaterial vertexColors size={pointSize} sizeAttenuation={false} />
          </points>
        </group>
      ))}
    </>
  );
}
