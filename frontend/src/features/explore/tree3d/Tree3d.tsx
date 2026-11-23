// The 3D tree: the points of a small 3D tree, the cells of one skip level as boxes, and the cells and points one
// query reads in orange. See geometry.ts. Rendered on demand, as Structure3d.

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { Choice, Field, NumberInput } from "@/components/Field";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Panel } from "@/components/Panel";
import { ErrorText, Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { GRID, IDLE, INK, PATH, SURFACE, levelColor } from "@/lib/colors";
import { useStore } from "@/state/store";
import { useTree3 } from "@/state/tree3d";
import {
  boxEdges,
  cellOf,
  internalRows,
  pointPositions,
  pointRows,
  toScene,
  touchedCells,
  type Cell,
} from "./geometry";

function lines(cells: Cell[], color: string) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(boxEdges(cells), 3));
  return { g, color };
}

function dots(positions: Float32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return g;
}

function Scene() {
  const data = useTree3((s) => s.data);
  const level = useTree3((s) => s.form.level);
  const built = useMemo(() => {
    if (!data) return null;
    const touched = touchedCells(data);
    return {
      frame: lines([{ min: [0, 0, 0], side: 1 }], GRID),
      cells: lines(
        internalRows(data, level).map((r) => cellOf(data, r)),
        levelColor(level, data.levels),
      ),
      path: lines(touched.internal, PATH),
      points: dots(pointPositions(data, pointRows(data))),
      touchedPoints: dots(Float32Array.from(touched.leaves.flatMap(toScene))),
      query: dots(Float32Array.from(toScene(data.query.point))),
      box: data.query.box
        ? lines(
            [
              {
                min: data.query.box.slice(0, 3) as [number, number, number],
                side: data.query.box[3] - data.query.box[0],
              },
            ],
            INK,
          )
        : null,
    };
  }, [data, level]);
  useEffect(
    () => () => void (built && Object.values(built).forEach((v) => v && ("g" in v ? v.g : v).dispose())),
    [built],
  );
  if (!built) return null;
  return (
    <>
      <lineSegments geometry={built.frame.g}>
        <lineBasicMaterial color={built.frame.color} />
      </lineSegments>
      <lineSegments geometry={built.cells.g}>
        <lineBasicMaterial color={built.cells.color} transparent opacity={0.6} />
      </lineSegments>
      <points geometry={built.points}>
        <pointsMaterial color={IDLE} size={3} sizeAttenuation={false} />
      </points>
      <lineSegments geometry={built.path.g}>
        <lineBasicMaterial color={built.path.color} />
      </lineSegments>
      <points geometry={built.touchedPoints}>
        <pointsMaterial color={PATH} size={7} sizeAttenuation={false} />
      </points>
      {built.box && (
        <lineSegments geometry={built.box.g}>
          <lineBasicMaterial color={built.box.color} />
        </lineSegments>
      )}
      <points geometry={built.query}>
        <pointsMaterial color={INK} size={9} sizeAttenuation={false} />
      </points>
    </>
  );
}

export function Tree3d({ className }: { className?: string }) {
  const machine = useStore((s) => s.machine);
  const form = useTree3((s) => s.form);
  const setForm = useTree3((s) => s.setForm);
  const data = useTree3((s) => s.data);
  const loading = useTree3((s) => s.loading);
  const error = useTree3((s) => s.error);
  const load = useTree3((s) => s.load);

  useEffect(() => {
    const s = useTree3.getState();
    if (!s.data && !s.loading) void s.load();
  }, []);

  const q = data?.query;
  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className ?? ""}`}>
      <div className="rounded-md border bg-card px-2.5 py-1.5 text-sm">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-x-4">
          <Field label="Points">
            <NumberInput value={form.n} min={10} max={20000} onChange={(n) => setForm({ n })} />
          </Field>
          <Field label="Distribution">
            <Choice value={form.dist} onChange={(dist) => setForm({ dist })} options={machine?.distributions ?? []} />
          </Field>
          <Field label="Variant">
            <Choice
              value={form.variant}
              onChange={(variant) => setForm({ variant })}
              options={["baseline", "compact32", "tower32"]}
            />
          </Field>
          <Field label="Query">
            <Choice
              value={form.op}
              onChange={(op) => setForm({ op })}
              options={[
                ["locate", "locate a point"],
                ["nn", "nearest neighbour"],
                ["range", "range (box)"],
              ]}
            />
          </Field>
          <Field label="At x">
            <NumberInput value={form.x} min={0} max={0.999999} step={0.05} onChange={(x) => setForm({ x })} />
          </Field>
          <Field label="At y">
            <NumberInput value={form.y} min={0} max={0.999999} step={0.05} onChange={(y) => setForm({ y })} />
          </Field>
          <Field label="At z">
            <NumberInput value={form.z} min={0} max={0.999999} step={0.05} onChange={(z) => setForm({ z })} />
          </Field>
          <Field label="Skip level drawn">
            <NumberInput
              value={form.level}
              min={0}
              max={Math.max(0, (data?.levels ?? 1) - 1)}
              onChange={(level) => setForm({ level })}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={loading} onClick={load}>
              {loading ? "Loading…" : "Load"}
            </Button>
          </div>
        </div>
        <ErrorText>{error}</ErrorText>
        {data && q && (
          <p className="pt-1 text-xs text-muted-foreground" data-testid="tree3-summary">
            {data.variant}: {data.id.length} nodes of {data.node_bytes} bytes ({data.leaf_bytes} for a leaf),{" "}
            {data.levels} skip levels. The query read {q.touched.length} nodes ({q.reads.length} reads) in {q.lines}{" "}
            cache lines
            {q.found !== undefined ? (q.found ? ", found" : ", not stored") : ""}
            {q.reported !== undefined ? `, reported ${q.reported}` : ""}.
          </p>
        )}
      </div>
      <Panel
        className="min-h-0 flex-1"
        title="Octree"
        description="Grey dots are the stored points; boxes are the cells of one skip level; orange is what the query reads; the black dot is the query."
      >
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <ErrorBoundary
            fallback={<Note className="px-2.5">The 3D view needs WebGL, which this browser could not start.</Note>}
          >
            <Canvas
              data-testid="tree3-canvas"
              frameloop="demand"
              flat
              camera={{ fov: 40, near: 0.01, far: 50, position: [1.6, 1.2, 1.8] }}
              gl={{ antialias: true }}
            >
              <color attach="background" args={[SURFACE]} />
              <OrbitControls makeDefault enableDamping />
              <Scene />
            </Canvas>
          </ErrorBoundary>
        </div>
      </Panel>
    </div>
  );
}
