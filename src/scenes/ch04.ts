import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter, Step } from "../core/types.ts";
import { type Breaker, backoff, call, closed, take } from "../sims/limits.ts";

const failover = scene(
  "04-failover",
  "冗長化とフェイルオーバーでシステムを切り替える",
  "待機系が昇格し、リクエストの行き先が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    lb: ["lb", "ロードバランサー", 1.5, 0],
    app1: ["server", "アプリ1", 3, -1.2],
    app2: ["server", "アプリ2（待機）", 3, 1.2],
    primary: ["db", "プライマリDB", 4.8, -1.2],
    standby: ["db", "スタンバイDB", 4.8, 1.2],
  },
  {
    normal: [
      "正常時",
      [
        step(
          "アプリ1が受ける",
          "待機系は、いつでも代われる状態で待っている",
          ["client>lb リクエスト", "lb>app1 転送"],
          { app2: "待機中", standby: "待機中" },
        ),
        step("プライマリに書く", "書き込みを受け付けるDBは1台だけ", ["app1>primary 書き込み"], {
          primary: count(1, "書き込み 1件"),
        }),
        step(
          "待機系へ写し続ける",
          "いつ切り替わってもよいように、同期で複製する",
          ["primary>standby 同期複製"],
          { standby: count(1, "書き込み 1件") },
        ),
        step(
          "生きているかを確かめ続ける",
          "5秒ごとに確かめ、3回続けて失敗したら異常とみなす。検知までは約15秒",
          [
            ["lb>app1 ヘルスチェック", "lb>app2 ヘルスチェック"],
            ["app1>lb 正常", "app2>lb 正常"],
          ],
          { app1: "正常", app2: "正常（待機）" },
        ),
      ],
    ],
    down: [
      "プライマリ停止",
      [
        step(
          "アプリ1が応答しない",
          "1回の失敗では切り離さず、続けて確かめる",
          ["lb!>app1 ヘルスチェック"],
          {
            app1: down("停止"),
            app2: "待機中",
            primary: count(1, "書き込み 1件"),
            standby: count(1, "書き込み 1件"),
          },
        ),
        step(
          "アプリ2へ切り替える",
          "アプリ1を振り分け先から外す。利用者は同じ宛先のまま使える",
          ["client>lb リクエスト", "lb>app2 転送", "app2>primary クエリ"],
          { app2: "稼働中" },
        ),
        step(
          "今度はDBが落ちる",
          "アプリ2は接続に失敗し、つなぎ直しを試みる",
          ["app2!>primary クエリ"],
          { primary: down("停止"), app2: "再接続中" },
        ),
        step(
          "過半数で決めて昇格する",
          "過半数のノードから見えている側だけが主系になる。主系が2台になると、更新が衝突する",
          [],
          { standby: count(1, "プライマリに昇格") },
        ),
        step(
          "行き先が変わる",
          "複製してあったので、データも残っている",
          ["app2>standby クエリ", "standby>app2 データ", "app2>lb 応答", "lb>client 応答"],
          { app2: "稼働中", client: "使える" },
        ),
      ],
    ],
  },
);

