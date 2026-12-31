import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";

const http = scene(
  "01-http",
  "リクエストを送信（HTTP）",
  "キャッシュが空の状態から埋まり、DBへの問い合わせが減る",
  {
    client: ["client", "クライアント", 0, 0],
    lb: ["lb", "ロードバランサー", 1.3, 0],
    api: ["server", "APIサーバー", 2.6, 0],
    cache: ["cache", "Redis", 4, -1.1],
    db: ["db", "データベース", 4, 1.1],
  },
  {
    miss: [
      "キャッシュミス",
      [
        step(
          "リクエストを送る",
          "ステートレスなので、ロードバランサーはどのAPIサーバーへ渡してもよい",
          ["client>lb GET /users/1", "lb>api 転送"],
          { cache: "空", db: count(1, "user 1の行") },
        ),
        step(
          "キャッシュを先に見る",
          "まだ誰も読んでいないので、値がない",
          ["api>cache user:1は？", "cache>api なし"],
          { api: "キャッシュミス" },
        ),
        step("データベースから読む", "クエリを実行して行を取り出す", [
          "api>db SELECT",
          "db>api 行",
        ]),
        step(
          "読んだ値をキャッシュに置く",
          "キャッシュに入るのは、データベースから読んだ値だけ",
          ["api>cache 保存"],
          { cache: count(1, "user:1") },
        ),
        step(
          "JSONで返す",
          "行がJSONに変わり、来た道を戻る",
          ["api>lb 200 JSON", "lb>client 200 JSON"],
          { client: "表示できた" },
        ),
      ],
    ],
    hit: [
      "キャッシュヒット",
      [
        step(
          "同じURLをもう一度読む",
          "前の読み取りで、キャッシュに値が残っている",
          ["client>lb GET /users/1", "lb>api 転送"],
          { cache: count(1, "user:1"), db: count(1, "user 1の行") },
        ),
        step(
          "キャッシュから返る",
          "値が見つかったので、クエリは実行しない",
          ["api>cache user:1は？", "cache>api user:1"],
          {
            api: "キャッシュヒット",
            db: count(1, "問い合わせなし"),
          },
        ),
        step(
          "そのまま返す",
          "データベースまで行かないぶん、早く返せる",
          ["api>lb 200 JSON", "lb>client 200 JSON"],
          { client: "表示できた" },
        ),
      ],
    ],
  },
);

