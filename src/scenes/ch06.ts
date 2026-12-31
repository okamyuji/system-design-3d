import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";
import { committedIndex, majority } from "../sims/consensus.ts";
import { createGenerator, snowflake } from "../sims/snowflake.ts";

const outbox = scene(
  "06-outbox",
  "メッセージキューとデータベースの書き込みを同一のトランザクション内で実行する",
  "Outboxの行が未発行から発行済みになる",
  {
    app: ["server", "アプリケーション", 0, 0],
    orders: ["db", "ordersテーブル", 1.9, -1.3],
    outbox: ["db", "outboxテーブル", 1.9, 1.3],
    relay: ["worker", "リレー", 3.5, 1.3],
    log: ["storage", "変更ログ", 3.5, -1.3],
    q: ["queue", "メッセージキュー", 5, 0],
    consumer: ["server", "コンシューマー", 6.6, 0],
  },
  {
    naive: [
      "別々に書いて片方だけ失敗",
      [
        step("DBに注文を書く", "1つ目の書き込みは成功する", ["app>orders INSERT"], {
          orders: count(1, "注文123"),
          q: "空",
        }),
        step(
          "発行の直前に落ちる",
          "DBとキューは別のシステムなので、1つのトランザクションで包めない",
          ["app!>q OrderCreated"],
          { app: down("停止") },
        ),
        step(
          "注文だけが残る",
          "イベントは永久に発行されず、在庫も通知も動かない。順序を逆にしても、逆の食い違いが起きる",
          [],
          { consumer: "気づけない" },
        ),
      ],
    ],
    outbox: [
      "Outbox",
      [
        step(
          "2つの行を一緒に書く",
          "送りたいイベントを、注文と同じDBの表に書く",
          ["app>orders INSERT", "app>outbox INSERT"],
          { orders: "注文123 未確定", outbox: "未確定", q: "空" },
        ),
        step(
          "同時に確定する",
          "1つのトランザクションなので、必ず両方が残るか、両方がなくなる",
          ["app>orders COMMIT"],
          { orders: count(1, "注文123"), outbox: count(1, "published = false") },
        ),
        step(
          "リレーが拾って送る",
          "未発行の行を順に読み、キューへ発行する",
          ["outbox>relay 未発行の行", "relay>q OrderCreated"],
          { q: count(1, "1件") },
        ),
        step(
          "発行済みにする",
          "この直前に落ちると、同じイベントがもう一度送られる",
          ["relay>outbox published = true"],
          { outbox: count(1, "published = true") },
        ),
        step(
          "受け取って処理する",
          "2回届いても効果が1回になるように作る",
          ["q>consumer OrderCreated"],
          { consumer: "処理済み", q: count(0, "空") },
        ),
      ],
    ],
    cdc: [
      "CDC",
      [
        step(
          "同じように2行を書く",
          "書き込みの側は変わらない",
          ["app>orders INSERT", "app>outbox INSERT"],
          { orders: count(1, "注文123"), outbox: count(1, "1行") },
        ),
        step("変更ログに載る", "DBが、確定した変更を自分のログに書く", ["outbox>log 変更の記録"], {
          log: count(1, "outboxへの追加"),
        }),
        step(
          "ログを読んで発行する",
          "表へ問い合わせないので負荷がかからず、遅れもミリ秒で済む",
          ["log>q OrderCreated"],
          { q: count(1, "1件"), relay: "使わない" },
        ),
        step(
          "受け取って処理する",
          "ログの仕組みは製品ごとに違うので、運用の手間は増える",
          ["q>consumer OrderCreated"],
          { consumer: "処理済み", q: count(0, "空") },
        ),
      ],
    ],
  },
);

