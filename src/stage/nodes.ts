import * as THREE from "three";
import type { NodeState, SceneNode } from "../core/types.ts";
import { disposeAll, SHAPES } from "./shapes.ts";

const COUNT_COLOR = 0xfde68a;

export interface NodeView {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  counts: THREE.Group;
  base: THREE.Vector3;
  top: number;
  label: HTMLDivElement;
  state: HTMLSpanElement;
}

export function createNode(n: SceneNode, base: THREE.Vector3): NodeView {
  const { color, geometry: create } = SHAPES[n.kind];
  const geometry = create();
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const top = bounds.max.y - bounds.min.y;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color, emissive: color, transparent: true }),
  );
  mesh.position.copy(base).setY(-bounds.min.y);
  const counts = new THREE.Group();
  counts.position.copy(base).setY(top + 0.2);
  const label = document.createElement("div");
  label.className = "node-label";
  label.dataset["node"] = n.id;
  const name = document.createElement("strong");
  name.textContent = n.label;
  const state = document.createElement("span");
  label.append(name, state);
  return { mesh, counts, base, top, label, state };
}

function showCount(group: THREE.Group, n: number): void {
  disposeAll(group);
  for (let i = 0; i < n; i++) {
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.24, 0.24),
      new THREE.MeshStandardMaterial({
        color: COUNT_COLOR,
        emissive: COUNT_COLOR,
        emissiveIntensity: 0.3,
      }),
    );
    const row = Math.floor(i / 4);
    const inRow = Math.min(4, n - row * 4);
    cube.position.set(((i % 4) - (inRow - 1) / 2) * 0.3, row * 0.3, 0);
    group.add(cube);
  }
}

const EMPTY: NodeState = { text: "" };

export function showNode(view: NodeView, active: boolean, state = EMPTY): void {
  const { text, count = 0, down = false } = state;
  view.mesh.material.emissiveIntensity = active ? 0.55 : 0.05;
  view.mesh.material.opacity = down ? 0.25 : 1;
  view.state.textContent = text;
  view.label.classList.toggle("active", active);
  view.label.classList.toggle("down", down);
  showCount(view.counts, count);
}
