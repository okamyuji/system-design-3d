import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";

const image = scene(
  "09-image",
  "画像アップロードサービスの設計",
  "元の画像が加工され、CDNから配られる",
  {
    user: ["client", "投稿者", 0, 0],
    api: ["server", "API", 1.6, 0],
    rds: ["db", "RDS（メタデータ）", 3, -1.9],
    orig: ["storage", "S3 元画像", 1.8, 1.9],
    q: ["queue", "変換キュー", 3.2, 0],
    worker: ["worker", "変換ワーカー", 4.6, 0],
    done: ["storage", "S3 処理済み", 5, 1.9],
    cdn: ["edge", "CDN", 6.4, 0.9],
    viewer: ["client", "閲覧者", 7.8, 0.9],
  },
  {
    post: [
      "投稿",
      [
        step(
          "署名付きURLをもらう",
          "APIは署名を出すだけなので、サーバー数台で受けられる",
          ["user>api 投稿したい", "api>user 署名付きURL"],
          { api: "数十ミリ秒で応答" },
        ),
        step("元の画像を直接送る", "平均3MBの本体は、APIを通らない", ["user>orig 3MB"], {
          orig: count(3, "元画像 3MB"),
        }),
        step(
          "変換は後に回す",
          "3サイズの生成には数秒かかる。受付を待たせないように、キューへ入れる",
          ["user>api 完了", "api>rds processing", "api>q 変換して", "api>user 受付"],
          { rds: "status: processing", q: count(1, "1件"), user: "処理中と表示" },
        ),
        step(
          "検査してから3つのサイズを作る",
          "元の画像を読み、ウイルスと形式を調べてから、大きさと形式を変える",
          ["q>worker 変換して", "worker>orig 元画像は？", "orig>worker 元画像"],
          { worker: count(3, "検査済み\n大 中 小"), q: count(1, "処理中") },
        ),
        step(
          "公開用の場所に置く",
          "検査が済んだものだけを、別の領域へ置く",
          ["worker>done 3サイズ"],
          {
            done: count(3, "大 中 小"),
          },
        ),
        step(
          "置き終わってからcompletedにする",
          "先に変えると、完了と出ているのに画像がない瞬間ができる",
          ["worker>rds completed", "worker>q 削除"],
          { rds: "status: completed", q: count(0, "空"), worker: "待機中", user: "完了と表示" },
        ),
      ],
    ],
    view: [
      "閲覧",
      [
        step("CDNに頼む", "1日1億回の閲覧を、まずCDNが受ける", ["viewer>cdn large.webp"], {
          cdn: "空",
          done: count(3, "大 中 小"),
        }),
        step(
          "CDNになければS3へ行く",
          "処理済みの領域から取ってくる。閲覧の少ない画像は、期限の前にCDNから消えることもある",
          ["cdn>done large.webp", "done>cdn large.webp"],
          { cdn: count(1, "large.webp 1年") },
        ),
        step(
          "閲覧者に届く",
          "形式は、ブラウザが受け取れるものに合わせる",
          ["cdn>viewer large.webp"],
          {
            viewer: "表示済み",
          },
        ),
        step(
          "次からはCDNだけで返す",
          "公開した画像は変わらないので長く残せて、高いヒット率を狙える",
          ["viewer>cdn large.webp", "cdn>viewer HIT"],
          { done: count(3, "要求なし") },
        ),
      ],
    ],
  },
);