const replication = scene(
  "04-replication",
  "レプリケーションによる耐障害性、可用性の向上",
  "応答を返す時点と、障害で失う書き込みが変わる",
  {
    app: ["server", "アプリケーション", 0, 0],
    primary: ["db", "プライマリ", 1.8, 0],
    s1: ["db", "スタンバイ1", 3.8, -1.2],
    s2: ["db", "スタンバイ2", 3.8, 1.2],
  },
  {
    sync: [
      "同期",
      [
        step("書き込みを受ける", "まだ成功は返さない", ["app>primary 注文1"], {
          primary: count(1, "注文1"),
          app: "待っている",
        }),
        step(
          "全台へ送る",
          "ログを送り、ディスクに書き終わるのを待つ",
          [["primary>s1 WAL", "primary>s2 WAL"]],
          { s1: count(1, "注文1"), s2: count(1, "注文1") },
        ),
        step(
          "全台のACKを確かめて返す",
          "1台でも遅れると、書き込み全体が遅れる",
          [["s1>primary ACK", "s2>primary ACK"], "primary>app 成功"],
          { app: "成功" },
        ),
        step(
          "落ちても失わない",
          "どちらのスタンバイにも、成功を返した書き込みが必ずある",
          ["app>s1 注文1は？", "s1>app 注文1"],
          { primary: down("停止"), s1: count(1, "昇格 注文1あり") },
        ),
      ],
    ],
    async: [
      "非同期",
      [
        step(
          "書いたらすぐ返す",
          "複製を待たないので、書き込みは速い",
          ["app>primary 注文1", "primary>app 成功"],
          { primary: count(1, "注文1"), app: "成功", s1: "まだない", s2: "まだない" },
        ),
        step("複製は後から進む", "遅れが5秒なら、最悪で5秒分の書き込みが危ない", [
          ["primary?>s1 WAL", "primary?>s2 WAL"],
        ]),
        step(
          "届く前に落ちる",
          "成功と返した注文1が、どこにも残らない",
          ["app>s1 注文1は？", "s1>app なし"],
          { primary: down("停止"), s1: "昇格 注文1なし", app: "注文1を失った" },
        ),
      ],
    ],
    semi: [
      "準同期",
      [
        step("書き込みを受ける", "1台以上のACKを待つ設定にしてある", ["app>primary 注文1"], {
          primary: count(1, "注文1"),
          app: "待っている",
        }),
        step("2台へ送る", "スタンバイ2の返事は待たない", [["primary>s1 WAL", "primary?>s2 WAL"]], {
          s1: count(1, "注文1"),
          s2: "まだない",
        }),
        step(
          "1台のACKで返す",
          "1台に届いた時点で成功を返す。全台の応答は待たない",
          ["s1>primary ACK", "primary>app 成功"],
          { app: "成功" },
        ),
        step(
          "落ちても1台には残る",
          "スタンバイ1を昇格させれば失わない。待ちきれずに非同期へ降格すると、この保証はなくなる",
          ["app>s1 注文1は？", "s1>app 注文1"],
          { primary: down("停止"), s1: count(1, "昇格 注文1あり") },
        ),
      ],
    ],
  },
);

const wal = scene(
  "04-wal",
  "ログによるデータベースの耐障害性の向上",
  "ログに先に残した変更が再起動後に復元される",
  {
    app: ["server", "アプリケーション", 0, 0],
    buf: ["cache", "メモリ上のWAL", 1.7, 0],
    wal: ["storage", "WALのディスク", 3.4, -1.1],
    data: ["storage", "データのディスク", 3.4, 1.1],
    replica: ["db", "レプリカ", 5.2, -1.1],
  },
  {
    normal: [
      "通常の書き込み",
      [
        step("変更の記録を作る", "データ本体より先に、何を変えたかを記録する", ["app>buf INSERT"], {
          buf: count(1, "LSN 1000"),
        }),
        step(
          "COMMITでログを書き切る",
          "末尾に足すだけなので速い",
          ["app>buf COMMIT", "buf>wal fsync"],
          { wal: count(1, "LSN 1000"), data: "まだ古い" },
        ),
        step(
          "ここで成功を返す",
          "データ本体はまだ書いていない。それでも失われない",
          ["buf>app 成功"],
          {
            app: "COMMIT成功",
          },
        ),
        step("後からデータに反映する", "チェックポイントで、まとめて書く", ["buf>data 反映"], {
          data: count(1, "LSN 1000まで"),
        }),
        step(
          "同じログで複製もできる",
          "レプリカは、受け取ったログを適用する",
          ["wal>replica WAL転送"],
          {
            replica: count(1, "LSN 1000"),
          },
        ),
      ],
    ],
    crash: [
      "クラッシュと復旧",
      [
        step(
          "2件を続けてCOMMITする",
          "ログには2件あるが、データへの反映は1件目までしか済んでいない",
          ["app>buf COMMIT", "buf>wal fsync", "buf>app 成功"],
          {
            buf: count(2, "LSN 1001"),
            wal: count(2, "LSN 1001まで"),
            data: count(1, "LSN 1000まで"),
          },
        ),
        step("電源が落ちる", "メモリの中身が消える。ディスクは残る", ["app!>buf INSERT"], {
          buf: down("消えた"),
          app: "接続できない",
        }),
        step(
          "再起動してログを読み直す",
          "データに反映済みの位置を見つけ、その続きから適用する",
          ["wal>data LSN 1001"],
          { data: count(2, "LSN 1001まで"), buf: "リプレイ中" },
        ),
        step("元に戻る", "成功を返した2件が、どちらも残っている", ["buf>app 利用可能"], {
          app: "使える",
          buf: "正常",
        }),
      ],
    ],
  },
);