const push = scene(
  "01-push",
  "サーバー側の更新をリアルタイムに受け取る（Polling / Long Polling / SSE）",
  "要求の回数と、イベントが届くまでの待ち方が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    api: ["server", "APIサーバー", 2, 0],
    mq: ["queue", "メッセージキュー", 4, -1],
    db: ["db", "データベース", 4, 1],
  },
  {
    polling: [
      "Polling",
      [
        step(
          "5秒ごとに尋ねる",
          "1回目。更新がないので304が返る",
          ["client>api 更新は？", "api>db 確認", "db>api なし", "api>client 304"],
          { client: count(1, "要求 1回"), db: "更新なし" },
        ),
        step(
          "また尋ねる",
          "2回目も空振り。10万人が5秒ごとに尋ねると、毎秒2万リクエストになる",
          ["client>api 更新は？", "api>db 確認", "db>api なし", "api>client 304"],
          { client: count(2, "要求 2回") },
        ),
        step(
          "その間に更新が起きる",
          "サーバーからは知らせられないので、次に尋ねられるのを待つ",
          [],
          { db: count(1, "更新あり") },
        ),
        step(
          "3回目でやっと届く",
          "更新に気づくのは最大で5秒遅れる",
          ["client>api 更新は？", "api>db 確認", "db>api データ", "api>client データ"],
          { client: count(3, "要求 3回で受信") },
        ),
      ],
    ],
    long: [
      "Long Polling",
      [
        step(
          "尋ねて、返事を待たせる",
          "更新がなければ、サーバーは最大30秒まで応答を保留する",
          ["client>api 更新は？", "api?>mq 待機"],
          { client: count(1, "要求 1回"), api: "応答を保留中" },
        ),
        step(
          "更新が起きた時点で返す",
          "イベントが来たらすぐ応答する。遅れは1秒未満",
          ["mq>api イベント", "api>client イベント"],
          { client: count(1, "1回で受信"), api: "応答済み" },
        ),
        step(
          "すぐに次の要求を出す",
          "受け取るたびに、もう一度つなぎ直して待つ",
          ["client>api 更新は？", "api?>mq 待機"],
          { client: count(2, "要求 2回"), api: "応答を保留中" },
        ),
        step(
          "30秒たったら空で返す",
          "何も起きなくても必ず応答する。黙って切れることはない",
          ["api>client 空の応答"],
          { api: "タイムアウト" },
        ),
      ],
    ],
    sse: [
      "SSE",
      [
        step(
          "接続を1本張る",
          "text/event-streamで応答を始め、接続を閉じずに保つ",
          ["client>api 接続", "api>client 接続確立"],
          { client: count(1, "要求 1回"), api: "接続を維持" },
        ),
        step(
          "イベントが流れてくる",
          "同じ接続の上をデータが届く",
          ["mq>api イベント1", "api>client data: 1"],
          { client: count(1, "受信 1件") },
        ),
        step(
          "つなぎ直さずに次も届く",
          "要求は最初の1回だけで済む",
          ["mq>api イベント2", "api>client data: 2"],
          { client: count(2, "受信 2件\n要求は1回のまま") },
        ),
        step(
          "切れたら続きから",
          "再接続のとき、最後に受け取ったイベントIDを伝えて取りこぼしを補う",
          ["client>api 最後は2", "api>client data: 3"],
          { client: count(3, "受信 3件") },
        ),
      ],
    ],
  },
);

const websocket = scene(
  "01-websocket",
  "リアルタイム双方向通信（WebSocket）",
  "1台目が受けた発言がRedisを経て2台目の利用者にも届く",
  {
    c1: ["client", "利用者1", 0, -1],
    c2: ["client", "利用者2", 0, 1],
    lb: ["lb", "ロードバランサー", 1.4, 0],
    ws1: ["server", "WebSocketサーバー1", 2.9, -1],
    ws2: ["server", "WebSocketサーバー2", 2.9, 1],
    redis: ["cache", "Redis Pub/Sub", 4.4, 0.4],
    db: ["db", "データベース", 4.4, -1.4],
  },
  {
    connect: [
      "接続の確立",
      [
        step(
          "利用者1がつなぐ",
          "HTTPのハンドシェイクから始め、WebSocketの接続に切り替える",
          ["c1>lb ハンドシェイク", "lb>ws1 転送"],
          { ws1: count(1, "接続 1本") },
        ),
        step("接続が確立する", "以後は同じ接続を双方向に使う", ["ws1>c1 接続確立"], {
          c1: "サーバー1に接続中",
        }),
        step(
          "利用者2は別のサーバーへ",
          "同じ部屋の相手でも、つながる先のサーバーは違うことがある",
          ["c2>lb ハンドシェイク", "lb>ws2 転送"],
          { ws2: count(1, "接続 1本") },
        ),
        step(
          "生きているかを確かめ続ける",
          "30秒前後の間隔でPingを送り、Pongが返らなければ切断とみなす",
          ["ws2>c2 Ping", "c2>ws2 Pong"],
          { c2: "サーバー2に接続中" },
        ),
      ],
    ],
    deliver: [
      "別サーバーの相手への配信",
      [
        step("利用者1が発言する", "張ってある接続をそのまま使う", ["c1>ws1 こんにちは"], {
          ws1: count(1, "接続 1本"),
          ws2: count(1, "接続 1本"),
        }),
        step(
          "先に保存する",
          "配信より先に保存する。届いた発言は必ず保存済みになり、後から再送できる",
          ["ws1>db 保存"],
          { db: count(1, "発言 1件") },
        ),
        step(
          "部屋のチャンネルに流す",
          "サーバー1は、利用者2がどこにいるかを知らなくてよい",
          ["ws1>redis Publish"],
          { redis: count(1, "room_id") },
        ),
        step("全サーバーに届く", "購読しているサーバーの両方に通知される", [
          ["redis>ws1 通知", "redis>ws2 通知"],
        ]),
        step(
          "それぞれの利用者へ配る",
          "各サーバーは、自分につながっている利用者にだけ送る",
          [["ws1>c1 こんにちは", "ws2>c2 こんにちは"]],
          { c1: "受信", c2: "受信", redis: count(0, "") },
        ),
      ],
    ],
  },
);