const chat = scene(
  "09-chat",
  "リアルタイムチャットの設計",
  "相手の接続状態で届け方が変わる",
  {
    a: ["client", "利用者A", 0, 0],
    wsa: ["server", "ゲートウェイA（GW-A）", 1.5, 0],
    api: ["server", "メッセージAPI", 2.6, -1.6],
    kafka: ["queue", "Kafka", 4, -1.6],
    worker: ["worker", "配信ワーカー", 4.6, 0],
    conn: ["cache", "Redis（接続先）", 3, 1.6],
    store: ["db", "Cassandra", 5.6, -1.6],
    wsb: ["server", "ゲートウェイB（GW-B）", 6.2, 0],
    push: ["edge", "プッシュ通知", 5.2, 1.7],
    b: ["client", "利用者B", 7.7, 0.4],
  },
  {
    online: [
      "相手が接続中",
      [
        step(
          "どこにいるかを記録しておく",
          "接続したときに、担当のゲートウェイを書いておく",
          [["wsa>conn A → GW-A", "wsb>conn B → GW-B"]],
          { conn: count(2, "A → GW-A\nB → GW-B"), b: "接続中" },
        ),
        step(
          "メッセージを送る",
          "張ってある接続の上を流れる",
          ["a>wsa こんにちは", "wsa>api POST"],
          {
            api: "msg_idを付ける",
          },
        ),
        step(
          "Kafkaに載ったら送信済み",
          "載ったことを確かめてから、Aの画面を送信済みにする",
          ["api>kafka msg", "kafka>api 載った", "api>wsa 受付", "wsa>a 送信済み"],
          { kafka: count(1, "1件"), a: "送信済み" },
        ),
        step(
          "保存する",
          "1日25億通を、会話ごとにまとめて時系列で持つ",
          ["kafka>worker msg", "worker>store INSERT"],
          { store: count(1, "1通"), kafka: count(0, "空") },
        ),
        step(
          "Bの居場所を引いて送る",
          "Bがつながっているゲートウェイにだけ渡す",
          ["worker>conn Bはどこ？", "conn>worker GW-B", "worker>wsb msg", "wsb>b こんにちは"],
          { b: "受信" },
        ),
      ],
    ],
    offline: [
      "相手が不在",
      [
        step(
          "メッセージを送る",
          "Aからは、Bがいないことが分からなくてもよい",
          ["a>wsa こんにちは", "wsa>api POST", "api>kafka msg", "api>wsa 受付", "wsa>a 送信済み"],
          {
            b: down("オフライン"),
            conn: count(1, "A → GW-A\nBはなし"),
            kafka: count(1, "1件"),
            a: "送信済み",
          },
        ),
        step(
          "保存は同じように進む",
          "未読の数も1つ増やす",
          ["kafka>worker msg", "worker>store INSERT"],
          {
            store: count(1, "1通 未読1"),
            kafka: count(0, "空"),
          },
        ),
        step(
          "接続先が見つからない",
          "Bの行がないので、つながっていないと分かる",
          ["worker>conn Bはどこ？", "conn>worker なし"],
          {
            worker: "オフラインと判断",
          },
        ),
        step(
          "プッシュ通知に切り替える",
          "端末のOSを通して知らせる",
          ["worker>push Bへ", "push>b 新着 1件"],
          {
            push: "送信済み",
          },
        ),
        step(
          "戻ってきたら続きを読む",
          "保存した履歴から、届いていない分を受け取る",
          [
            "b>wsb 再接続",
            "wsb>conn B → GW-B",
            "wsb>store 未読は？",
            "store>wsb 1通",
            "wsb>b こんにちは",
          ],
          { b: "受信", conn: count(2, "A → GW-A\nB → GW-B"), store: count(1, "1通 未読0") },
        ),
      ],
    ],
  },
);

