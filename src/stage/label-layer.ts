import type { Camera } from "three";
import { type LabelBox, placeLabels } from "../core/labels.ts";
import type { NodeView } from "./nodes.ts";
import type { Packet } from "./packets.ts";
import { type Size, toScreen } from "./view.ts";

interface Tag extends LabelBox {
  el: HTMLElement;
}

function moveTo(el: HTMLElement, at: { x: number; y: number }): void {
  el.style.transform = `translate(${at.x}px, ${at.y}px)`;
}

function nodeTag([id, n]: [string, NodeView], camera: Camera, size: Size, must: boolean): Tag {
  const at = toScreen(n.base.clone().setY(-0.15), camera, size);
  const { offsetWidth: w, offsetHeight: h } = n.label;
  return { id: `n:${id}`, el: n.label, w, h, x: at.x - w / 2, y: at.y, must };
}

function packetTag(p: Packet, i: number, camera: Camera, size: Size): Tag {
  const at = toScreen(p.mesh.position, camera, size);
  const { offsetWidth: w, offsetHeight: h } = p.label;
  return { id: `p:${i}`, el: p.label, w, h, x: at.x - w / 2, y: at.y - h - 10, must: true };
}

export interface Tags {
  nodes: Map<string, NodeView>;
  packets: Packet[];
  involved: Set<string>;
  arrived: boolean;
}

export function layoutLabels(
  { nodes, packets, involved, arrived }: Tags,
  camera: Camera,
  size: Size,
): void {
  const fixed = [...nodes].map((n) => nodeTag(n, camera, size, involved.has(n[0])));
  const moving = packets
    .filter((p) => p.label.isConnected)
    .map((p, i) => packetTag(p, i, camera, size));
  // 移動中の札までよけさせると、ほかの札が動き続けて読めない
  const tags = arrived ? [...fixed, ...moving] : fixed;
  const spots = placeLabels(tags, size);
  for (const tag of tags) {
    const at = spots.get(tag.id);
    tag.el.classList.toggle("hidden", !at);
    if (at) moveTo(tag.el, at);
  }
  if (!arrived) for (const tag of moving) moveTo(tag.el, tag);
}