const monolith = scene(
  "01-monolith",
  "マイクロサービスとモノリスの比較",
  "1つのDBで済む処理が、サービスごとのDBとキューに分かれる",
  {
    client: ["client", "クライアント", 0, 0],
    mono: ["server", "モノリス", 1.6, -1.8],
    monodb: ["db", "共有DB", 3.2, -1.8],
    gw: ["gateway", "API Gateway", 1.4, 0.8],
    order: ["server", "注文サービス", 2.8, 0.2],
    inv: ["server", "在庫サービス", 4.4, -0.6],
    pay: ["server", "決済サービス", 4.4, 1.4],
    orderdb: ["db", "注文DB", 2.8, 1.9],
    mq: ["queue", "イベント", 5.8, 0.4],
  },
  {
    mono: [
      "モノリス",
      [
        step(
          "注文を送る",
          "在庫、決済、注文の処理がすべて1つのアプリケーションにある",
          ["client>mono 注文"],
          { mono: "処理中" },
        ),
        step(
          "1つのトランザクションで進める",
          "在庫の確認と決済はプロセス内の呼び出しで、通信が発生しない",
          ["mono>monodb BEGIN"],
          { mono: count(2, "在庫OK 決済OK") },
        ),
        step(
          "まとめて確定する",
          "途中で失敗すれば全部が取り消され、決済だけ済んだ注文は残らない",
          ["mono>monodb COMMIT"],
          { monodb: count(3, "在庫 決済 注文") },
        ),
        step("完了を返す", "返した時点で、すべての更新が確定している", ["mono>client 注文完了"], {
          client: "完了",
        }),
      ],
    ],
    micro: [
      "マイクロサービス",
      [
        step("入口は1つ", "API Gatewayが注文サービスへ渡す", [
          "client>gw 注文",
          "gw>order 注文作成",
        ]),
        step(
          "在庫を通信で確かめる",
          "関数の呼び出しがネットワーク越しになり、遅れや失敗が起こりうる",
          ["order>inv 在庫確認", "inv>order あり"],
          { inv: "在庫あり" },
        ),
        step(
          "決済も通信で頼む",
          "決済サービスは自分のDBだけを更新する",
          ["order>pay 決済", "pay>order 成功"],
          { pay: "決済成功" },
        ),
        step(
          "注文だけを保存する",
          "1つのトランザクションでは全体を包めない。保存を済ませてから注文IDを返す",
          ["order>orderdb 保存", "order>gw 注文ID", "gw>client 注文完了"],
          { orderdb: count(1, "注文"), client: "完了" },
        ),
        step(
          "残りは後から進む",
          "在庫の引当と決済の確定は、イベントで非同期に行う",
          ["order>mq 引当 確定"],
          { mq: count(2, "2件") },
        ),
        step(
          "各サービスが受け取る",
          "しばらくたつと、すべてのサービスの状態がそろう",
          [["mq>inv 在庫引当", "mq>pay 決済確定"]],
          { inv: "引当済み", pay: "確定済み", mq: count(0, "空") },
        ),
      ],
    ],
  },
);

