import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter, Step } from "../core/types.ts";
import { byModulo, byRange, byRing, leastConnected, moved, roundRobin } from "../sims/placement.ts";

const scale = scene(
  "02-scale",
  "垂直スケーリングと水平スケーリング",
  "1台を大きくする場合と台数を増やす場合で、1台あたりの負荷が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    lb: ["lb", "ロードバランサー", 1.7, 0],
    s1: ["server", "サーバー1", 3.4, -1.6],
    s2: ["server", "サーバー2", 3.4, 0],
    s3: ["server", "サーバー3", 3.4, 1.6],
  },
  {
    up: [
      "垂直",
      [
        step(
          "1台で受けている",
          "リクエストが増え、サーバー1の余力がなくなってきた",
          ["client>lb リクエスト", "lb>s1 全部"],
          { s1: count(8, "4コア 負荷80%"), s2: down("なし"), s3: down("なし") },
        ),
        step(
          "止めて増強する",
          "コードは1行も変えなくてよいが、再起動の間はサービスが止まる",
          ["lb!>s1 リクエスト"],
          { s1: down("増強のため停止") },
        ),
        step(
          "同じ1台が楽になる",
          "性能が2倍になり、同じ量でも負荷は半分になる",
          ["client>lb リクエスト", "lb>s1 全部"],
          { s1: count(4, "8コア 負荷40%") },
        ),
        step(
          "1台のままなので、落ちると全部止まる",
          "性能には物理的な上限があり、その先の手段も別に要る",
          ["client>lb リクエスト", "lb!>s1 リクエスト"],
          { s1: down("停止"), client: "使えない" },
        ),
      ],
    ],
    out: [
      "水平",
      [
        step(
          "同じ状況から始める",
          "1台の負荷が80%に達している",
          ["client>lb リクエスト", "lb>s1 全部"],
          { s1: count(8, "4コア 負荷80%"), s2: down("なし"), s3: down("なし") },
        ),
        step(
          "サーバーを2台足す",
          "状態をサーバーの中に持たないことが条件。どこに届いても同じ結果になる",
          [],
          { s2: count(0, "4コア 起動"), s3: count(0, "4コア 起動") },
        ),
        step(
          "3台で分け合う",
          "1台あたりの負荷が3分の1ほどに下がる",
          ["client>lb リクエスト", ["lb>s1 1/3", "lb>s2 1/3", "lb>s3 1/3"]],
          { s1: count(3, "負荷27%"), s2: count(3, "負荷27%"), s3: count(3, "負荷27%") },
        ),
        step(
          "1台落ちても続く",
          "残りの2台が引き受けるので、サービスは止まらない",
          ["client>lb リクエスト", ["lb>s1 1/2", "lb>s3 1/2"]],
          { s2: down("停止"), s1: count(4, "負荷40%"), s3: count(4, "負荷40%") },
        ),
      ],
    ],
  },
);

const autoscale = scene(
  "02-autoscale",
  "オートスケール",
  "閾値を超えると台数が増え、下回ると減る",
  {
    client: ["client", "クライアント", 0, 0.6],
    lb: ["lb", "ロードバランサー", 1.6, 0.6],
    s1: ["server", "サーバー1", 3.4, -0.3],
    s2: ["server", "サーバー2", 3.4, 1.3],
    monitor: ["control", "メトリクス監視", 5, -1],
    asg: ["control", "オートスケール\nグループ", 5, 1],
  },
  {
    out: [
      "増やす",
      [
        step(
          "負荷が上がる",
          "1台で受けていて、CPU使用率が75%になった",
          ["client>lb 急増", "lb>s1 全部", "s1>monitor CPU 75%"],
          { s1: count(8, "CPU 75%"), s2: down("なし"), monitor: "閾値70%を超えた" },
        ),
        step(
          "増やすと決める",
          "監視からオートスケールグループへ、台数を増やす指示が出る",
          ["monitor>asg 増やす", "asg>s2 起動"],
          { asg: count(2, "希望 2台"), s2: "起動中" },
        ),
        step(
          "まだ流さない",
          "初期化が終わるまで数分かかる。その間は1台で耐える",
          ["lb?>s2 ヘルスチェック"],
          { s2: "初期化中" },
        ),
        step(
          "正常と分かってから流す",
          "ヘルスチェックに応答したサーバーだけが振り分け先になる",
          ["s2>lb 正常"],
          { s2: "準備完了" },
        ),
        step(
          "2台で分け合う",
          "1台あたりのCPU使用率が下がる",
          ["client>lb リクエスト", ["lb>s1 半分", "lb>s2 半分"]],
          {
            s1: count(4, "CPU 38%"),
            s2: count(4, "CPU 38%"),
            monitor: "範囲内",
          },
        ),
      ],
    ],
    in: [
      "減らす",
      [
        step(
          "負荷が下がる",
          "5分のクールダウンを置き、増やした直後に減らさないようにする",
          [["s1>monitor CPU 25%", "s2>monitor CPU 25%"]],
          {
            s1: count(3, "CPU 25%"),
            s2: count(3, "CPU 25%"),
            monitor: "閾値30%を下回った",
            asg: count(2, "希望 2台"),
          },
        ),
        step(
          "先に振り分けから外す",
          "減らす対象をロードバランサーに知らせ、新しいリクエストを止める",
          ["monitor>asg 減らす", "asg>lb サーバー2を外す"],
          { asg: count(1, "希望 1台") },
        ),
        step(
          "処理中の分を終わらせる",
          "すぐに止めると、途中のリクエストがエラーになる",
          ["s2>lb 残りの応答"],
          { s2: count(1, "残り 1件") },
        ),
        step(
          "空になってから止める",
          "1台に戻り、使わない台数の費用がなくなる",
          ["asg>s2 終了", "client>lb リクエスト", "lb>s1 全部"],
          { s2: down("終了"), s1: count(5, "CPU 50%"), monitor: "範囲内" },
        ),
      ],
    ],
  },
);