const gateway = scene(
  "06-gateway",
  "API Gatewayでマイクロサービスの入口を作る",
  "認証と制限を通った要求だけが各サービスへ進む",
  {
    web: ["client", "Web", 0, -1.4],
    mobile: ["client", "モバイル", 0, 0],
    partner: ["client", "提携先", 0, 1.4],
    gw: ["gateway", "API Gateway", 2, 0],
    auth: ["server", "認証サービス", 2.6, -2],
    cache: ["cache", "キャッシュ", 2.6, 2],
    product: ["server", "商品サービス", 4.4, -0.8],
    order: ["server", "注文サービス", 4.4, 0.8],
  },
  {
    pass: [
      "通過",
      [
        step(
          "宛先は1つ",
          "どのサービスの機能でも、クライアントはGatewayだけを呼ぶ",
          ["web>gw GET /products/123"],
          { gw: count(1, "今の1分で 1回") },
        ),
        step(
          "誰なのかを確かめる",
          "制限に達していないことを見てから、トークンを検証する",
          ["gw>auth トークン", "auth>gw user 456"],
          { gw: count(1, "user 456と確認") },
        ),
        step(
          "サービスへ渡す",
          "確かめた利用者のIDを付けて転送する",
          ["gw>cache 商品123は？", "cache>gw なし", "gw>product X-User-ID: 456"],
          { product: "業務の処理だけに専念" },
        ),
        step(
          "覚えてから返す",
          "300秒の間は、次の人にキャッシュから返せる",
          ["product>gw 商品123", "gw>cache 保存 300秒", "gw>web 200 OK"],
          { cache: count(1, "商品123"), web: "表示済み" },
        ),
      ],
    ],
    unauth: [
      "認証エラー",
      [
        step("期限切れのトークンで来る", "形の上では正しいリクエスト", [
          "mobile>gw 期限切れのトークン",
        ]),
        step("検証に失敗する", "認証サービスが無効と答える", ["gw>auth トークン", "auth>gw 無効"], {
          auth: "無効と判定",
        }),
        step("入口で断る", "背後のサービスには1件も届かない", ["gw>mobile 401"], {
          mobile: "再ログイン",
          product: "届かない",
          order: "届かない",
        }),
      ],
    ],
    limit: [
      "制限超過",
      [
        step("短い時間に大量に来る", "1分あたり100回までと決めてある", ["partner>gw 100回目"], {
          gw: count(10, "今の1分で 100回"),
        }),
        step(
          "101回目は断る",
          "トークンを調べる前に止めるので、認証サービスにも負荷がかからない",
          ["partner>gw 101回目", "gw>partner 429"],
          { partner: "待つ必要あり", auth: "届かない" },
        ),
        step(
          "ほかの呼び出し元は通る",
          "回数は呼び出し元ごとに数えるので、影響を受けない",
          ["web>gw GET /orders/789", "gw>order 転送"],
          { order: "通常どおり" },
        ),
      ],
    ],
  },
);

