// The quadtree of the shown level as nodes joined by lines, root on top, drawn
// with three.js so it pans and zooms on the GPU: wheel zooms toward the cursor,
// dragging pans. Clicking a node selects it and opens or closes it.

import { MapControls } from "@react-three/drei";
import { Canvas, type ThreeEvent, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { TreeColumns } from "@/api/client";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Note } from "@/components/StatTable";
import { GRID, INK_2, PATH, SURFACE } from "@/lib/colors";
import type { Replay } from "./layout";
import { useSelection, type Selection } from "./selection";
import { R, edgePositions, fitCamera, inView, worldX, worldY } from "./treeGeometry";
import { layoutTree, type TreeLayout } from "./treeLayout";

const CLICK_SLOP = 3; // pixels of drag that still count as a click

export function TreeDiagramGL(props: {
  tree: TreeColumns;
  kids: Map<number, number[]>;
  replay: Replay;
  step: number;
  level: number;
  roots: number[];
  open: Set<number>;
  toggle: (row: number) => void;
  hot: Map<number, string> | null;
}) {
  const { tree, kids, replay, step, level, roots, open, toggle, hot } = props;
  const layout = useMemo(
    () => layoutTree(roots, kids, open, (r) => replay.rank[r] < step),
    [roots, kids, open, replay, step],
  );
  const selection = useSelection();
  const hovering = selection.hoverRow >= 0;
  return (
    <div
      className={`relative min-h-0 flex-1 overflow-hidden ${hovering ? "cursor-pointer" : ""}`}
      // The pointer left the diagram: no node is under it, whatever the canvas managed to report.
      onPointerLeave={() => selection.setHoverRow(-1)}
    >
      <ErrorBoundary
        fallback={<Note className="px-2.5">The node diagram needs WebGL, which this browser could not start.</Note>}
      >
        {/* `flat`: no tone mapping, so colours match lib/colors.ts. */}
        <Canvas
          orthographic
          frameloop="demand"
          flat
          camera={{ position: [0, 0, 10], zoom: 1, near: 0.1, far: 100 }}
          // A click on the empty background (not a pan) clears the selection.
          onPointerMissed={() => selection.setSelectedRow(-1)}
        >
          <color attach="background" args={[SURFACE]} />
          <MapControls makeDefault enableRotate={false} screenSpacePanning zoomToCursor />
          <Scene tree={tree} layout={layout} level={level} hot={hot} toggle={toggle} selection={selection} />
        </Canvas>
      </ErrorBoundary>
    </div>
  );
}

