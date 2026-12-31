import * as THREE from "three";
import { packetText } from "../core/timeline.ts";
import type { Move, MoveStatus } from "../core/types.ts";
import type { NodeView } from "./nodes.ts";
import { STATUS_COLOR } from "./shapes.ts";

// 失敗は相手の手前で、待ちは途中で止める。止まった位置で、どこまで届いたかを見せる
const STOP_AT: Record<MoveStatus, number> = { ok: 1, fail: 0.75, wait: 0.5 };

export interface Packet {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  trail: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  curve: THREE.QuadraticBezierCurve3;
  status: MoveStatus;
  label: HTMLDivElement;
}

export function createPacket(move: Move, from: NodeView, to: NodeView, order: string): Packet {
  // ノードの中に隠れないように、両端とも少し手前で止める
  const along = to.base.clone().sub(from.base).normalize().multiplyScalar(0.75);
  const a = from.base
    .clone()
    .add(along)
    .setY(from.top * 0.6);
  const b = to.base
    .clone()
    .sub(along)
    .setY(to.top * 0.6);
  const mid = a.clone().lerp(b, 0.5);
  mid.y += 0.8 + a.distanceTo(b) * 0.15;
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const color = STATUS_COLOR[move.status];
  const trail = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(curve.getPoints(40)),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7 }),
  );
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 24, 16),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6 }),
  );
  const label = document.createElement("div");
  label.className = `packet-label ${move.status}`;
  label.textContent = packetText(move, order);
  return { mesh, trail, curve, status: move.status, label };
}

/** 済んだ動きは、球を消して軌跡と札だけを薄く残す。今動いているものと見分けるため */
export function finishPacket(p: Packet): void {
  placePacket(p, 1, 1);
  p.mesh.visible = false;
  p.trail.material.opacity = 0.25;
  p.label.classList.add("past");
}

/** t は移動の進み具合（0から1）、pulse は待っている荷物の大きさ */
export function placePacket(p: Packet, t: number, pulse: number): void {
  p.mesh.position.copy(p.curve.getPoint(t * STOP_AT[p.status]));
  p.mesh.scale.setScalar(p.status === "wait" && t >= 1 ? pulse : 1);
}