const mesh = scene(
  "06-mesh",
  "Service Meshによるサービス間通信の管理",
  "プロキシを通る区間が暗号化され、設定が配られる",
  {
    a: ["server", "サービスA", 0, 0],
    pa: ["gateway", "Aのプロキシ", 1.5, 0],
    pb: ["gateway", "Bのプロキシ", 3.6, -0.9],
    b: ["server", "サービスB v1", 5.2, -0.9],
    pb2: ["gateway", "B v2のプロキシ", 3.6, 1.4],
    b2: ["server", "サービスB v2", 5.2, 1.4],
    pilot: ["control", "コントロールプレーン", 2.4, -2.2],
  },
  {
    mtls: [
      "mTLSの通信",
      [
        step(
          "隣のプロキシに渡す",
          "サービスAは、平文のまま同じマシンの中へ送るだけ",
          ["a>pa 平文"],
          { a: "暗号化のコードなし", b2: down("未使用"), pb2: down("未使用") },
        ),
        step(
          "互いの証明書を確かめる",
          "送る側も受ける側も、相手が本物かを確かめる",
          ["pa>pb 証明書A", "pb>pa 証明書B"],
          { pa: "相手を確認", pb: "相手を確認" },
        ),
        step("暗号文で送る", "ネットワークを通る区間だけが暗号化される", ["pa>pb 暗号文"], {
          pb: "認可も確認",
        }),
        step(
          "平文に戻して渡す",
          "確かめた通信だけがサービスBに届く。どちらのコードも変えていない",
          ["pb>b 平文"],
          { b: "受信" },
        ),
        step(
          "統計も自動で残る",
          "全通信がプロキシを2回通るので、往復で数ミリ秒の遅れが加わる",
          ["b>pb 平文", "pb>pa 暗号文", "pa>a 平文"],
          { pa: "レイテンシを記録" },
        ),
      ],
    ],
    config: [
      "設定の配布",
      [
        step(
          "設定を1か所で変える",
          "新しいバージョンに10%だけ流す、と決める",
          ["pilot>pa v1 90% v2 10%"],
          { pilot: "設定を更新", pa: "配分を受信" },
        ),
        step(
          "ほとんどはv1へ",
          "10回のうち9回は、これまでのサービスBへ行く",
          ["a>pa リクエスト", "pa>pb 90%", "pb>b 転送"],
          { b: count(9, "9件") },
        ),
        step(
          "一部だけv2へ",
          "問題があっても、影響は10%で済む",
          ["a>pa リクエスト", "pa>pb2 10%", "pb2>b2 転送"],
          { b2: count(1, "1件") },
        ),
        step(
          "問題なければ増やす",
          "アプリケーションを直さずに、配分だけを変えられる",
          ["pilot>pa v1 50% v2 50%"],
          { pa: "半分ずつ", b: count(5, "5件"), b2: count(5, "5件") },
        ),
      ],
    ],
  },
);

const coordination = scene(
  "06-coordination",
  "コーディネーションサービスを活用した分散システムの管理",
  "リーダーが停止すると、別のノードが選ばれる",
  {
    client: ["client", "クライアント", 0, 0],
    zk: ["control", "ZooKeeper", 2, 0],
    n1: ["server", "ノード1", 4.2, -1.6],
    n2: ["server", "ノード2", 4.2, 0],
    n3: ["server", "ノード3", 4.2, 1.6],
  },
  {
    discovery: [
      "サービスの登録と検索",
      [
        step(
          "起動したら名乗る",
          "接続している間だけ残る、一時的な登録を作る",
          [["n1>zk 登録", "n2>zk 登録", "n3>zk 登録"]],
          { zk: count(3, "生存 1 2 3") },
        ),
        step(
          "居場所を尋ねる",
          "全員が同じ答えを受け取る",
          ["client>zk 一覧は？", "zk>client 1 2 3"],
          {
            client: "1 2 3を把握",
          },
        ),
        step("ノード2が落ちる", "接続が切れると、登録が自動で消える", ["n2!>zk 接続"], {
          n2: down("停止"),
          zk: count(2, "生存 1 3"),
        }),
        step(
          "変更が知らされる",
          "通知は1回限りなので、受け取ったら一覧を取り直す",
          ["zk>client 変更あり", "client>zk 一覧は？", "zk>client 1 3"],
          { client: "1 3を把握" },
        ),
      ],
    ],
    election: [
      "リーダー選出",
      [
        step(
          "番号札を取る",
          "登録した順に番号が付く",
          [["n1>zk 参加", "n2>zk 参加", "n3>zk 参加"]],
          {
            zk: count(3, "番号 1 2 3"),
            n1: "番号1",
            n2: "番号2",
            n3: "番号3",
          },
        ),
        step(
          "最小の番号がリーダー",
          "番号は登録した順に1つずつ付くので、最小の番号は1台だけになる",
          [
            ["n1>zk 一覧は？", "n2>zk 一覧は？", "n3>zk 一覧は？"],
            ["zk>n1 1 2 3", "zk>n2 1 2 3", "zk>n3 1 2 3"],
          ],
          { n1: "番号1 リーダー" },
        ),
        step("1つ前の番号だけを見張る", "全員が1番を見張ると、落ちたときに一斉に押し寄せる", [
          ["n2>zk 1番を見張る", "n3>zk 2番を見張る"],
        ]),
        step(
          "リーダーが落ちる",
          "番号1の登録が消え、見張っていたノード2だけに通知が届く",
          ["n1!>zk 接続", "zk>n2 1番が消えた"],
          { n1: down("停止"), zk: count(2, "番号 2 3") },
        ),
        step(
          "ノード2が引き継ぐ",
          "一覧を取り直し、自分が最小だと確かめてから動き始める",
          ["n2>zk 一覧は？", "zk>n2 2 3"],
          { n2: "番号2 リーダー" },
        ),
      ],
    ],
    lock: [
      "ロック",
      [
        step(
          "3つのノードが鍵を求める",
          "ここでも番号札を使う",
          [["n1>zk ロック", "n2>zk ロック", "n3>zk ロック"]],
          { zk: count(3, "待ち行列 1 2 3") },
        ),
        step("最小の番号が鍵を持つ", "ほかの2つは順番を待つ", ["zk>n1 取得"], {
          n1: "処理中",
          n2: "待機中",
          n3: "待機中",
        }),
        step("終わったら外す", "次の番号のノードに知らせが届く", ["n1>zk 解放", "zk>n2 取得"], {
          n1: "完了",
          n2: "処理中",
          zk: count(2, "待ち行列 2 3"),
        }),
        step(
          "持ったまま落ちても残らない",
          "接続が切れると登録が消えるので、鍵が残り続けることはない",
          ["n2!>zk 接続", "zk>n3 取得"],
          { n2: down("停止"), n3: "処理中", zk: count(1, "待ち行列 3") },
        ),
      ],
    ],
  },
);