const liveComment = scene(
  "09-live-comment",
  "動画配信ライブコメントサービスの設計",
  "1件のコメントが審査を通り、全視聴者へ広がる",
  {
    poster: ["client", "投稿する視聴者", 0, 0],
    api: ["server", "コメントAPI", 1.6, 0],
    spam: ["gateway", "スパム検出", 2.2, -1.9],
    kafka: ["queue", "Kafka", 3.2, 0],
    worker: ["worker", "コメントワーカー", 4.6, 0],
    store: ["db", "Cassandra", 4.8, -1.9],
    ws: ["server", "WebSocket\nゲートウェイ", 6.1, 0],
    v1: ["client", "視聴者1", 7.8, -1.6],
    v2: ["client", "視聴者2", 7.8, 0],
    v3: ["client", "視聴者100万", 7.8, 1.6],
  },
  {
    deliver: [
      "配信",
      [
        step(
          "コメントを送る",
          "1人あたり1分に10件まで。連投でほかの人を押し出せない",
          ["poster>api 面白い!"],
          {
            api: "制限内",
          },
        ),
        step(
          "先に審査する",
          "登録した単語で大半を弾き、残りだけを機械学習で判定する",
          ["api>spam 面白い!", "spam>api 問題なし"],
          { spam: "通過" },
        ),
        step(
          "Kafkaに載せて返す",
          "受付と配信を分けるので、投稿した人を待たせない",
          ["api>kafka コメント", "api>poster 受付"],
          { kafka: count(8, "毎秒170件"), poster: "投稿済み" },
        ),
        step(
          "全件を保存する",
          "配信で流さなかった分も、後から見られる",
          ["kafka>worker コメント", "worker>store INSERT"],
          { store: count(8, "全件") },
        ),
        step(
          "読める量に間引く",
          "全部を100万人に送ると、毎秒34GBになる。1秒に20件までに絞る",
          ["worker>ws 20件/秒"],
          { worker: count(2, "毎秒20件に絞る"), kafka: count(0, "空") },
        ),
        step(
          "全員へ同時に広がる",
          "1件が100万件に増えて届く。全員が同じ列を見る保証はしない",
          [["ws>v1 面白い!", "ws>v2 面白い!", "ws>v3 面白い!"]],
          { v1: "表示", v2: "表示", v3: "表示" },
        ),
      ],
    ],
    spam: [
      "不適切なコメント",
      [
        step("不適切なコメントが来る", "投稿の時点では、中身は分からない", [
          "poster>api 宣伝のURL",
        ]),
        step(
          "審査で見つかる",
          "同じ文の連投も手がかりにする",
          ["api>spam 宣伝のURL", "spam>api スパム"],
          {
            spam: "スパムと判定",
          },
        ),
        step(
          "配る前に止める",
          "配ってから消すのでは手遅れになる。Kafkaには載せない",
          ["api>poster 400"],
          { poster: "投稿できず", kafka: "届かない" },
        ),
        step(
          "すり抜けた分は後から消す",
          "配信者が消すと、削除の指示を全員に配る。保存した分も消す",
          ["worker>store 削除", "worker>ws 削除の指示", ["ws>v1 削除", "ws>v2 削除", "ws>v3 削除"]],
          { store: "削除済み", v1: "画面から消える", v2: "画面から消える", v3: "画面から消える" },
        ),
      ],
    ],
  },
);

