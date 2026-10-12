// The selected operation: its query point as a pin through every level, the
// range box if it has one, and the nodes it touches as a path in visit order.

import { Line } from "@react-three/drei";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { PATH } from "@/lib/colors";
import { currentEvent, useStore } from "@/state/store";
import { levelGap, nodePosition, opPath, type Vec3 } from "./geometry";

export function OperationOverlay() {
  const tree = useStore((s) => s.tree);
  const nodeRow = useStore((s) => s.nodeRow);
  const trace = useStore((s) => s.trace);
  const selectedOp = useStore((s) => s.selectedOp);
  const step = useStore((s) => s.step);
  const cur = useStore(currentEvent);
  const op = trace?.ops[selectedOp];

  const gap = tree ? levelGap(tree.levels) : 0;
  const path = useMemo(
    () => (tree && trace && op ? opPath(tree, nodeRow, trace.events, op, step, gap) : []),
    [tree, nodeRow, trace, op, step, gap],
  );
  const dots = useMemo(
    () => new THREE.BufferGeometry().setFromPoints(path.map((p) => new THREE.Vector3(...p))),
    [path],
  );
  useEffect(() => () => dots.dispose(), [dots]);

  if (!tree || !trace || !op) return null;
  const top = (tree.levels - 1) * gap;
  const qx = op.point[0] - 0.5,
    qz = op.point[1] - 0.5;
  const row = cur >= 0 ? nodeRow.get(trace.events.node[cur]) : undefined;
  let box: Vec3[] | null = null;
  if (op.box) {
    const [x0, y0, x1, y1] = op.box.map((v) => v - 0.5);
    box = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ].map(([x, z]) => [x, 0.001, z]);
  }
  return (
    <>
      <Line
        points={[
          [qx, 0, qz],
          [qx, top + gap / 2, qz],
        ]}
        color={PATH}
        lineWidth={1}
        dashed
        dashSize={0.01}
        gapSize={0.01}
      />
      {box && <Line points={box} color={PATH} lineWidth={1} />}
      {path.length > 1 && <Line points={path} color={PATH} lineWidth={1} />}
      <points geometry={dots}>
        <pointsMaterial color={PATH} size={6} sizeAttenuation={false} />
      </points>
      {row !== undefined && (
        <mesh position={nodePosition(tree, row, gap)}>
          <sphereGeometry args={[0.012, 16, 12]} />
          <meshBasicMaterial color={PATH} />
        </mesh>
      )}
    </>
  );
}
