export type NodeKind =
  | "client"
  | "server"
  | "worker"
  | "gateway"
  | "lb"
  | "db"
  | "cache"
  | "queue"
  | "storage"
  | "edge"
  | "control"
  | "data";

export interface SceneNode {
  id: string;
  kind: NodeKind;
  label: string;
  /** 横の並び。流れの向きに進むほど大きくする */
  col: number;
  /** 奥行きの並び。大きいほど手前 */
  row: number;
}

export type MoveStatus = "ok" | "fail" | "wait";

export interface Move {
  from: string;
  to: string;
  label: string;
  status: MoveStatus;
}

export interface NodeState {
  text: string;
  /** ノードの上に積む小さな箱の数。件数や残量の変化を形で見せる */
  count?: number;
  /** 停止中のノードは暗く表示する */
  down?: boolean;
}

export interface Step {
  title: string;
  log: string;
  /** 順番に起きる動き。前の組が届いてから次の組が出発し、同じ組の動きだけが同時に進む */
  phases: Move[][];
  state: Record<string, NodeState>;
}

export interface Scenario {
  id: string;
  label: string;
  steps: Step[];
}

export interface Scene {
  id: string;
  section: string;
  change: string;
  nodes: SceneNode[];
  scenarios: Scenario[];
}

export interface Chapter {
  id: string;
  title: string;
  scenes: Scene[];
}