const NEED = majority(3);
const log = (n: number, note = "") => count(n - 7, `ログ ${n}まで${note}`);

const raft = scene(
  "06-raft",
  "分散合意アルゴリズム（Paxos, Raft）",
  "過半数に届いたログだけが確定する",
  {
    client: ["client", "クライアント", 0, 0],
    n1: ["server", "ノード1", 2, 0],
    n2: ["server", "ノード2", 4.2, -1.5],
    n3: ["server", "ノード3", 4.2, 1.5],
  },
  {
    election: [
      "リーダー選挙",
      [
        step(
          "リーダーから便りがない",
          "リーダーは生きている印を送り続ける。それが止まった",
          [["n1!>n2 ハートビート", "n1!>n3 ハートビート"]],
          { n1: down("リーダー 停止"), n2: "term 3", n3: "term 3" },
        ),
        step(
          "先に待ちきれなくなったほうが立候補",
          "待つ時間は150から300ミリ秒の乱数。同時に立候補して票が割れるのを防ぐ",
          [],
          { n2: count(1, "term 4 候補者 1票") },
        ),
        step(
          "投票を頼む",
          "ノード3は、同じ任期（term）では1人にしか投票しない",
          ["n2>n3 投票して term 4"],
          { n3: "term 4" },
        ),
        step(
          `${NEED}票で当選する`,
          `3台の過半数は${NEED}。自分の票と合わせて届いた`,
          ["n3>n2 1票"],
          { n2: count(2, "term 4 リーダー") },
        ),
        step(
          "新しいリーダーが知らせる",
          "戻ってきた古いリーダーも、大きい任期を見て従う",
          [["n2>n3 ハートビート", "n2>n1 ハートビート"]],
          { n1: "term 4 フォロワー", n3: "term 4 フォロワー" },
        ),
      ],
    ],
    replicate: [
      "ログの複製",
      [
        step("リーダーが受ける", "10番目のログに書く。まだ確定ではない", ["client>n1 x = 5"], {
          n1: log(10, `\n確定 ${committedIndex([10, 9, 9])}`),
          n2: log(9),
          n3: log(9),
        }),
        step("2台に送る", "ノード3への通信は遅れている", [["n1>n2 ログ10", "n1?>n3 ログ10"]], {
          n2: log(10),
        }),
        step(
          "過半数に届いたら確定",
          `自分を含めて${NEED}台にある。ここで初めてクライアントに成功を返す`,
          ["n2>n1 届いた", "n1>client 成功"],
          { n1: log(10, `\n確定 ${committedIndex([10, 10, 9])}`), client: "成功" },
        ),
        step(
          "遅れた1台も追いつく",
          "リーダーが落ちても、確定したログは残りの台に必ずある",
          ["n1>n3 ログ10", "n3>n1 届いた", ["n1>n2 確定 10", "n1>n3 確定 10"]],
          { n2: log(10, "\n確定 10"), n3: log(10, "\n確定 10") },
        ),
      ],
    ],
    partition: [
      "少数派に分断",
      [
        step(
          "リーダーだけが切り離される",
          "1台と2台に分かれる",
          [["n1!>n2 ハートビート", "n1!>n3 ハートビート"]],
          { n1: log(10, "\n孤立"), n2: log(10), n3: log(10) },
        ),
        step(
          "孤立した側は確定できない",
          `書いても自分の1台にしかなく、${NEED}台に届かない`,
          ["client>n1 x = 6", ["n1!>n2 ログ11", "n1!>n3 ログ11"]],
          { n1: log(11, `\n確定は${committedIndex([11, 10, 10])}のまま`) },
        ),
        step(
          "2台の側で選び直す",
          "過半数がいるので、新しいリーダーを選べる",
          ["n2>n3 投票して", "n3>n2 1票"],
          {
            n2: log(10, "\n新しいリーダー"),
          },
        ),
        step(
          "こちらでは確定する",
          "同じ11番目に、別の内容が確定する",
          ["client>n2 x = 7", "n2>n3 ログ11", "n3>n2 届いた", "n2>client 成功"],
          { n2: log(11, `\n確定 ${committedIndex([11, 11, 10])}`), n3: log(11) },
        ),
        step(
          "戻ったら合わせる",
          "確定していなかったx = 6を捨て、x = 7に置き換える",
          ["n2>n1 ログ11"],
          { n1: log(11, "\n確定 11") },
        ),
      ],
    ],
  },
);