const SERVERS = ["s1", "s2", "s3"];
const NAMES: Record<string, string> = { s1: "サーバー1", s2: "サーバー2", s3: "サーバー3" };

function roundRobinSteps(): Step[] {
  const done: Record<string, number> = { s1: 0, s2: 0, s3: 0 };
  return [0, 1, 2, 3].map((i) => {
    const target = roundRobin(SERVERS, i);
    done[target]! += 1;
    return step(
      `${i + 1}件目は${NAMES[target]}`,
      i < 3 ? "順番に1件ずつ渡す" : "最後まで来たら先頭に戻る。処理時間がそろっているときに向く",
      ["client>glb リクエスト", "glb>lba 正常なリージョン", `lba>${target} ${i + 1}件目`],
      { [target]: count(done[target]!, `受けた数 ${done[target]}`) },
    );
  });
}

function leastSteps(): Step[] {
  const open: Record<string, number> = { s1: 4, s2: 1, s3: 2 };
  const state = () =>
    Object.fromEntries(SERVERS.map((s) => [s, count(open[s]!, `接続 ${open[s]}本`)]));
  const steps = [
    step(
      "接続数に差がある",
      "重い処理がサーバー1に残っている。順番に渡すと、さらに偏る",
      ["client>glb リクエスト", "glb>lba 正常なリージョン"],
      state(),
    ),
  ];
  for (const i of [1, 2, 3]) {
    const target = leastConnected(open);
    open[target]! += 1;
    steps.push(
      step(
        `${i}件目は${NAMES[target]}`,
        "そのとき接続が最も少ないサーバーを選ぶ",
        [`lba>${target} ${i}件目`],
        state(),
      ),
    );
  }
  return steps;
}

const lb = scene(
  "02-lb",
  "ロードバランサーでリクエストを負荷分散",
  "振り分け先の順番と各サーバーの接続数が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    glb: ["lb", "グローバルLB", 1.5, 0],
    lba: ["lb", "リージョンAのLB", 3, -1],
    lbb: ["lb", "リージョンBのLB", 3, 1.6],
    s1: ["server", "サーバー1", 4.8, -2],
    s2: ["server", "サーバー2", 4.8, -0.9],
    s3: ["server", "サーバー3", 4.8, 0.2],
    b1: ["server", "サーバーB1", 4.8, 1.8],
  },
  {
    rr: ["ラウンドロビン", roundRobinSteps()],
    least: ["最少接続", leastSteps()],
    failover: [
      "リージョン障害",
      [
        step(
          "両方の状態を確かめ続ける",
          "グローバルLBが、各リージョンにヘルスチェックを送る",
          [
            ["glb>lba ヘルスチェック", "glb>lbb ヘルスチェック"],
            ["lba>glb 正常", "lbb>glb 正常"],
          ],
          { lba: "正常", lbb: "正常" },
        ),
        step("ふだんはAへ流す", "正常なリージョンの中から選ぶ", [
          "client>glb リクエスト",
          "glb>lba リクエスト",
          "lba>s1 リクエスト",
        ]),
        step(
          "Aから応答がなくなる",
          "ヘルスチェックに失敗したので、振り分け先から外す",
          ["glb!>lba ヘルスチェック"],
          { lba: down("異常"), s1: down("停止"), s2: down("停止"), s3: down("停止") },
        ),
        step(
          "Bへ切り替える",
          "リクエストは、正常なリージョンにだけ渡される",
          ["client>glb リクエスト", "glb>lbb フェイルオーバー", "lbb>b1 リクエスト"],
          { b1: count(1, "受けた数 1") },
        ),
      ],
    ],
  },
);

