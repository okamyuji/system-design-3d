import * as THREE from "three";
import type { MoveStatus, NodeKind } from "../core/types.ts";

export const STATUS_COLOR: Record<MoveStatus, number> = {
  ok: 0x38bdf8,
  fail: 0xef4444,
  wait: 0xf59e0b,
};

const TOP = 1.2;

export const SHAPES: Record<NodeKind, { color: number; geometry: () => THREE.BufferGeometry }> = {
  client: { color: 0x60a5fa, geometry: () => new THREE.BoxGeometry(1.2, 0.8, 0.2) },
  server: { color: 0x4ade80, geometry: () => new THREE.BoxGeometry(0.8, TOP, 0.8) },
  worker: { color: 0xa3e635, geometry: () => new THREE.BoxGeometry(0.8, 0.8, 0.8) },
  gateway: { color: 0xf87171, geometry: () => new THREE.BoxGeometry(0.3, TOP, 1.4) },
  lb: { color: 0xfacc15, geometry: () => new THREE.BoxGeometry(1.4, 0.4, 0.8) },
  db: { color: 0xc084fc, geometry: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 24) },
  cache: { color: 0x2dd4bf, geometry: () => new THREE.OctahedronGeometry(0.6) },
  queue: { color: 0xfb923c, geometry: () => new THREE.BoxGeometry(1.6, 0.5, 0.5) },
  storage: { color: 0x818cf8, geometry: () => new THREE.CylinderGeometry(0.7, 0.55, 0.7, 24) },
  edge: { color: 0x22d3ee, geometry: () => new THREE.IcosahedronGeometry(0.6) },
  control: { color: 0xf9a8d4, geometry: () => new THREE.DodecahedronGeometry(0.55) },
  data: { color: 0xcbd5e1, geometry: () => new THREE.BoxGeometry(1, 0.2, 0.8) },
};

export function disposeAll(group: THREE.Object3D): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  group.clear();
}
