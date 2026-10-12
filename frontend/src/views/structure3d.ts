// three.js view of the whole structure: one plane per skip level, quadtree
// cells as squares on their plane, leaves as dots. The selected operation is
// drawn as a path through the nodes it touches, in order.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { IDLE, PATH, SURFACE, hexToRgb, ramp } from "../colors";
import { currentEvent, on, state } from "../state/store";

const HEIGHT = 0.9; // height of the whole stack; the plane is 1 x 1
const MAX_DRAWN_LEAVES = 400000;

interface LevelMesh {
  cells: THREE.LineSegments;
  leaves: THREE.Points;
}

export function initStructure3d(root: HTMLElement): void {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(SURFACE);
  root.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 50);
  camera.position.set(1.1, 1.3, 1.5);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  const treeGroup = new THREE.Group();
  const overlay = new THREE.Group();
  scene.add(treeGroup, overlay);

  let levels: LevelMesh[] = [];
  // Per node row: where its vertices live, so colours can be updated in place.
  let slot: { level: number; leaf: boolean; index: number }[] = [];
  let dirty = true;
  let gap = 0.1; // vertical distance between levels
  let framed = false;

  const idle = hexToRgb(IDLE);

  // Centre of a node's cell in scene coordinates.
  function position(row: number): THREE.Vector3 {
    const t = state.tree!;
    const side = 2 ** (t.k[row] - t.coord_bits);
    return new THREE.Vector3(t.x[row] + side / 2 - 0.5, t.level[row] * gap, t.y[row] + side / 2 - 0.5);
  }

  function dispose(group: THREE.Group) {
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((m) => m.dispose());
    });
    group.clear();
  }

  function rebuildTree() {
    dispose(treeGroup);
    levels = [];
    slot = [];
    const t = state.tree;
    if (!t) return;
    const nLevels = t.levels;
    gap = HEIGHT / Math.max(nLevels - 1, 4);
    const cellCount = new Array<number>(nLevels).fill(0);
    const leafCount = new Array<number>(nLevels).fill(0);
    for (let i = 0; i < t.id.length; i++) (t.k[i] === 0 ? leafCount : cellCount)[t.level[i]]++;
    const drawLeaves = leafCount.reduce((a, b) => a + b, 0) <= MAX_DRAWN_LEAVES;

    const cellPos = cellCount.map((c) => new Float32Array(c * 8 * 3));
    const leafPos = leafCount.map((c) => new Float32Array(c * 3));
    const cellAt = new Array<number>(nLevels).fill(0);
    const leafAt = new Array<number>(nLevels).fill(0);
    for (let i = 0; i < t.id.length; i++) {
      const lvl = t.level[i];
      const yy = lvl * gap;
      if (t.k[i] === 0) {
        const j = leafAt[lvl]++;
        leafPos[lvl].set([t.x[i] - 0.5, yy, t.y[i] - 0.5], j * 3);
        slot.push({ level: lvl, leaf: true, index: j });
      } else {
        const j = cellAt[lvl]++;
        const s = 2 ** (t.k[i] - t.coord_bits);
        const x0 = t.x[i] - 0.5, z0 = t.y[i] - 0.5, x1 = x0 + s, z1 = z0 + s;
        // Four edges as line segments.
        cellPos[lvl].set([x0, yy, z0, x1, yy, z0, x1, yy, z0, x1, yy, z1, x1, yy, z1, x0, yy, z1, x0, yy, z1, x0, yy, z0], j * 24);
        slot.push({ level: lvl, leaf: false, index: j });
      }
    }
    for (let lvl = 0; lvl < nLevels; lvl++) {
      const cg = new THREE.BufferGeometry();
      cg.setAttribute("position", new THREE.BufferAttribute(cellPos[lvl], 3));
      cg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(cellPos[lvl].length), 3));
      const cells = new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ vertexColors: true }));
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.BufferAttribute(leafPos[lvl], 3));
      lg.setAttribute("color", new THREE.BufferAttribute(new Float32Array(leafPos[lvl].length), 3));
      const leaves = new THREE.Points(lg, new THREE.PointsMaterial({ vertexColors: true, size: 3, sizeAttenuation: false }));
      leaves.visible = drawLeaves;
      treeGroup.add(cells, leaves);
      levels.push({ cells, leaves });
    }
    if (!framed) {
      // Frame the whole stack once; afterwards the user's camera is kept.
      controls.target.set(0, HEIGHT * 0.4, 0);
      camera.position.set(1.5, 1.45, 1.9);
      framed = true;
    }
    recolor();
  }

  function paint(row: number, rgb: [number, number, number]) {
    const s = slot[row];
    if (!s) return;
    const mesh = s.leaf ? levels[s.level].leaves : levels[s.level].cells;
    const attr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    const verts = s.leaf ? 1 : 8;
    for (let v = 0; v < verts; v++) attr.setXYZ(s.index * verts + v, rgb[0], rgb[1], rgb[2]);
    attr.needsUpdate = true;
  }

  // Idle grey everywhere, then the blue ramp by miss count for touched nodes.
  function recolor() {
    for (const l of levels) {
      for (const mesh of [l.cells, l.leaves]) {
        const attr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
        for (let v = 0; v < attr.count; v++) attr.setXYZ(v, idle[0], idle[1], idle[2]);
        attr.needsUpdate = true;
      }
    }
    const s = state.sim;
    if (s) {
      let max = 1;
      for (const m of s.by_node.misses) max = Math.max(max, m);
      s.by_node.id.forEach((id, i) => {
        const row = state.nodeRow.get(id);
        // Log scale: a few hot nodes near the roots would flatten everything else.
        if (row !== undefined) paint(row, hexToRgb(ramp(Math.log1p(s.by_node.misses[i]) / Math.log1p(max))));
      });
    }
    dirty = true;
  }

  function rebuildOverlay() {
    dispose(overlay);
    const t = state.tree;
    const op = state.trace?.ops[state.selectedOp];
    if (!t || !op || !state.trace) {
      dirty = true;
      return;
    }
    const ev = state.trace.events;
    const top = (t.levels - 1) * gap;
    const pathColor = new THREE.Color(PATH);

    // The query point, as a vertical line through every level.
    const qx = op.point[0] - 0.5, qz = op.point[1] - 0.5;
    const pin = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(qx, 0, qz), new THREE.Vector3(qx, top + gap / 2, qz)]);
    overlay.add(new THREE.Line(pin, new THREE.LineDashedMaterial({ color: pathColor, dashSize: 0.01, gapSize: 0.01 })).computeLineDistances());
    if (op.box) {
      const [x0, y0, x1, y1] = op.box.map((v) => v - 0.5);
      const box = new THREE.BufferGeometry().setFromPoints(
        [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, z]) => new THREE.Vector3(x, 0.001, z)),
      );
      overlay.add(new THREE.Line(box, new THREE.LineBasicMaterial({ color: pathColor })));
    }

    // Nodes in the order the operation touches them. With a step selected, stop there.
    const stop = state.step >= 0 ? op.first + state.step : op.first + op.count - 1;
    const pts: THREE.Vector3[] = [];
    let last = -1;
    for (let e = op.first; e <= stop; e++) {
      const row = state.nodeRow.get(ev.node[e]);
      if (row === undefined || ev.node[e] === last) continue;
      last = ev.node[e];
      pts.push(position(row));
    }
    if (pts.length > 1)
      overlay.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: pathColor })));
    const dots = new THREE.BufferGeometry().setFromPoints(pts);
    overlay.add(new THREE.Points(dots, new THREE.PointsMaterial({ color: pathColor, size: 6, sizeAttenuation: false })));

    const cur = currentEvent();
    const row = cur >= 0 ? state.nodeRow.get(ev.node[cur]) : undefined;
    if (row !== undefined) {
      const marker = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), new THREE.MeshBasicMaterial({ color: pathColor }));
      marker.position.copy(position(row));
      overlay.add(marker);
    }
    dirty = true;
  }

  function resize() {
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(root);
  controls.addEventListener("change", () => (dirty = true));

  on(["tree"], () => {
    rebuildTree();
    rebuildOverlay();
  });
  on(["sim"], recolor);
  on(["trace", "select"], rebuildOverlay);

  renderer.setAnimationLoop(() => {
    controls.update();
    if (dirty) {
      dirty = false;
      renderer.render(scene, camera);
    }
  });
}