const objectStorage = scene(
  "04-object-storage",
  "オブジェクトストレージによる非構造化データの耐久性の向上",
  "別の場所への複製、バージョン、保存クラスが変わる",
  {
    user: ["client", "利用者", 0, 0],
    s3: ["storage", "S3", 1.8, 0],
    az1: ["storage", "AZ 1", 3.6, -1.8],
    az2: ["storage", "AZ 2", 3.6, -0.6],
    az3: ["storage", "AZ 3", 3.6, 0.6],
    remote: ["storage", "別リージョン", 5.4, -0.6],
    cold: ["storage", "低頻度アクセス", 3.6, 2],
    glacier: ["storage", "アーカイブ", 5.4, 2],
  },
  {
    copy: [
      "複製",
      [
        step(
          "直接アップロードする",
          "署名付きURLを使い、アプリケーションを通さない",
          ["user>s3 PUT photo.jpg"],
          { s3: "受信中" },
        ),
        step(
          "3つのAZに置く",
          "どれか1つの設備が壊れても、残りから読める",
          [["s3>az1 写し", "s3>az2 写し", "s3>az3 写し"]],
          { az1: count(1, "photo.jpg"), az2: count(1, "photo.jpg"), az3: count(1, "photo.jpg") },
        ),
        step(
          "そろってから200を返す",
          "チェックサムも確かめる。200を返したファイルは、複数のAZに必ずある",
          ["s3>user 200 OK"],
          { s3: "保存済み", user: "完了" },
        ),
        step(
          "別のリージョンにも写す",
          "地域ごとの災害に備える。こちらは後から進む",
          ["s3>remote 複製"],
          { remote: count(1, "photo.jpg") },
        ),
      ],
    ],
    version: [
      "上書きと削除",
      [
        step(
          "同じ名前で上書きする",
          "部分的な更新はできず、毎回全体を置き換える",
          ["user>s3 PUT photo.jpg"],
          { s3: count(2, "v1 v2") },
        ),
        step(
          "誤って消す",
          "バージョニングが有効なら、消した印が付くだけで実体は残る",
          ["user>s3 DELETE"],
          { s3: count(3, "v1 v2 削除の印") },
        ),
        step(
          "読むとないように見える",
          "最新が削除の印なので、404になる",
          ["user>s3 GET", "s3>user 404"],
          { user: "404" },
        ),
        step(
          "前のバージョンに戻す",
          "複製だけでは誤操作を防げない。消したことまで複製されるため",
          ["user>s3 v2に戻す", "s3>user photo.jpg v2"],
          { s3: count(2, "v1 v2"), user: "表示できた" },
        ),
      ],
    ],
    lifecycle: [
      "保存クラスの移行",
      [
        step("よく読まれる間は標準に置く", "保管料は高いが、すぐ取り出せる", ["user>s3 GET"], {
          s3: count(3, "標準"),
          cold: "空",
          glacier: "空",
        }),
        step("30日後に移す", "読む回数が減ったので、保管料の安いクラスへ移す", ["s3>cold 30日後"], {
          s3: count(0, "空"),
          cold: count(3, "保管料が下がる"),
        }),
        step(
          "90日後にアーカイブへ",
          "保管料はさらに下がるが、取り出しに時間と追加の費用がかかる",
          ["cold>glacier 90日後"],
          { cold: count(0, "空"), glacier: count(3, "取り出しは遅い") },
        ),
        step("365日後に消す", "期限を決めておくと、古いデータの費用が積み上がらない", [], {
          glacier: count(0, "削除"),
        }),
      ],
    ],
  },
);

const wait = (n: number) => backoff(n, 1, 32);

