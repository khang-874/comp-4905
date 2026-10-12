// 3D view of the whole structure: one plane per skip level, quadtree cells as
// squares on their plane, leaves as dots. Rendered on demand: a frame is drawn
// only when the camera moves or the scene changes.

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Panel } from "@/components/Panel";
import { Note } from "@/components/StatTable";
import { SURFACE } from "@/lib/colors";
import { HEIGHT, type Vec3 } from "./geometry";
import { OperationOverlay } from "./OperationOverlay";
import { TreeLevels } from "./TreeLevels";

// Frames the whole stack. Set once; afterwards the user's camera is kept.
const CAMERA = { fov: 40, near: 0.01, far: 50, position: [1.5, 1.45, 1.9] as Vec3 };
const TARGET: Vec3 = [0, HEIGHT * 0.4, 0];

export function Structure3d({ className }: { className?: string }) {
  return (
    <Panel
      className={className}
      title="Structure"
      description="Skip levels stacked bottom (level 0) to top. Nodes are coloured by misses in the current trace; the orange line is the selected operation."
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <ErrorBoundary
          fallback={<Note className="px-2.5">The 3D view needs WebGL, which this browser could not start.</Note>}
        >
          {/* `flat`: no tone mapping, so colours match lib/colors.ts. */}
          <Canvas frameloop="demand" flat camera={CAMERA} gl={{ antialias: true }}>
            <color attach="background" args={[SURFACE]} />
            <OrbitControls makeDefault enableDamping target={TARGET} />
            <TreeLevels />
            <OperationOverlay />
          </Canvas>
        </ErrorBoundary>
      </div>
    </Panel>
  );
}