const ticket = scene(
  "09-ticket",
  "チケット予約サービスの設計",
  "座席が空き、仮押さえ、確定と変わる",
  {
    u1: ["client", "利用者1", 0, -1.2],
    u2: ["client", "利用者2", 0, 1.2],
    wait: ["queue", "待機列", 1.6, 0],
    api: ["server", "予約API", 3.2, 0],
    redis: ["cache", "Redis（ロック）", 4, -1.9],
    db: ["db", "データベース", 5, 0],
    seat: ["data", "座席A-12", 6.6, 0],
    pay: ["edge", "決済ゲートウェイ", 4, 1.9],
    sweeper: ["worker", "失効と回収のワーカー", 6, 1.9],
  },
  {
    success: [
      "予約の成立",
      [
        step(
          "発売の前に並ぶ",
          "席は5万、来るのは100万人。先着順に列を作る",
          [["u1>wait 並ぶ", "u2>wait 並ぶ"]],
          { wait: count(12, "100万人"), seat: "available" },
        ),
        step(
          "少しずつ入れる",
          "順番が来た人に、10分だけ使える入場券を渡す",
          ["wait>u1 入場券 600秒"],
          {
            u1: "入場できた",
            u2: "順番待ち",
          },
        ),
        step(
          "席を仮に押さえる",
          "期限を付けて、ほかの人から取れなくする",
          ["u1>api A-12", "api>redis ロック", "api>db reserved"],
          { redis: count(1, "A-12"), seat: count(1, "reserved") },
        ),
        step(
          "課金の前に印を付ける",
          "予約の行をロックし、reservedのときだけpayingに変えてから課金する。二度押しの2件目は課金を呼ばず、失効のワーカーも触れない",
          ["u1>api 支払う", "api>db paying"],
          { db: "予約 paying" },
        ),
        step(
          "課金する",
          "予約と支払いの試行番号を冪等キーに使う。同じ試行を再送しても課金は1回",
          ["api>pay 予約と試行の番号で課金", "pay>api 成功"],
          { pay: count(1, "課金 1回") },
        ),
        step(
          "席とチケットを確定する",
          "座席の更新とチケットの発行を、1つのトランザクションで行う",
          ["api>db sold と チケット", "api>redis ロック解放", "api>u1 チケット"],
          {
            seat: count(1, "sold"),
            u1: "チケット 1枚",
            redis: count(0, "空"),
            db: "予約 paid",
          },
        ),
      ],
    ],
    race: [
      "同じ席の取り合い",
      [
        step("2人が同じ席を選ぶ", "ほぼ同時に届く", [["u1>api A-12", "u2>api A-12"]], {
          seat: "available",
          redis: "空",
        }),
        step(
          "先に鍵を取れた1人だけが進む",
          "後の人は、データベースに届く前に断られる",
          [
            "api>redis 利用者1のロック",
            "redis>api 取れた",
            "api>redis 利用者2のロック",
            "redis>api 取得済み",
          ],
          { redis: count(1, "利用者1") },
        ),
        step(
          "確定はデータベースが決める",
          "行をロックし、空いていることを確かめてから変える",
          ["api>db FOR UPDATE", "db>seat reserved"],
          { seat: count(1, "reserved 利用者1"), u1: "仮押さえ" },
        ),
        step("後の人に別の席を勧める", "待たせずに、すぐ結果を返す", ["api>u2 取れません"], {
          u2: "別の席を選ぶ",
        }),
        step(
          "ロックが壊れても重ならない",
          "Redisの鍵は待ち時間を減らすためのもの。最後は、DBの一意制約が二重の予約を防ぐ",
          ["api>db A-12 利用者2", "db>api 拒否"],
          { redis: down("停止"), db: "制約で拒否" },
        ),
      ],
    ],
    failure: [
      "決済の失敗",
      [
        step(
          "課金の直後に落ちる",
          "課金は済んだのに、結果を保存できていない",
          ["api>pay 課金", "pay>api 成功", "api!>db paid"],
          {
            api: down("停止"),
            pay: count(1, "課金済み"),
            seat: count(1, "reserved"),
            db: "予約 paying のまま",
          },
        ),
        step(
          "取り残された予約を探す",
          "15分を過ぎてもpayingの行を、ワーカーが拾う",
          ["sweeper>db 15分前のpaying", "db>sweeper 1件"],
          { sweeper: count(1, "1件を発見") },
        ),
        step("本当に課金されたかを聞く", "自分の記録ではなく、決済ゲートウェイに確かめる", [
          "sweeper>pay 予約番号の結果は？",
          "pay>sweeper 課金済み",
        ]),
        step(
          "最後まで進める",
          "課金された予約には、必ずチケットが1枚ある状態にする",
          ["sweeper>db paid と チケット", "db>seat sold"],
          { seat: count(1, "sold"), sweeper: "回収済み", u1: "チケット 1枚", db: "予約 paid" },
        ),
        step(
          "課金されていなければ席を戻す",
          "同じ仕組みで、もう一方の場合も片づける",
          ["sweeper>pay 結果は？", "pay>sweeper 未課金", "sweeper>db expired"],
          {
            seat: "available（未課金の場合）",
            u1: "予約なし（未課金の場合）",
            db: "予約 expired",
          },
        ),
      ],
    ],
  },
);

export const ch09: Chapter = {
  id: "09",
  title: "09 応用設計1: アップロード・リアルタイム通信・チケット予約",
  scenes: [image, chat, liveComment, ticket],
};