const readReplica = scene(
  "02-read-replica",
  "データベースレプリケーションによるクエリの分散",
  "書き込みがレプリカへ遅れて届き、その間は古い値が読める",
  {
    writer: ["client", "更新する利用者", 0, -1.2],
    reader: ["client", "読む利用者", 0, 1.2],
    app: ["server", "アプリケーション", 1.8, 0],
    primary: ["db", "プライマリ", 3.8, -1.2],
    r1: ["db", "レプリカ1", 5, 0.2],
    r2: ["db", "レプリカ2", 3.8, 1.6],
  },
  {
    spread: [
      "読み取りの分散",
      [
        step(
          "書き込みはプライマリへ",
          "更新を受けるのは1台だけ。順序が1つに決まる",
          ["writer>app 名前を太郎に", "app>primary UPDATE"],
          { primary: "名前 太郎" },
        ),
        step(
          "確定した更新を配る",
          "Binlogを転送し、レプリカが同じ更新を適用する",
          [["primary>r1 Binlog", "primary>r2 Binlog"]],
          { r1: "名前 太郎", r2: "名前 太郎" },
        ),
        step(
          "読み取りはレプリカへ",
          "読み取りの性能は、レプリカの台数に比例して伸びる",
          ["reader>app 表示", ["app>r1 SELECT", "app>r2 SELECT"]],
          {
            r1: count(1, "名前 太郎"),
            r2: count(1, "名前 太郎"),
            primary: "名前 太郎\n読み取り 0",
          },
        ),
        step(
          "結果を返す",
          "プライマリは書き込みに専念できる",
          [["r1>app 太郎", "r2>app 太郎"], "app>reader 太郎"],
          {
            reader: "太郎と表示",
          },
        ),
      ],
    ],
    lag: [
      "複製の遅れ",
      [
        step(
          "書き込みが確定する",
          "プライマリは、レプリカへの反映を待たずに成功を返す",
          ["writer>app 名前を太郎に", "app>primary UPDATE", "primary>app 更新成功"],
          { primary: "名前 太郎", r1: "名前 次郎（古い）", r2: "名前 次郎（古い）" },
        ),
        step(
          "まだ届いていない",
          "遅れは数ミリ秒から数秒。大量の更新があると数十秒に延びることもある",
          ["primary?>r1 Binlog"],
        ),
        step(
          "すぐ読むと古い名前が出る",
          "自分で変えたのに戻って見える。レプリカが返すのは、以前に確定した値",
          ["writer>app 表示", "app>r1 SELECT", "r1>app 次郎", "app>writer 次郎"],
          { writer: "変わっていない？" },
        ),
        step(
          "反映される",
          "少し待てば、レプリカもプライマリと同じ内容になる",
          [["primary>r1 Binlog", "primary>r2 Binlog"]],
          { r1: "名前 太郎", r2: "名前 太郎" },
        ),
        step(
          "書いた本人だけプライマリから読む",
          "書き込み直後の一定時間は、書き込み先から読むと食い違いが見えない",
          ["writer>app 表示", "app>primary SELECT", "primary>app 太郎", "app>writer 太郎"],
          { writer: "太郎と表示" },
        ),
      ],
    ],
  },
);

const SHARDS = ["s1", "s2", "s3"];
const RANGE = [1_000_000, 2_000_000];

function shardSteps(ids: number[], pick: (id: number) => number, why: string[]): Step[] {
  const rows = [0, 0, 0];
  return ids.map((id, i) => {
    const at = pick(id);
    rows[at]! += 1;
    return step(
      `user ${id} は${at + 1}番のシャード`,
      why[i]!,
      ["app>router 書き込み", `router>${SHARDS[at]} user ${id}`],
      { [SHARDS[at]!]: count(rows[at]!, `${rows[at]}行`) },
    );
  });
}

