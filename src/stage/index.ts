import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { step } from "../core/dsl.ts";
import { linksOf } from "../core/player.ts";
import { orderMark, phaseAt, totalMs } from "../core/timeline.ts";
import type { NodeState, Scene, Step } from "../core/types.ts";
import { layoutLabels } from "./label-layer.ts";
import { createNode, type NodeView, showNode } from "./nodes.ts";
import { createPacket, finishPacket, type Packet, placePacket } from "./packets.ts";
import { disposeAll } from "./shapes.ts";
import { fitCamera, placer, type Size } from "./view.ts";

export interface Frame {
  step: Step;
  /** 手順が始まってからの経過時間（ミリ秒）に応じた状態 */
  stateAt: (elapsed: number) => Record<string, NodeState>;
  involved: Set<string>;
}

function createWorld() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0f172a);
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(5, 10, 7);
  const things = new THREE.Group();
  const traffic = new THREE.Group();
  scene.add(
    new THREE.HemisphereLight(0xffffff, 0x334155, 2.2),
    sun,
    new THREE.GridHelper(60, 60, 0x1e293b, 0x1a2436),
    things,
    traffic,
  );
  return { scene, things, traffic };
}

function createLink(a: NodeView, b: NodeView): THREE.Line {
  const points = [a, b].map((n) => n.base.clone().setY(0.03));
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color: 0x475569 }),
  );
}

const IDLE: Frame = {
  step: step("", ""),
  stateAt: () => ({}),
  involved: new Set(),
};

export class Stage {
  readonly #container: HTMLElement;
  readonly #layer = document.createElement("div");
  readonly #world = createWorld();
  readonly #camera = new THREE.PerspectiveCamera(40, 1, 0.1, 300);
  readonly #renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  readonly #controls = new OrbitControls(this.#camera, this.#renderer.domElement);
  readonly #calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  readonly #nodes = new Map<string, NodeView>();
  #packets: Packet[] = [];
  #current: Scene | undefined;
  #frame = IDLE;
  /** 出発済みの組の数 */
  #launched = 0;
  readonly #shown = new Map<string, { state: NodeState | undefined; active: boolean }>();
  #portrait = false;
  #userMoved = false;
  #startedAt = 0;
  #laidOut = false;