const serviceComm = scene(
  "01-service-comm",
  "サービス間通信の設計",
  "呼び出し先をレジストリで見つけ、待つ処理と待たない処理に分かれる",
  {
    client: ["client", "クライアント", 0, 0],
    gw: ["gateway", "API Gateway", 1.4, 0],
    registry: ["control", "サービスレジストリ", 2.8, -1.8],
    order: ["server", "注文サービス", 2.9, 0],
    pay: ["server", "決済サービス", 4.5, -1],
    queue: ["queue", "メッセージキュー", 4.4, 1],
    inv: ["server", "在庫サービス", 6, 0.2],
    notify: ["server", "通知サービス", 6, 1.8],
  },
  {
    sync: [
      "同期",
      [
        step(
          "起動したサービスが名乗る",
          "台数が増減しても宛先が分かるように、居場所を登録する",
          [["order>registry 登録", "pay>registry 登録"]],
          { registry: count(2, "登録 2件") },
        ),
        step("宛先を調べて呼ぶ", "Gatewayが居場所を引き、RESTをgRPCに変えて呼ぶ", [
          "client>gw REST",
          "gw>registry 注文は？",
          "registry>gw 宛先",
          "gw>order gRPC",
        ]),
        step(
          "結果が出るまで待つ",
          "決済が終わるまで、注文サービスもGatewayも待っている",
          ["order>pay gRPC"],
          { gw: "待機中", order: "待機中" },
        ),
        step(
          "その場で結果が返る",
          "成功も失敗もすぐ分かる。呼び出し先が止まれば自分も止まる",
          ["pay>order 成功", "order>gw 成功", "gw>client 200"],
          { gw: "完了", order: "完了" },
        ),
        step(
          "連鎖が長いほど止まりやすい",
          "各段が99.9%でも、5段重なると全体は99.5%まで下がる",
          ["order!>pay gRPC"],
          { pay: down("停止"), order: "失敗", gw: "失敗" },
        ),
      ],
    ],
    async: [
      "非同期",
      [
        step(
          "イベントを置いて先へ進む",
          "注文サービスは、キューに入れたら待たずに成功を返す",
          ["order>queue Publish", "order>gw 受付"],
          { queue: count(1, "1件"), order: "待たない" },
        ),
        step(
          "購読側が取り出す",
          "在庫と通知が、それぞれの速さで処理する",
          [["queue>inv イベント", "queue>notify イベント"]],
          { inv: "処理済み", notify: "処理済み", queue: count(0, "空") },
        ),
        step(
          "相手が止まっていても受け付ける",
          "在庫サービスが停止しても、キューがイベントを預かる",
          ["order>queue Publish"],
          { inv: down("停止"), queue: count(1, "1件が待機") },
        ),
        step(
          "復旧したら続きから",
          "たまった分を処理する。結果をどう伝えるかは別に設計する",
          ["queue>inv イベント"],
          { inv: "復旧して処理", queue: count(0, "空") },
        ),
      ],
    ],
  },
);

const apiStyle = scene(
  "01-api-style",
  "REST vs gRPC vs GraphQL",
  "要求の回数と応答に含まれる項目が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    rest: ["server", "REST API", 2, -1.6],
    grpc: ["server", "gRPCサービス", 2, 0],
    gql: ["server", "GraphQL API", 2, 1.6],
    db: ["db", "データベース", 4, 0],
  },
  {
    rest: [
      "REST",
      [
        step(
          "利用者を取る",
          "画面に要るのは名前と注文だけだが、まず利用者を読む",
          ["client>rest GET /users/123", "rest>db SELECT *"],
          { client: count(1, "要求 1回") },
        ),
        step(
          "使わない項目も返る",
          "応答の形はサーバーが決める。住所やメールも付いてくる",
          ["db>rest 全部の列", "rest>client name email address"],
          { client: count(3, "受信 3項目\n使うのは1つ") },
        ),
        step(
          "注文はもう1回",
          "別のURLなので、2回目の要求が必要になる",
          ["client>rest GET .../orders", "rest>db SELECT", "db>rest 注文", "rest>client orders"],
          { client: count(4, "要求 2回\n受信 4項目") },
        ),
      ],
    ],
    grpc: [
      "gRPC",
      [
        step(
          "契約から作った関数を呼ぶ",
          "定義ファイルから両側のコードを生成するので、型の間違いに早く気づく",
          ["client>grpc GetUser(123)"],
          { client: count(1, "要求 1回") },
        ),
        step("データを読む", "サービスがクエリを実行する", ["grpc>db クエリ", "db>grpc 行"], {
          grpc: count(3, "3項目"),
        }),
        step(
          "小さなバイナリで返る",
          "Protocol Buffersで詰めるので転送量が減る。そのままでは人には読めない",
          ["grpc>client 0a 04 ..."],
          { client: count(3, "型付きの応答"), grpc: "シリアライズ済み" },
        ),
      ],
    ],
    graphql: [
      "GraphQL",
      [
        step(
          "欲しい項目を書いて送る",
          "応答の形はクライアントが決める",
          ["client>gql name と orders"],
          { client: count(1, "要求 1回") },
        ),
        step(
          "リゾルバがまとめて集める",
          "1つの要求から、複数の問い合わせが走ることがある",
          ["gql>db 利用者は？", "db>gql name", "gql>db 注文は？", "db>gql orders"],
          { gql: count(2, "name orders") },
        ),
        step(
          "頼んだ項目だけが返る",
          "1回の往復で済み、余分な項目もない",
          ["gql>client name orders"],
          { client: count(2, "要求 1回\n受信 2項目") },
        ),
      ],
    ],
  },
);