const sharding = scene(
  "02-sharding",
  "パーティショニングによるスケーラビリティの向上",
  "分け方によって行き先のシャードと偏りが変わる",
  {
    app: ["server", "アプリケーション", 0, 0],
    router: ["gateway", "ルーター", 1.8, 0],
    lookup: ["data", "対応表", 1.8, 1.8],
    s1: ["db", "シャード1", 3.8, -1.6],
    s2: ["db", "シャード2", 3.8, 0],
    s3: ["db", "シャード3", 3.8, 1.6],
  },
  {
    range: [
      "範囲",
      [
        ...shardSteps(
          [1_000_000, 1_000_001, 2_400_001, 2_400_002, 2_400_003],
          (id) => byRange(id, RANGE),
          [
            "100万以下は1番のシャード。境界の値は、必ずどちらか1つに入る",
            "100万を超えると2番のシャード",
            "200万を超えると3番のシャード",
            "新しい利用者ほどIDが大きいので、また3番へ行く",
            "書き込みが最新のシャードに集中し、ほかのシャードは空いたままになる",
          ],
        ),
        step(
          "範囲の検索は1か所で済む",
          "近いIDが同じシャードにあるので、続きの範囲を1台から読める",
          ["router>s3 240万台を検索", "s3>router 3行"],
        ),
      ],
    ],
    hash: [
      "ハッシュ",
      [
        ...shardSteps([2_400_001, 2_400_002, 2_400_003], (id) => byModulo(id, 3), [
          "IDから計算した値を3で割った余りで決める（図ではIDをそのまま割る）",
          "隣のIDが、別のシャードへ行く",
          "新しい利用者が続いても、書き込みは均等に散らばる",
        ]),
        step(
          "範囲の検索は全シャードへ",
          "近いIDが散らばっているので、全部に聞いて集めることになる",
          [
            ["router>s1 240万台を検索", "router>s2 240万台を検索", "router>s3 240万台を検索"],
            ["s1>router 1行", "s2>router 1行", "s3>router 1行"],
          ],
        ),
      ],
    ],
    lookup: [
      "ディレクトリ",
      [
        step(
          "まず対応表を引く",
          "どの利用者がどのシャードにいるかを、表で管理する",
          ["app>router 大口顧客の行", "router>lookup どこ？"],
          { lookup: count(3, "大口 → 3番\nほか → 1番 2番") },
        ),
        step(
          "表のとおりに送る",
          "大口の顧客だけを専用のシャードに置ける",
          ["lookup>router 3番", "router>s3 大口顧客"],
          { s3: count(1, "大口専用") },
        ),
        step(
          "移すときは表を書き換える",
          "データを2番へ移してから、対応表の行き先を直す",
          ["s3>router 移動", "router>s2 大口顧客", "router>lookup 大口 → 2番"],
          {
            lookup: count(3, "大口 → 2番\nほか → 1番 3番"),
            s2: count(1, "大口専用"),
            s3: count(0, "空"),
          },
        ),
        step(
          "表が止まると全部止まる",
          "すべての問い合わせが対応表を通るので、キャッシュと冗長化が前提になる",
          ["router!>lookup どこ？"],
          { lookup: down("停止"), app: "行き先が不明" },
        ),
      ],
    ],
  },
);

const KEYS = { user_9: 45, user_31: 100, user_77: 165, user_123: 250, user_40: 290, user_58: 355 };
const HASHES = Object.values(KEYS);
const RING_BEFORE = { n1: 120, n2: 300 };
const RING_AFTER = { ...RING_BEFORE, n3: 270 };
const NODE_IDS = ["n1", "n2", "n3"];

const before = (k: number) => byRing(k, RING_BEFORE);
const after = (k: number) => byRing(k, RING_AFTER);
const mod = (n: number) => (k: number) => NODE_IDS[byModulo(k, n)]!;

function holding(pick: (k: number) => string) {
  return Object.fromEntries(
    NODE_IDS.map((id) => {
      const mine = HASHES.filter((h) => pick(h) === id);
      return [id, count(mine.length, `${mine.length}個\n${mine.join(" ")}`)];
    }),
  );
}

