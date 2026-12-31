import * as THREE from "three";
import type { SceneNode } from "../core/types.ts";

const FLOW_UNIT = 3;

export interface Size {
  w: number;
  h: number;
}

const isPortrait = ({ w, h }: Size): boolean => w < h;

// ラベルはノードの下に出るので、画面の端から文字の大きさのぶんだけ内側に収める
const margin = (size: Size) => ({ side: isPortrait(size) ? 48 : 80, top: 60, bottom: 64 });

const viewDirection = (size: Size): THREE.Vector3 =>
  new THREE.Vector3(...(isPortrait(size) ? [0, 2, 1] : [-0.08, 0.95, 1])).normalize();

const span = (values: number[]): number => Math.max(...values) - Math.min(...values);

// 縦長の画面では流れを上から下へ向ける。横向きのままだとノードが小さくなりすぎる。
// 流れと交わる向きの間隔は、画面の縦横比に合わせて広げ、空いた場所を使い切る
export function placer(all: SceneNode[], size: Size): (n: SceneNode) => THREE.Vector3 {
  const portrait = isPortrait(size);
  const flow = Math.max(span(all.map((n) => n.col)), 1) * FLOW_UNIT;
  const cross = Math.max(span(all.map((n) => n.row)), 1);
  const { side, top, bottom } = margin(size);
  const w = size.w - side * 2;
  const h = (size.h - top - bottom) / viewDirection(size).y;
  const unit = THREE.MathUtils.clamp((flow * (portrait ? w / h : h / w)) / cross, 1.8, 4.5);
  return (n) =>
    portrait
      ? new THREE.Vector3(n.row * unit, 0, n.col * FLOW_UNIT)
      : new THREE.Vector3(n.col * FLOW_UNIT, 0, n.row * unit);
}

export function toScreen(point: THREE.Vector3, camera: THREE.Camera, { w, h }: Size) {
  const p = point.clone().project(camera);
  return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h };
}

/** 全部の点が余白の内側に入る最短の距離へカメラを置き、見ている中心を返す */
export function fitCamera(
  camera: THREE.PerspectiveCamera,
  points: THREE.Vector3[],
  size: Size,
): THREE.Vector3 {
  const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  const dir = viewDirection(size);
  const { side, top, bottom } = margin(size);
  const placeAt = (distance: number): void => {
    camera.position.copy(center).addScaledVector(dir, distance);
    camera.lookAt(center);
    camera.updateMatrixWorld();
  };
  const inside = (point: THREE.Vector3): boolean => {
    const { x, y } = toScreen(point, camera, size);
    return x >= side && x <= size.w - side && y >= top && y <= size.h - bottom;
  };
  let near = 4;
  let far = 200;
  for (let i = 0; i < 30; i++) {
    const mid = (near + far) / 2;
    placeAt(mid);
    if (points.every(inside)) far = mid;
    else near = mid;
  }
  placeAt(far);
  return center;
}