  constructor(container: HTMLElement) {
    this.#container = container;
    this.#layer.className = "labels";
    container.append(this.#renderer.domElement, this.#layer);
    this.#controls.enableDamping = true;
    this.#controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.#controls.addEventListener("start", () => {
      this.#userMoved = true;
    });
    new ResizeObserver(() => this.#resize()).observe(container);
    requestAnimationFrame((now) => this.#animate(now));
  }

  load(next: Scene): void {
    this.#clearPackets();
    disposeAll(this.#world.things);
    for (const n of this.#nodes.values()) n.label.remove();
    this.#nodes.clear();
    this.#current = next;
    const size = this.#size();
    this.#portrait = size.w < size.h;
    const place = placer(next.nodes, size);
    for (const n of next.nodes) {
      const view = createNode(n, place(n));
      this.#nodes.set(n.id, view);
      this.#layer.append(view.label);
      this.#world.things.add(view.mesh, view.counts);
    }
    for (const [a, b] of linksOf(next))
      this.#world.things.add(createLink(this.#nodes.get(a)!, this.#nodes.get(b)!));
    this.resetView();
  }

  show(frame: Frame): void {
    this.#frame = frame;
    this.#laidOut = false;
    this.#clearPackets();
    this.#shown.clear();
    this.#layer.classList.toggle("quiet", frame.involved.size === 0);
    this.#startedAt = performance.now();
  }

  resetView(): void {
    this.#userMoved = false;
    this.#laidOut = false;
    // 減衰を切って更新すると、回したときの勢いの残りがなくなる
    this.#controls.enableDamping = false;
    this.#controls.update();
    this.#controls.enableDamping = true;
    this.#fit();
  }

  renderCalls(): number {
    return this.#renderer.info.render.calls;
  }

  /** パケットの移動とラベルの配置が終わったら true */
  settled(): boolean {
    return this.#laidOut;
  }

  #size(): Size {
    return { w: this.#container.clientWidth, h: this.#container.clientHeight };
  }

  #fit(): void {
    const size = this.#size();
    if (this.#nodes.size === 0 || size.w === 0 || size.h === 0) return;
    const points = [...this.#nodes.values()].map((n) => n.base);
    this.#controls.target.copy(fitCamera(this.#camera, points, size));
  }

  #resize(): void {
    const { w, h } = this.#size();
    this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.#renderer.setSize(w, h);
    this.#camera.aspect = w / Math.max(h, 1);
    this.#camera.updateProjectionMatrix();
    if (this.#current && this.#portrait !== w < h) {
      this.load(this.#current);
      this.show(this.#frame);
    } else if (!this.#userMoved) this.#fit();
    // 大きさを変えるとキャンバスが消える。次のフレームを待つと、画面が一瞬黒くなる
    this.#draw(performance.now());
  }

  #clearPackets(): void {
    disposeAll(this.#world.traffic);
    for (const p of this.#packets) p.label.remove();
    this.#packets = [];
    this.#launched = 0;
  }

  #elapsed(now: number): number {
    const total = totalMs(this.#frame.step);
    if (this.#calm.matches) return total;
    return THREE.MathUtils.clamp(now - this.#startedAt, 0, total);
  }

  /** 順番が来た組だけを出発させる。まだの組は、画面のどこにも出さない */
  #launch(index: number): void {
    const { step } = this.#frame;
    for (; this.#launched <= index; this.#launched++) {
      this.#packets.forEach(finishPacket);
      for (const m of step.phases[this.#launched]!) {
        const [from, to] = [this.#nodes.get(m.from)!, this.#nodes.get(m.to)!];
        const p = createPacket(m, from, to, orderMark(step, this.#launched));
        this.#packets.push(p);
        this.#world.traffic.add(p.trail, p.mesh);
        // 文字のない動きに空の札を出さない
        if (m.label) this.#layer.append(p.label);
      }
    }
  }

  /** 光らせるのは今動いている組の両端だけ。先に光らせると、届く前に動き出したように見える */
  #showNodes(elapsed: number, index: number): void {
    const { step, involved, stateAt } = this.#frame;
    const states = stateAt(elapsed);
    const phase = step.phases[index];
    const active = phase ? new Set(phase.flatMap((m) => [m.from, m.to])) : involved;
    for (const [id, view] of this.#nodes) {
      const next = { state: states[id], active: active.has(id) };
      const last = this.#shown.get(id);
      if (last && last.state === next.state && last.active === next.active) continue;
      this.#shown.set(id, next);
      showNode(view, next.active, next.state);
    }
  }

  #draw(now: number): void {
    const elapsed = this.#elapsed(now);
    const { step, involved } = this.#frame;
    const { index, t } = phaseAt(step, elapsed);
    this.#launch(index);
    this.#showNodes(elapsed, index);
    const pulse = this.#calm.matches ? 1 : 1 + 0.25 * Math.sin(now / 150);
    for (const p of this.#packets) if (p.mesh.visible) placePacket(p, t, pulse);
    this.#renderer.render(this.#world.scene, this.#camera);
    const arrived = elapsed >= totalMs(step);
    layoutLabels(
      { nodes: this.#nodes, packets: this.#packets, involved, arrived },
      this.#camera,
      this.#size(),
    );
    this.#laidOut = arrived;
  }

  // 何も変わらない間は描かない。開いたままでも端末の電力を使い続けないようにする
  #animate(now: number): void {
    requestAnimationFrame((next) => this.#animate(next));
    const turned = this.#controls.update();
    const pulsing = !this.#calm.matches && this.#packets.some((p) => p.status === "wait");
    if (!this.#laidOut || pulsing || turned) this.#draw(now);
  }
}