const consistentHash = scene(
  "02-consistent-hash",
  "Consistent Hashing（コンシステントハッシュ法）",
  "ノードを足したときに移動するキーの数が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    router: ["gateway", "ルーター", 1.6, 0],
    n1: ["db", "ノード1", 3.2, -1.6],
    n3: ["db", "ノード3（新規）", 4.6, 0],
    n2: ["db", "ノード2", 3.2, 1.6],
  },
  {
    modulo: [
      "剰余で分ける",
      [
        step(
          "ハッシュ値を台数で割る",
          `6個のキーを2台に分ける。数字はハッシュ値で、割った余りが行き先になる`,
          ["client>router user_123", `router>${mod(2)(250)} 250`],
          { ...holding(mod(2)), n3: down("なし") },
        ),
        step("ノードを1台足す", "割る数が2から3に変わり、余りもほとんど変わる", [], {
          n3: "追加",
          router: "余りを再計算",
        }),
        step(
          `6個のうち${moved(HASHES, mod(2), mod(3)).length}個が移動する`,
          "行き先が変わったキーは、元のノードにしかデータがない。キャッシュなら、ほぼ全部が一度に外れる",
          ["n1>n2 移動", "n2>n1 移動", "n1>n3 移動"],
          holding(mod(3)),
        ),
      ],
    ],
    ring: [
      "リングで分ける",
      [
        step(
          "輪の上で時計回りに探す",
          "ノード1は120、ノード2は300の位置にある。ハッシュ値250から進むと、最初に当たるのはノード2",
          ["client>router user_123", `router>${before(250)} 250`],
          { ...holding(before), n3: down("なし") },
        ),
        step("270の位置にノード3を足す", "影響するのは、120から270までの区間だけ", [], {
          n3: "位置 270",
          router: "リングに追加",
        }),
        step(
          `6個のうち${moved(HASHES, before, after).length}個だけが移動する`,
          "ノード2から、区間に入るキーだけが移る。ノード1のキーは動かない",
          ["n2>n3 165 250"],
          holding(after),
        ),
        step(
          "移行が済んだキーは新しいノードへ",
          "まだ移っていないキーは、元のノード2から読んで移す",
          ["client>router user_123", `router>${after(250)} 250`],
        ),
        step(
          "位置の偏りは仮想ノードでならす",
          "1台を100から200個の点として輪に置くと、担当する数がそろいやすくなる",
          [],
          { router: "仮想ノードを配置" },
        ),
      ],
    ],
  },
);

const queue = scene(
  "02-queue",
  "メッセージキューによるスケーラビリティの向上",
  "キューの滞留がワーカーの数で変わる",
  {
    client: ["client", "クライアント", 0, 0],
    api: ["server", "APIサーバー", 1.4, 0],
    q: ["queue", "メッセージキュー", 2.9, 0],
    w1: ["worker", "ワーカー1", 4.4, -1.2],
    w2: ["worker", "ワーカー2", 4.4, 0.4],
    s3: ["storage", "S3", 6, -1.2],
    dlq: ["queue", "DLQ", 4.2, 2],
  },
  {
    normal: [
      "通常",
      [
        step(
          "受け付けだけ先に返す",
          "画像の処理は後に回し、タスクIDをすぐに返す",
          ["client>api 画像処理", "api>q タスク", "api>client タスクID"],
          { q: count(1, "1件"), client: "受付済み" },
        ),
        step(
          "ワーカーが取り出す",
          "取り出したタスクは30秒間ほかから見えなくなる。まだ削除はしない",
          ["q>w1 タスク"],
          { q: count(1, "1件（処理中）"), w1: "リサイズ中" },
        ),
        step("結果を保存する", "処理した画像をS3に置く", ["w1>s3 処理済み画像"], {
          s3: count(1, "画像 1枚"),
        }),
        step(
          "終わってからACK",
          "ここで初めてキューから消える。途中で止まってもタスクは失われない",
          ["w1>q ACK"],
          { q: count(0, "空"), w1: "待機中" },
        ),
      ],
    ],
    scale: [
      "ワーカーを増やす",
      [
        step(
          "急に増える",
          "後段の処理能力を超えた分は、キューにたまる",
          ["client>api 画像処理 ×8", "api>q タスク ×8"],
          { q: count(8, "8件が滞留"), w2: down("なし") },
        ),
        step("1台では追いつかない", "少しずつ減るが、利用者の待ち時間が延びる", ["q>w1 タスク"], {
          q: count(7, "7件が滞留"),
          w1: "処理中",
        }),
        step(
          "長さを見てワーカーを足す",
          "APIサーバーはそのままで、ワーカーだけを増やせる",
          [["q>w1 タスク", "q>w2 タスク"]],
          { q: count(3, "3件が滞留"), w2: "処理中" },
        ),
        step(
          "たまった分がなくなる",
          "増やしすぎると、今度は後段のデータベースが詰まる",
          [["w1>q ACK", "w2>q ACK"]],
          { q: count(0, "空") },
        ),
      ],
    ],
    dlq: [
      "失敗してDLQへ",
      [
        step(
          "処理に失敗する",
          "壊れた画像で、ワーカーがACKを返せない",
          ["q>w1 壊れた画像", "w1!>q ACK"],
          { q: count(1, "失敗 1回"), w1: "失敗" },
        ),
        step(
          "30秒たつと、また見える",
          "別のワーカーが取り出して試す",
          ["q>w2 壊れた画像", "w2!>q ACK"],
          { q: count(1, "失敗 2回"), w2: "失敗" },
        ),
        step("3回目も失敗する", "何度やっても結果は変わらない", ["q>w1 壊れた画像", "w1!>q ACK"], {
          q: count(1, "失敗 3回"),
        }),
        step(
          "別のキューへ分ける",
          "3回失敗したらDLQに移す。後ろのタスクは先に進める",
          ["q>dlq 壊れた画像"],
          { q: count(0, "空"), dlq: count(1, "1件を隔離") },
        ),
      ],
    ],
  },
);