const retry = scene(
  "04-retry",
  "リクエストのリトライを設計する",
  "待ち時間が延び、再試行の時刻が散らばる",
  {
    a: ["client", "クライアントA", 0, -1.4],
    b: ["client", "クライアントB", 0, 1.4],
    api: ["server", "APIサーバー", 2.6, 0],
    q: ["queue", "後で処理するキュー", 2.2, 2.4],
  },
  {
    success: [
      "成功するまで",
      [
        step(
          "2人とも503になる",
          "一時的な過負荷。503は、時間をおけば成功しうる",
          [
            ["a>api 1回目", "b>api 1回目"],
            ["api>a 503", "api>b 503"],
          ],
          { api: "過負荷", a: "失敗 1回", b: "失敗 1回" },
        ),
        step(
          "少し待つ",
          `基準の待ち時間は${wait(0)}秒。乱数の揺らぎを足すので、2人の時刻がずれる`,
          [],
          { a: count(1, "1.3秒待つ"), b: count(2, "1.8秒待つ") },
        ),
        step(
          "Aの2回目はタイムアウト",
          "処理が済んだのか、届かなかったのかは分からない",
          ["a?>api 2回目"],
          { a: "失敗 2回" },
        ),
        step(
          "待ち時間を倍にする",
          `次の基準は${wait(1)}秒。復旧していない相手に、同じ間隔で送り続けない`,
          ["b>api 2回目", "api>b 200 OK"],
          { a: count(3, "3.1秒待つ"), b: "成功" },
        ),
        step(
          "Aも3回目で成功する",
          "同じ冪等キーを付けておけば、2回目が処理済みでも効果は1回分で済む",
          ["a>api 3回目", "api>a 200 OK"],
          { a: "成功", api: "正常" },
        ),
      ],
    ],
    limit: [
      "上限で打ち切り",
      [
        step("相手が止まっている", "Aだけで試す。1回目が失敗する", ["a!>api 1回目"], {
          api: down("停止"),
          a: count(1, "失敗 1回"),
        }),
        step("2回目も失敗する", `${wait(0)}秒と揺らぎの分を待ってから送る`, ["a!>api 2回目"], {
          a: count(2, "失敗 2回"),
        }),
        step("3回目も失敗する", `${wait(1)}秒と揺らぎの分を待ってから送る`, ["a!>api 3回目"], {
          a: count(3, "失敗 3回（上限）"),
        }),
        step(
          "あきらめて、別の手段に回す",
          "上限がないと、待っている処理がたまって自分も止まる。失わないように、キューへ積む",
          ["a>q 後で処理"],
          { q: count(1, "1件"), a: "受付済みと表示" },
        ),
      ],
    ],
  },
);

const RULE = { minCalls: 4, maxFailureRate: 0.5, coolDown: 30, probes: 3 };
const MODE = { closed: "Closed（通す）", open: "Open（遮断）", "half-open": "Half-Open（試す）" };

/** 積む箱は、試している間は成功の数、それ以外は失敗の数 */
function breakerState({ mode, calls, failures }: Breaker) {
  return mode === "half-open"
    ? count(calls, `${MODE[mode]}\n成功 ${calls}回`)
    : count(failures, `${MODE[mode]}\n失敗 ${failures}回`);
}

/** 計算した結果のとおりに、届いた呼び出しと止めた呼び出しの動きを作る */
function breakerStep(
  before: Breaker,
  calls: { ok: boolean; at: number }[],
  title: string,
  log: string,
  service: ReturnType<typeof down> | string,
): { step: Step; breaker: Breaker } {
  let breaker = before;
  let sent = 0;
  for (const c of calls) {
    const r = call(breaker, c.ok, c.at, RULE);
    breaker = r.breaker;
    if (r.sent) sent++;
  }
  const times = calls.length > 1 ? ` ×${calls.length}` : "";
  const ok = calls.at(-1)!.ok;
  const moves = sent
    ? [
        `app>cb リクエスト${times}`,
        `cb${ok ? "" : "!"}>svc 転送${times}`,
        ...(ok ? ["svc>cb 成功", "cb>app 応答"] : ["cb>fb 代替", "fb>app 既定値"]),
      ]
    : [`app>cb リクエスト${times}`, "cb>fb 代替", "fb>app 既定値"];
  return {
    breaker,
    step: step(title, log, moves, {
      cb: breakerState(breaker),
      svc: service,
    }),
  };
}

