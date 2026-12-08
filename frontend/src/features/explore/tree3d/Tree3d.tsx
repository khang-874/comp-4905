// The Octree tab, laid out like the Quadtree tab: controls on the left, the 3D picture of one skip level in the middle
// with a strip of the levels beside it, and the nodes of that level as a diagram or a list on the right. The picture
// shows the points of a small 3D tree, the cells of the shown skip level as boxes, and the cells and points one query
// reads in orange. See geometry.ts. Rendered on demand, as Structure3d.

import { OrbitControls } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { Tree3Dump } from "@/api/client";
import { Choice, Field, NumberInput } from "@/components/Field";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Panel } from "@/components/Panel";
import { PointsSlider } from "@/components/PointsSlider";
import { ErrorText, Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { SectionTitle } from "@/features/explore/sidebar/Sidebar";
import { buildChildren, buildReplay } from "@/features/explore/structure/layout";
import { LevelMinimap } from "@/features/explore/structure/LevelMinimap";
import { SelectionProvider, type Selection } from "@/features/explore/structure/selection";
import { SidePanel } from "@/features/explore/structure/SidePanel";
import { GRID, INK, INK_2, PATH, SERIES, SURFACE } from "@/lib/colors";

// Every cell is drawn in one colour, whatever its skip level: the level is the one being shown.
const CELL = SERIES[2];
// The query point has a colour of its own (the selected node is black), so it stands out from the points and cells.
const QUERY = SERIES[0];
import { useStore } from "@/state/store";
import { useTree3 } from "@/state/tree3d";
import {
  boxEdges,
  boxFaces,
  cellOf,
  internalRows,
  levelCounts,
  pointPositions,
  pointRows,
  rowById,
  shapeOf,
  toScene,
  touchedCells,
  touchedRows,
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

// A selected or hovered node: its cell as a box, or its point as a big dot.
function marked(data: Tree3Dump, row: number, color: string) {
  const s = shapeOf(data, row);
  return {
    color,
    cell: s.cell ? lines([s.cell], color).g : null,
    point: s.point ? dots(Float32Array.from(toScene(s.point))) : null,
  };
}

function Scene({ selectedRow, hoverRow }: { selectedRow: number; hoverRow: number }) {
  const data = useTree3((s) => s.data);
  const level = useTree3((s) => s.form.level);
  const built = useMemo(() => {
    if (!data) return null;
    const touched = touchedCells(data, level);
    return {
      frame: lines([{ min: [0, 0, 0], side: 1 }], GRID),
      cells: lines(
        internalRows(data, level).map((r) => cellOf(data, r)),
        CELL,
      ),
      path: lines(touched.internal, PATH),
      // The cells the query reads on this level, filled, so that a single one (often the whole cube) cannot be missed.
      read: dots(boxFaces(touched.internal)),
      points: dots(pointPositions(data, pointRows(data, level))),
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
  // The node picked in the list or the diagram: the selected one in black, the one under the pointer in grey.
  const marks = useMemo(
    () =>
      data
        ? [marked(data, selectedRow, INK), ...(hoverRow !== selectedRow ? [marked(data, hoverRow, INK_2)] : [])]
        : [],
    [data, selectedRow, hoverRow],
  );
  useEffect(
    () => () =>
      marks.forEach((m) => {
        m.cell?.dispose();
        m.point?.dispose();
      }),
    [marks],
  );
  // The canvas draws only on demand. Removing the marks of a node that is no longer hovered does not ask for a frame
  // by itself, so the old highlight would stay on screen until something else redraws; ask for one explicitly.
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [marks, built, invalidate]);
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
        <pointsMaterial color={INK_2} size={3} sizeAttenuation={false} />
      </points>
      <mesh geometry={built.read}>
        <meshBasicMaterial color={PATH} transparent opacity={0.1} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={built.path.g}>
        <lineBasicMaterial color={built.path.color} />
      </lineSegments>
      <points geometry={built.touchedPoints}>
        <pointsMaterial color={PATH} size={5} sizeAttenuation={false} />
      </points>
      {built.box && (
        <lineSegments geometry={built.box.g}>
          <lineBasicMaterial color={built.box.color} />
        </lineSegments>
      )}
      <points geometry={built.query}>
        <pointsMaterial color={QUERY} size={9} sizeAttenuation={false} />
      </points>
      {marks.map((m, i) => (
        <group key={i}>
          {m.cell && (
            <lineSegments geometry={m.cell}>
              <lineBasicMaterial color={m.color} />
            </lineSegments>
          )}
          {m.point && (
            <points geometry={m.point}>
              <pointsMaterial color={m.color} size={11} sizeAttenuation={false} />
            </points>
          )}
        </group>
      ))}
    </>
  );
}

export function Tree3d({ className }: { className?: string }) {
  const machine = useStore((s) => s.machine);
  const form = useTree3((s) => s.form);
  const setForm = useTree3((s) => s.setForm);
  const data = useTree3((s) => s.data);
  const version = useTree3((s) => s.version);
  const loading = useTree3((s) => s.loading);
  const error = useTree3((s) => s.error);
  const load = useTree3((s) => s.load);
  const selectedRow = useTree3((s) => s.selectedRow);
  const hoverRow = useTree3((s) => s.hoverRow);
  const setSelectedRow = useTree3((s) => s.setSelectedRow);
  const setHoverRow = useTree3((s) => s.setHoverRow);

  useEffect(() => {
    const s = useTree3.getState();
    if (!s.data && !s.loading) void s.load();
  }, []);

  const nodeRow = useMemo(() => (data ? rowById(data) : new Map<number, number>()), [data]);
  const replay = useMemo(() => (data ? buildReplay(data) : null), [data]);
  const kids = useMemo(() => (data ? buildChildren(data, nodeRow) : new Map<number, number[]>()), [data, nodeRow]);
  // The nodes the query reads are drawn in the query's colour in the node diagram.
  const hot = useMemo(() => (data ? new Map(touchedRows(data).map((r) => [r, PATH])) : null), [data]);
  const selection = useMemo<Selection>(
    () => ({ selectedRow, hoverRow, setSelectedRow, setHoverRow }),
    [selectedRow, hoverRow, setSelectedRow, setHoverRow],
  );

  const level = data ? Math.min(form.level, data.levels - 1) : 0;
  const total = data?.id.length ?? 0;
  const counts = useMemo(() => (data ? levelCounts(data, level) : null), [data, level]);
  const q = data?.query;
  return (
    <SelectionProvider value={selection}>
      <div className={`flex min-h-0 gap-2 ${className ?? ""}`}>
        <aside className="h-full w-[330px] shrink-0 overflow-y-auto rounded-md border bg-card px-3.5 py-3 text-sm">
          <SectionTitle>1 · Tree</SectionTitle>
          <Field label="Points">
            <PointsSlider value={form.n} onChange={(n) => setForm({ n })} />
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

          <SectionTitle>2 · Query</SectionTitle>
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
          <div className="my-1.5 grid grid-cols-3 gap-1.5">
            {(["x", "y", "z"] as const).map((axis) => (
              <label key={axis} className="flex min-w-0 items-center gap-1 text-muted-foreground">
                {axis}
                <NumberInput
                  value={form[axis]}
                  min={0}
                  max={0.999999}
                  step={0.05}
                  onChange={(v) => setForm({ [axis]: v })}
                />
              </label>
            ))}
          </div>
          <Button size="sm" className="mt-1 w-full" disabled={loading} onClick={load}>
            {loading ? "Loading…" : "Load"}
          </Button>
          <ErrorText>{error}</ErrorText>

          {data && q && (
            <>
              <SectionTitle>3 · The query</SectionTitle>
              <p className="text-xs text-muted-foreground" data-testid="tree3-summary">
                {data.variant}: {data.id.length} nodes of {data.node_bytes} bytes ({data.leaf_bytes} for a leaf),{" "}
                {data.levels} skip levels. The query read {q.touched.length} nodes ({q.reads.length} reads) in {q.lines}{" "}
                cache lines
                {q.found !== undefined ? (q.found ? ", found" : ", not stored") : ""}
                {q.reported !== undefined ? `, reported ${q.reported}` : ""}.
              </p>
            </>
          )}

          <SectionTitle>Key</SectionTitle>
          <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            <Swatch color={PATH} label="a node the query reads" />
            <Swatch color={QUERY} label="the query point" />
            <Swatch color={INK} label="the node you select" />
          </div>

          <SectionTitle>How to read it</SectionTitle>
          <div className="space-y-1.5 text-xs text-muted-foreground">
            <p>
              A skip level holds a sample of the points and the cells of the octree built on them: level 0 has every
              point, and each level above has about half as many. Pick a level in the strip, or in the node list.
            </p>
            <p>
              The strip shows each level from above (the x and y of its cells). The list on the right is the octree of
              the shown level; hover or select a node to see its cell in the picture. Drag to turn the picture, scroll
              to zoom.
            </p>
          </div>
        </aside>

        <Panel
          className="min-h-0 min-w-0 flex-1"
          title="Octree"
          description="Grey dots are the points of the shown skip level; boxes are its cells; orange is what the query reads on that level; the blue dot is the query."
        >
          <div className="flex min-h-0 flex-1">
            <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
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
                  <Scene selectedRow={selectedRow} hoverRow={hoverRow} />
                </Canvas>
              </ErrorBoundary>
              {data && replay && (
                <>
                  <div className="pointer-events-none absolute top-2 left-2.5 rounded bg-card/90 px-1.5 py-0.5 text-xs">
                    <b>
                      Level {level} of {data.levels - 1}
                    </b>{" "}
                    {counts && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {counts.cells.toLocaleString()} internal nodes · {counts.points.toLocaleString()} points
                      </span>
                    )}
                  </div>
                  <div className="absolute top-2 right-2 bottom-2 flex">
                    <LevelMinimap
                      tree={data}
                      replay={replay}
                      shown={level}
                      step={total}
                      onPick={(l) => setForm({ level: l })}
                    />
                  </div>
                </>
              )}
            </div>
            {data && replay && (
              <SidePanel
                key={version}
                tree={data}
                nodeRow={nodeRow}
                kids={kids}
                replay={replay}
                level={level}
                step={total}
                hot={hot}
                onGoDown={(l) => setForm({ level: l })}
              />
            )}
          </div>
        </Panel>
      </div>
    </SelectionProvider>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i className="inline-block size-2.5 rounded-xs" style={{ background: color }} />
      {label}
    </span>
  );
}