const stateful = scene(
  "02-stateful",
  "ステートフル接続に対してスケーラブルな設計を行う",
  "サーバーが落ちてもRedisのセッションで続きから再開する",
  {
    c1: ["client", "利用者1", 0, -1],
    c2: ["client", "利用者2", 0, 1],
    lb: ["lb", "ロードバランサー", 1.5, 0],
    ws1: ["server", "サーバー1", 3, -1],
    ws2: ["server", "サーバー2", 3, 1],
    session: ["cache", "Redis（セッション）", 4.7, -1],
    pubsub: ["cache", "Redis Pub/Sub", 4.7, 1],
  },
  {
    normal: [
      "通常",
      [
        step(
          "同じサーバーにつなぎ続ける",
          "WebSocketは、一度つながると切れるまで同じサーバーとつながり続ける",
          ["c1>lb 接続", "lb>ws1 転送"],
          { ws1: count(1, "接続 1本"), ws2: count(1, "接続 1本") },
        ),
        step(
          "セッションを外に置く",
          "Redisに書いてから接続確立を返す",
          ["ws1>session 作成", "ws1>c1 接続確立"],
          { session: count(1, "利用者1 → サーバー1") },
        ),
        step(
          "メッセージを全サーバーへ流す",
          "先にRedisへ保存し、あとで送り直せるようにする。それからPub/Subで全サーバーに知らせる",
          ["c1>ws1 こんにちは", "ws1>session 保存", "ws1>pubsub Publish"],
          { session: count(2, "利用者1 → サーバー1\nメッセージ 1件"), pubsub: count(1, "room_id") },
        ),
        step(
          "相手のサーバーが渡す",
          "サーバー2が、自分につながっている利用者2へ送る",
          ["pubsub>ws2 通知", "ws2>c2 こんにちは"],
          { c2: "受信", pubsub: count(0, "") },
        ),
      ],
    ],
    failure: [
      "サーバー停止と再接続",
      [
        step(
          "サーバー1が落ちる",
          "つながっていた利用者の接続が全部切れる。セッションと、保存したメッセージはRedisに残る",
          ["c1!>ws1 送信"],
          {
            ws1: down("停止"),
            ws2: count(1, "接続 1本"),
            session: count(2, "利用者1の状態\n保存したメッセージ"),
            c1: "切断",
          },
        ),
        step(
          "少し待ってからつなぎ直す",
          "全員が同時に再接続すると残りも倒れるので、待ち時間を乱数で散らす",
          ["c1>lb 再接続", "lb>ws2 転送"],
          { ws2: count(2, "接続 2本") },
        ),
        step(
          "Redisから状態を戻す",
          "別のサーバーでも、同じセッションと、まだ届いていないメッセージを読める",
          ["ws2>session 復元", "session>ws2 状態と未配信の分"],
          { session: count(2, "利用者1 → サーバー2\n保存したメッセージ") },
        ),
        step(
          "続きから再開する",
          "切れている間に届いた、未配信のメッセージもここで送る",
          ["ws2>c1 未配信の分"],
          { c1: "再開" },
        ),
      ],
    ],
  },
);

export const ch02: Chapter = {
  id: "02",
  title: "02 スケーラビリティ設計",
  scenes: [scale, autoscale, lb, readReplica, sharding, consistentHash, queue, stateful],
};