function Scene(props: {
  tree: TreeColumns;
  layout: TreeLayout;
  selection: Selection;
  level: number;
  hot: Map<number, string> | null;
  toggle: (row: number) => void;
}) {
  const { tree, layout, level, hot, toggle, selection } = props;
  const { selectedRow, hoverRow, setHoverRow, setSelectedRow } = selection;
  const { camera, size, invalidate, controls } = useThree();
  const get = useThree((s) => s.get);
  const n = layout.nodes.length;

  const edges = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(edgePositions(layout), 3));
    return g;
  }, [layout]);
  const pluses = useMemo(() => {
    const out: number[] = [];
    for (const nd of layout.nodes)
      if (nd.hasKids && !nd.open) {
        const x = worldX(nd.x),
          y = worldY(nd.y),
          a = R * 0.5;
        out.push(x - a, y, 0.2, x + a, y, 0.2, x, y - a, 0.2, x, y + a, 0.2);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(out), 3));
    return g;
  }, [layout]);
  useEffect(() => () => edges.dispose(), [edges]);
  useEffect(() => () => pluses.dispose(), [pluses]);

  // Fit the whole diagram when the level (or the panel size) changes; keep the user's view when nodes open or close.
  // The controls are created after the first render. Until they exist the camera cannot be aimed (their target stays at
  // the origin, and their first update would point the camera there from the fitted position, which squeezes the
  // diagram into a sliver), so "no controls yet" is part of the key: the fit runs again once they are there. A new
  // tree is a new picture too.
  const fitted = useRef<{ key: string; tree: unknown }>({ key: "", tree: null });
  useLayoutEffect(() => {
    const key = `${level}:${size.width}x${size.height}:${controls ? "controls" : "none"}`;
    if (fitted.current.key === key && fitted.current.tree === tree) return;
    fitted.current = { key, tree };
    const c = fitCamera(layout, size.width, size.height);
    const cam = get().camera as THREE.OrthographicCamera;
    cam.zoom = c.zoom;
    cam.position.set(c.cx, c.cy, 10);
    cam.updateProjectionMatrix();
    const ctl = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    ctl?.target.set(c.cx, c.cy, 0);
    ctl?.update();
    invalidate();
  }, [layout, tree, level, size.width, size.height, camera, controls, get, invalidate]);

  // Bring a selected node back into view when it is off screen.
  useEffect(() => {
    const nd = layout.nodes.find((m) => m.row === selectedRow);
    if (!nd) return;
    const x = worldX(nd.x),
      y = worldY(nd.y);
    const cam = { cx: camera.position.x, cy: camera.position.y, zoom: camera.zoom };
    if (inView(cam, size.width, size.height, x, y)) return;
    const ctl = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    get().camera.position.set(x, y, 10);
    ctl?.target.set(x, y, 0);
    ctl?.update();
    invalidate();
  }, [selectedRow, layout, camera, controls, size.width, size.height, get, invalidate]);

  // Two discs per node: the outline colour, then the fill inside it.
  const ring = useRef<THREE.InstancedMesh>(null);
  const fill = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const a = ring.current,
      b = fill.current;
    if (!a || !b) return;
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    layout.nodes.forEach((nd, i) => {
      const leaf = tree.k[nd.row] === 0;
      const r = leaf ? R / 2 : R;
      const marked = nd.row === selectedRow || nd.row === hoverRow;
      const w = marked ? 3 : 1.5;
      const colour = hot?.get(nd.row) ?? INK_2;
      const x = worldX(nd.x),
        y = worldY(nd.y);
      a.setMatrixAt(i, m.makeScale(r + w / 2, r + w / 2, 1).setPosition(x, y, 0.1));
      a.setColorAt(i, c.set(marked ? PATH : colour));
      b.setMatrixAt(i, m.makeScale(Math.max(r - w / 2, 0.01), Math.max(r - w / 2, 0.01), 1).setPosition(x, y, 0.15));
      b.setColorAt(i, c.set(leaf ? colour : SURFACE));
    });
    for (const mesh of [a, b]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    // three.js works out the bounding sphere that a ray is first tested against once, on the first ray; a new layout of
    // the same number of nodes would keep the old one.
    a.computeBoundingSphere();
    invalidate();
  }, [layout, tree, hot, selectedRow, hoverRow, invalidate]);

  // The node the pointer is over. Moving from one node to the next, three.js reports "over" the new node and then "out"
  // of the old one, so an "out" only clears the hover when it is for the node that is still hovered.
  const hovered = useRef(-1);
  const row = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
    e.instanceId === undefined ? undefined : layout.nodes[e.instanceId];

  return (
    <>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={GRID} />
      </lineSegments>
      <lineSegments geometry={pluses}>
        <lineBasicMaterial color={INK_2} />
      </lineSegments>
      <instancedMesh
        key={`ring${n}`}
        ref={ring}
        args={[undefined, undefined, n]}
        onPointerMove={(e) => {
          e.stopPropagation();
          const nd = row(e);
          if (!nd) return;
          if (hovered.current === nd.row) return; // the pointer moves many times over one node
          hovered.current = nd.row;
          setHoverRow(nd.row);
        }}
        onPointerOut={(e) => {
          const nd = row(e);
          if (nd && nd.row !== hovered.current) return;
          hovered.current = -1;
          setHoverRow(-1);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta > CLICK_SLOP) return; // a pan, not a click
          const nd = row(e);
          if (!nd) return;
          setSelectedRow(nd.row);
          if (nd.hasKids) toggle(nd.row);
        }}
      >
        <circleGeometry args={[1, 24]} />
        <meshBasicMaterial />
      </instancedMesh>
      <instancedMesh key={`fill${n}`} ref={fill} args={[undefined, undefined, n]} raycast={() => null}>
        <circleGeometry args={[1, 24]} />
        <meshBasicMaterial />
      </instancedMesh>
    </>
  );
}