function breakerScenario(
  parts: [calls: { ok: boolean; at: number }[], title: string, log: string, service: string][],
  start = closed(),
): Step[] {
  let breaker = start;
  return parts.map(([calls, title, log, service]) => {
    const r = breakerStep(breaker, calls, title, log, service === "停止" ? down(service) : service);
    breaker = r.breaker;
    return r.step;
  });
}

const times = (n: number, ok: boolean, at: number) => Array.from({ length: n }, () => ({ ok, at }));
const opened = times(4, false, 0).reduce((b, c) => call(b, c.ok, c.at, RULE).breaker, closed());

const circuitBreaker = scene(
  "04-circuit-breaker",
  "サーキットブレーカーでリトライによる過負荷を防ぐ",
  "遮断器がClosed、Open、Half-Openと変わり要求が止まる",
  {
    app: ["server", "アプリケーション", 0, 0],
    cb: ["gateway", "サーキットブレーカー", 2, 0],
    svc: ["server", "外部サービス", 4.2, -1.1],
    fb: ["data", "フォールバック", 3.4, 1.6],
  },
  {
    open: [
      "遮断",
      breakerScenario([
        [times(1, true, 0), "ふだんは通す", "成功と失敗の数を数えながら、そのまま転送する", "正常"],
        [
          times(2, false, 1),
          "失敗が増える",
          "失敗した分は代わりの値を返す。まだ試行が少ないので、遮断はしない",
          "停止",
        ],
        [
          times(1, false, 2),
          "失敗率が50%を超える",
          "4回のうち3回が失敗した。遮断器がOpenに変わる",
          "停止",
        ],
        [
          times(3, false, 3),
          "すぐに断る",
          "外部サービスには1件も届かない。待たされる処理がたまらず、障害が広がらない",
          "停止",
        ],
      ]),
    ],
    recover: [
      "回復",
      breakerScenario(
        [
          [
            times(1, true, 10),
            "遮断している",
            "30秒たつまでは、相手が復旧していても送らない",
            "復旧した",
          ],
          [
            times(1, true, 30),
            "30秒後に1件だけ試す",
            "Half-Openに変わる。いきなり全部は流さない",
            "正常",
          ],
          [times(1, true, 31), "2件目も成功", "続けて成功するかを確かめる", "正常"],
          [
            times(1, true, 32),
            "3回続けて成功したら戻す",
            "Closedに戻り、すべてのリクエストを通す",
            "正常",
          ],
        ],
        opened,
      ),
    ],
    relapse: [
      "回復に失敗",
      breakerScenario(
        [
          [times(1, true, 10), "遮断している", "代わりの値を返して、機能を絞って動かす", "停止"],
          [times(1, true, 30), "30秒後に試すと成功", "Half-Openに変わる", "不安定"],
          [times(1, false, 31), "2件目が失敗する", "まだ直っていないので、すぐOpenに戻す", "停止"],
          [times(1, true, 40), "もう30秒待つ", "失敗した時刻から数え直す", "停止"],
        ],
        opened,
      ),
    ],
  },
);