const TIME = 1704067200000;
const nextA = createGenerator(1, 1);
const a0 = nextA(TIME);
const a1 = nextA(TIME);
const b0 = createGenerator(1, 2)(TIME);
const c0 = createGenerator(2, 1)(TIME);
const diff = (p: typeof a0) => snowflake(p) - snowflake(a0);
const parts = (p: typeof a0) => `DC ${p.dc} / W ${p.worker} / 連番 ${p.seq}`;

const uniqueId = scene(
  "06-unique-id",
  "分散システムでユニークIDを設計する",
  "時刻、ワーカー、連番の値からIDが組み上がる",
  {
    clock: ["control", "時計", 0, 0],
    a: ["server", "アプリ1", 1.8, -1.6],
    b: ["server", "アプリ2", 1.8, 0],
    c: ["server", "アプリ3", 1.8, 1.6],
    db1: ["db", "DB1", 3.4, -2],
    db2: ["db", "DB2", 3.4, 2],
    table: ["storage", "発行されたID", 4.8, 0],
  },
  {
    snowflake: [
      "Snowflake",
      [
        step("時刻を読む", "IDの上位41ビットに、ミリ秒の時刻を入れる", ["clock>a ...200000"], {
          clock: `${TIME}`,
        }),
        step(
          "場所の番号と連番を足す",
          "DCはデータセンター、Wはワーカーの番号。誰にも相談せずに作れる",
          ["a>table ID"],
          { a: parts(a0), table: count(1, "1個") },
        ),
        step(
          "同じミリ秒なら連番が進む",
          `1つ前のIDより${diff(a1)}大きい。1ミリ秒に4096個まで作れる`,
          ["a>table ID"],
          { a: parts(a1), table: count(2, "2個") },
        ),
        step(
          "別のワーカーとは重ならない",
          `同じ時刻でも、最初のIDとの差は、アプリ2が${diff(b0)}、アプリ3が${diff(c0)}になる`,
          [
            ["clock>b ...200000", "clock>c ...200000"],
            ["b>table ID", "c>table ID"],
          ],
          { b: parts(b0), c: parts(c0), table: count(4, "4個 重複なし") },
        ),
        step(
          "時刻の順に並ぶ",
          "上位が時刻なので、新しいIDほど大きい。索引の末尾に足すだけで済む",
          [],
          { table: count(4, "時刻順に整列") },
        ),
      ],
    ],
    clockback: [
      "時計が戻った場合",
      [
        step(
          "ふだんどおりに発行する",
          "最後に使った時刻を覚えておく",
          ["clock>a ...200000", "a>table ID"],
          {
            clock: `${TIME}`,
            a: "最後 ...200000",
            table: count(1, "1個"),
          },
        ),
        step("時計が1ミリ秒戻る", "時刻合わせで起こりうる", ["clock>a ...199999"], {
          clock: `${TIME - 1}`,
        }),
        step("発行を止める", "このまま作ると、すでに発行したIDと重なるおそれがある", [], {
          a: "後退を検知 待機",
        }),
        step(
          "追いついたら再開する",
          "最後に使った時刻を過ぎるまで待つ",
          ["clock>a ...200001", "a>table ID"],
          { clock: `${TIME + 1}`, a: "最後 ...200001", table: count(2, "2個 重複なし") },
        ),
      ],
    ],
    uuid: [
      "UUID",
      [
        step(
          "それぞれが乱数で作る",
          "UUID v4は122ビットの乱数。時計も番号の割り当ても要らない",
          [["a>table f81d...", "b>table 0c3a...", "c>table 9be2..."]],
          { a: "乱数", b: "乱数", c: "乱数", table: count(3, "3個") },
        ),
        step(
          "順番には並ばない",
          "書くたびに索引の別の場所へ入るので、書き込みが遅くなり、索引も大きくなる",
          [],
          { table: count(3, "0c3a 9be2 f81d\n作った順ではない") },
        ),
        step(
          "v7なら時刻順になる",
          "先頭にミリ秒の時刻を入れたUUID v7は、この弱点を避けられる",
          ["clock>a 時刻", "a>table 018c..."],
          { a: "時刻 + 乱数", table: count(4, "末尾に追加") },
        ),
      ],
    ],
    sequence: [
      "DBシーケンス",
      [
        step(
          "DBに番号をもらう",
          "1台のDBが配るので、必ず重複しない",
          ["a>db1 次は？", "db1>a 1", "a>table 1"],
          {
            db1: "次は 3",
            db2: "次は 2",
            a: "ID 1",
          },
        ),
        step(
          "2台で奇数と偶数に分ける",
          "DB1は奇数、DB2は偶数だけを配る",
          ["b>db2 次は？", "db2>b 2", "b>table 2"],
          {
            db2: "次は 4",
            b: "ID 2",
          },
        ),
        step(
          "それぞれが2つずつ進む",
          "重ならないが、発行のたびに往復がかかる",
          ["a>db1 次は？", "db1>a 3", "a>table 3"],
          { db1: "次は 5", a: "ID 3", table: count(3, "1 2 3") },
        ),
        step(
          "まとめて予約する",
          "数百件を一度に確保すれば往復が減る。再起動すると、使い残した番号は飛ぶ",
          ["a>db1 まとめて", "db1>a 数百個分"],
          { a: "予約済み" },
        ),
      ],
    ],
  },
);

export const ch06: Chapter = {
  id: "06",
  title: "06 分散システムの実装パターン",
  scenes: [outbox, gateway, mesh, coordination, raft, uniqueId],
};