const pubsub = scene(
  "01-pubsub",
  "Pub/Subで複数のサービスにメッセージ配信",
  "1件のイベントが購読者の数だけ複製されて同時に届く",
  {
    order: ["server", "注文サービス", 0, 0],
    broker: ["queue", "OrderCompletedトピック", 2, 0],
    inv: ["server", "在庫サービス", 4, -1.6],
    notify: ["server", "通知サービス", 4, 0],
    analytics: ["server", "分析サービス", 4, 1.6],
  },
  {
    all: [
      "全員に配信",
      [
        step(
          "イベントを1件送る",
          "注文サービスは、誰が受け取るかを知らない",
          ["order>broker OrderCompleted"],
          { broker: count(1, "1件を保存") },
        ),
        step("購読者の数だけ複製される", "3つのサービスに同じイベントが並行して届く", [
          [
            "broker>inv OrderCompleted",
            "broker>notify OrderCompleted",
            "broker>analytics OrderCompleted",
          ],
        ]),
        step("それぞれの仕事をする", "在庫の更新、メールの送信、分析用の保存が独立して進む", [], {
          inv: "在庫を更新",
          notify: "メール送信",
          analytics: "データ保存",
        }),
        step(
          "済んだらACKを返す",
          "ACKがそろうまで、ブローカーは配信済みと見なさない",
          [["inv>broker ACK", "notify>broker ACK", "analytics>broker ACK"]],
          { broker: count(0, "全員に配信済み") },
        ),
      ],
    ],
    stopped: [
      "購読者が1つ停止",
      [
        step(
          "通知サービスが止まっている",
          "それでも送信は成功する。送る側は影響を受けない",
          ["order>broker OrderCompleted"],
          { notify: down("停止"), broker: count(1, "1件を保存") },
        ),
        step(
          "届く相手には届く",
          "在庫と分析は受け取り、通知だけが受け取れない",
          [
            [
              "broker>inv OrderCompleted",
              "broker!>notify OrderCompleted",
              "broker>analytics OrderCompleted",
            ],
          ],
          { inv: "在庫を更新", analytics: "データ保存", broker: count(1, "通知の分が残る") },
        ),
        step(
          "復旧後に届け直す",
          "ACKがない分は再送される。どの購読者にも少なくとも1回は届く",
          ["broker>notify OrderCompleted"],
          { notify: "メール送信" },
        ),
        step(
          "2回届くこともある",
          "ACKが失われるともう一度届くので、処理済みのIDを覚えて無視する",
          ["notify!>broker ACK", "broker>notify 同じイベント"],
          { notify: "処理済みなので無視" },
        ),
      ],
    ],
  },
);

export const ch01: Chapter = {
  id: "01",
  title: "01 コミュニケーション設計",
  scenes: [http, push, websocket, monolith, serviceComm, apiStyle, pubsub],
};