const queueReliability = scene(
  "04-queue-reliability",
  "メッセージキューによる信頼性向上",
  "処理中に落ちたメッセージが戻り、失敗が続くとDLQへ移る",
  {
    api: ["server", "APIサーバー", 0, 0],
    q: ["queue", "メッセージキュー", 1.7, 0],
    w: ["worker", "ワーカー", 3.4, 0],
    db: ["db", "データベース", 5, 0],
    dlq: ["queue", "DLQ", 2.6, 2],
    ops: ["client", "担当者", 4.4, 2],
  },
  {
    redeliver: [
      "再配信",
      [
        step("注文を受け付ける", "ディスクに書いてから成功を返す", ["api>q 注文123"], {
          q: count(1, "注文123"),
        }),
        step(
          "取り出しても消さない",
          "30秒間、ほかのワーカーから見えなくするだけ",
          ["q>w 注文123"],
          { q: count(1, "注文123（非表示）"), w: "処理中 1回目" },
        ),
        step("途中でワーカーが落ちる", "ACKが届かない", ["w!>db 注文処理"], { w: down("停止") }),
        step("30秒たつとまた見える", "メッセージは失われていない", ["q>w 注文123"], {
          q: count(1, "注文123（非表示）"),
          w: "処理中 2回目",
        }),
        step(
          "成功してから消す",
          "同じ注文が2回届くこともあるので、処理済みのIDを覚えておく",
          ["w>db 注文処理", "w>q ACK"],
          { db: count(1, "注文123"), q: count(0, "空"), w: "待機中" },
        ),
      ],
    ],
    dlq: [
      "DLQと再投入",
      [
        step(
          "データベースエラーで失敗",
          "受信回数は1",
          ["q>w 注文123", "w>db 注文処理", "db>w エラー"],
          {
            q: count(1, "受信 1回"),
          },
        ),
        step(
          "2回、3回と失敗する",
          "データに問題があり、繰り返しても直らない",
          ["q>w 注文123", "w>db 注文処理", "db>w エラー"],
          { q: count(3, "受信 3回") },
        ),
        step(
          "DLQへ移す",
          "上限の3回を超えたら隔離し、後ろのメッセージを先へ進める",
          ["q>dlq 注文123"],
          { q: count(0, "空"), dlq: count(1, "注文123") },
        ),
        step(
          "人が原因を調べる",
          "誰も見ないDLQは、データを捨てているのと同じ",
          ["dlq>ops 通知", "ops>db データ修正"],
          { ops: "原因を修正" },
        ),
        step(
          "元のキューへ戻す",
          "今度は成功する",
          ["dlq>q 再投入", "q>w 注文123", "w>db 注文処理"],
          { dlq: count(0, "空"), db: count(1, "注文123") },
        ),
      ],
    ],
  },
);

const LIMIT = { capacity: 10, perSecond: 1 };
const first = take({ tokens: 10, at: 1000 }, 1200, LIMIT);
let drained = first.bucket;
for (let i = 2; i <= 10; i++) drained = take(drained, 1200, LIMIT).bucket;
const refused = take(drained, 1200, LIMIT);
const refilled = take(refused.bucket, 1201, LIMIT);
const tokens = (n: number) => count(n, `トークン ${n}`);

const rateLimit = scene(
  "04-rate-limit",
  "大量のリクエストを制限する",
  "トークンが減り、尽きると429を返し、時間がたつと補充される",
  {
    client: ["client", "user_123", 0, 0],
    gw: ["gateway", "API Gateway", 2, 0],
    redis: ["cache", "Redis（トークン）", 3.2, -1.7],
    api: ["server", "APIサーバー", 4.4, 0.5],
  },
  {
    within: [
      "制限内",
      [
        step(
          "確かめると同時に1つ使う",
          "補充、判定、消費をRedisの中で1回で済ませる。分けると、同時に来た2件が両方通ることがある",
          [
            "client>gw リクエスト1",
            "gw>redis 1つ使えるか",
            `redis>gw 許可 残り${first.bucket.tokens}`,
          ],
          { redis: tokens(first.bucket.tokens) },
        ),
        step("許可が出てから通す", "トークンは最大10個で、1秒に1個ずつ戻る", ["gw>api 転送"], {
          api: count(1, "1件を処理"),
        }),
        step(
          "残りの数も伝える",
          "ヘッダーで残りを返すと、クライアントが自分で速さを調整できる",
          ["api>gw 200", `gw>client 残り ${first.bucket.tokens}`],
          { client: `残り ${first.bucket.tokens}` },
        ),
      ],
    ],
    empty: [
      "枯渇",
      [
        step(
          "続けて9件送る",
          "たまっていた分までは、まとめて送っても通る",
          [
            "client>gw リクエスト2〜10",
            "gw>redis 1つ使えるか ×9",
            "redis>gw 許可 ×9",
            "gw>api 転送 ×9",
          ],
          { redis: tokens(drained.tokens), api: count(9, "9件を処理") },
        ),
        step(
          "11件目で足りない",
          "トークンが1つも残っていない",
          ["client>gw リクエスト11", "gw>redis 1つ使えるか", "redis>gw 拒否 残り0"],
          { redis: tokens(refused.bucket.tokens) },
        ),
        step(
          "429で断る",
          "APIサーバーには届かない。1秒後に送り直せばよいことも伝える",
          ["gw>client 429 Retry-After: 1"],
          { client: "1秒待つ", api: count(9, "増えない") },
        ),
      ],
    ],
    refill: [
      "補充",
      [
        step("空の状態から待つ", "何もしなくても、時間がたてば戻る", [], {
          redis: tokens(refused.bucket.tokens),
          client: "1秒待つ",
        }),
        step(
          "戻った1つをその場で使う",
          "リクエストが来たときに、経過した秒数から1つ補充し、同じ処理の中で消費する",
          [
            "client>gw リクエスト12",
            "gw>redis 1つ使えるか",
            `redis>gw 許可 残り${refilled.bucket.tokens}`,
          ],
          {
            redis: count(
              refilled.bucket.tokens,
              `1つ補充して使用\nトークン ${refilled.bucket.tokens}`,
            ),
          },
        ),
        step(
          "1件だけ通る",
          "戻った分を使ったので、また空になっている",
          ["gw>api 転送", "api>gw 200", "gw>client 200"],
          {
            redis: tokens(refilled.bucket.tokens),
            client: "受信",
          },
        ),
      ],
    ],
  },
);

const observability = scene(
  "04-observability",
  "監視とオブザーバビリティ（Prometheus, Grafana）",
  "障害の兆候が集まり、アラートになる",
  {
    app: ["server", "アプリケーション", 0, 0],
    prom: ["control", "Prometheus\nメトリクス", 2, -1.6],
    es: ["storage", "Elasticsearch\nログ", 2, 0],
    jaeger: ["control", "Jaeger\nトレース", 2, 1.6],
    alert: ["gateway", "Alertmanager", 3.8, -1.6],
    grafana: ["control", "Grafana", 3.8, 0.4],
    oncall: ["client", "オンコール担当者", 5.6, -0.6],
  },
  {
    normal: [
      "正常時",
      [
        step(
          "15秒ごとに集める",
          "Prometheusが取りに行く。応答がなければ、止まったことも分かる",
          ["prom>app GET /metrics", "app>prom 200が1000件 500が5件"],
          { prom: count(1, "エラー率 0.5%"), app: "正常" },
        ),
        step(
          "ログとトレースも送る",
          "数だけでは原因が分からないので、3種類をそろえる",
          [["app>es ログ", "app>jaeger トレース"]],
          { es: count(1, "ログ"), jaeger: count(1, "トレース") },
        ),
        step(
          "画面で見る",
          "平均ではなく、p95やp99の遅延を見る",
          ["prom>grafana 時系列", "grafana>oncall グラフ"],
          { oncall: "通知なし" },
        ),
      ],
    ],
    incident: [
      "異常の検知",
      [
        step(
          "エラーが増える",
          "500の数が増え、エラー率が10%になった",
          ["prom>app GET /metrics", "app>prom 500が急増"],
          {
            app: "遅い",
            prom: count(5, "エラー率 10%"),
          },
        ),
        step(
          "条件を超えたら鳴らす",
          "エラー率が5%を超えたらアラートにする。利用者が困る症状で判定する",
          ["prom>alert ErrorRateHigh"],
          { alert: count(5, "5%を超えた") },
        ),
        step("まとめて知らせる", "同じ原因のアラートは1つにまとめる", ["alert>oncall Slack 電話"], {
          alert: count(1, "1件に集約"),
          oncall: "対応を開始",
        }),
        step(
          "遅いリクエストを追う",
          "trace_idから、どこで時間を使ったかをたどる",
          ["oncall>grafana 遅いのは？", "grafana>jaeger abc123", "jaeger>grafana 区間の一覧"],
          { jaeger: "API 50ms\nDB 400ms\n外部 50ms" },
        ),
        step(
          "原因が分かる",
          "500ミリ秒のうち400ミリ秒がDBのクエリだった",
          ["grafana>oncall DBが遅い"],
          {
            oncall: "DBを調べる",
          },
        ),
      ],
    ],
  },
);

export const ch04: Chapter = {
  id: "04",
  title: "04 可用性・耐障害性・信頼性設計",
  scenes: [
    failover,
    replication,
    wal,
    objectStorage,
    retry,
    circuitBreaker,
    queueReliability,
    rateLimit,
    observability,
  ],
};
