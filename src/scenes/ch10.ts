import { count, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";

const sns = scene(
  "10-sns",
  "SNSプラットフォームの設計",
  "投稿がフォロワーのタイムラインに複製される",
  {
    user: ["client", "投稿者", 0, 0],
    api: ["server", "ツイートAPI", 1, 0],
    db: ["db", "Cassandra", 2, 1.2],
    kafka: ["queue", "Kafka", 2, -0.6],
    fanout: ["worker", "Fanoutサービス", 3, -0.6],
    graph: ["db", "Neo4j（フォロー関係）", 3, -2],
    tl1: ["cache", "Aのタイムライン", 4.2, -1.8],
    tl2: ["cache", "Bのタイムライン", 4.2, -0.4],
    celeb: ["cache", "セレブリティ一覧", 4.2, 1],
    tlapi: ["server", "タイムラインAPI", 5.4, 0.4],
    reader: ["client", "フォロワーA", 6.6, 0.4],
  },
  {
    write: [
      "書き込み時に配る",
      [
        step("投稿する", "投稿者がツイートをAPIに送る", ["user>api POST /tweets"]),
        step(
          "同じツイートを2つの形で書く",
          "Snowflake IDを付け、本文取得用のtweetsと、利用者ごとに並べたtweets_by_userの両方に書く",
          ["api>db INSERT ×2"],
          { api: "tweet_idを生成", db: count(2, "tweets\ntweets_by_user") },
        ),
        step(
          "投稿の発生を伝える",
          "本文の保存が済んでからKafkaへ発行する。タイムラインに載るIDには必ず本文の行がある。投稿した本人のタイムラインには、配信を待たずにAPIが直接入れる（図では省略）",
          ["api>kafka tweet_id"],
          { kafka: count(1, "new_tweets 1件") },
        ),
        step(
          "フォロワーを調べる",
          "Fanoutサービスがイベントを受け取り、フォロワーの一覧を引く",
          ["kafka>fanout tweet_id", "fanout>graph フォロワーは？", "graph>fanout AとB"],
          { kafka: count(0, "空") },
        ),
        step(
          "全員のタイムラインへ複製する",
          "フォロワーが1万人未満なら、全員のタイムラインの先頭にツイートIDを入れ、800件で打ち切る",
          [["fanout>tl1 LPUSH", "fanout>tl2 LPUSH"]],
          { tl1: count(1, "tweet_id"), tl2: count(1, "tweet_id") },
        ),
        step(
          "読み取りは自分のリストを読むだけ",
          "閲覧は投稿の10倍あるので、書き込みを重くしてでも読み取りを速くする",
          ["reader>tlapi GET /timeline", "tlapi>tl1 LRANGE 0 19", "tl1>tlapi ID 20件"],
        ),
        step(
          "本文を付けて返す",
          "ツイートIDから本文を引き、タイムラインとして返す",
          ["tlapi>db 本文は？", "db>tlapi 本文", "tlapi>reader 20件"],
          { reader: "投稿が見える" },
        ),
      ],
    ],
    read: [
      "読み取り時に集める",
      [
        step(
          "フォロワーの多い利用者が投稿する",
          "フォロワー1000万人の投稿を全員に複製すると、1件で1000万回の書き込みになる",
          ["user>api POST /tweets", "api>db INSERT ×2"],
          { db: count(2, "tweets\ntweets_by_user") },
        ),
        step(
          "複製しないと決める",
          "フォロワーが1万人以上なので、読み取り時に集める方式へ切り替える",
          ["api>kafka tweet_id", "kafka>fanout tweet_id"],
          { fanout: "1万人以上と判定" },
        ),
        step(
          "一覧に載せるだけで終える",
          "書き込みは1回だけ。フォロワーのタイムラインは変わらない",
          ["fanout>celeb SADD user_id"],
          { celeb: count(1, "投稿者のID"), tl1: "変化なし", tl2: "変化なし" },
        ),
        step(
          "読むときに2つの経路から集める",
          "自分のタイムラインと、フォロー中のセレブリティの一覧を同時に取りに行く",
          [
            "reader>tlapi GET /timeline",
            ["tlapi>tl1 LRANGE 0 19", "tlapi>celeb フォロー中は？"],
            ["tl1>tlapi IDの列", "celeb>tlapi 投稿者のID"],
          ],
        ),
        step(
          "セレブリティの新しい投稿を引く",
          "tweets_by_userから、直近24時間の投稿を最大20件引く",
          ["tlapi>db 直近24時間は？", "db>tlapi 最新の投稿"],
          { tlapi: count(2, "2つの列を持つ") },
        ),
        step(
          "時刻順に混ぜて返す",
          "2つの列を新しい順に並べ直す。取得の経路が2つになるぶん、実装は複雑になる",
          ["tlapi>reader 20件"],
          { tlapi: count(1, "1つに統合"), reader: "投稿が見える" },
        ),
      ],
    ],
  },
);

const search = scene(
  "10-sns-search",
  "SNSリアルタイム検索の設計",
  "投稿が各シャードの索引に載り、検索結果が1つにまとまる",
  {
    kafka: ["queue", "Kafka（投稿）", 0, -1.2],
    indexer: ["worker", "インデクサー", 1.4, -1.8],
    flink: ["worker", "Flink", 1.4, -0.4],
    es1: ["db", "シャード1", 3, -2],
    es2: ["db", "シャード2", 3, -1],
    es3: ["db", "シャード3", 3, 0],
    trend: ["cache", "Redis トレンド", 3, 1.4],
    cache: ["cache", "Redis キャッシュ", 4.4, 1.4],
    api: ["server", "検索API", 4.6, -0.2],
    user: ["client", "利用者", 6, -0.2],
  },
  {
    index: [
      "索引の更新",
      [
        step(
          "投稿が流れてくる",
          "新しいツイートが毎秒5000件届く",
          ["kafka>indexer 地震です #速報"],
          {
            kafka: count(3, "投稿の列"),
          },
        ),
        step(
          "検索できる形に分ける",
          "本文を単語に分け、不要な語を除き、ハッシュタグを別の項目として取り出す",
          [],
          { indexer: count(2, "地震\n#速報") },
        ),
        step(
          "担当のシャードに書く",
          "文書のIDにtweet_idを使う。同じツイートがもう一度届いても上書きになり、1件のまま増えない",
          ["indexer>es2 文書"],
          { es2: count(1, "地震 → 1件") },
        ),
        step(
          "次の投稿は別のシャードへ",
          "約6TBの索引を1台に置かず、シャードに分けて持つ",
          [["indexer>es1 文書", "indexer>es3 文書"]],
          { es1: count(1, "地震 → 1件"), es3: count(1, "地震 → 1件") },
        ),
      ],
    ],
    query: [
      "検索",
      [
        step(
          "検索する",
          "検索APIはまずキャッシュを見る。30秒以内に同じ検索はない",
          ["user>api q=地震", "api>cache 地震は？", "cache>api なし"],
          { cache: "空", es1: count(1, "1件"), es2: count(1, "1件"), es3: count(1, "1件") },
        ),
        step("全シャードに聞く", "どのシャードにも該当の投稿がありうるので、すべてに問い合わせる", [
          ["api>es1 地震", "api>es2 地震", "api>es3 地震"],
        ]),
        step(
          "結果を1つにまとめる",
          "各シャードの結果を新しい順に並べ、上位20件にする",
          [["es1>api 1件", "es2>api 1件", "es3>api 1件"]],
          { api: count(3, "3件を時刻順に") },
        ),
        step(
          "30秒だけ覚えて返す",
          "上位1%の検索が全体の3割を占めるので、短い時間の保存でも役に立つ",
          ["api>cache SETEX 30", "api>user 検索結果"],
          { cache: count(1, "地震 残り30秒") },
        ),
        step("同じ検索はシャードに届かない", "2回目はキャッシュから返る", [
          "user>api q=地震",
          "api>cache 地震は？",
          "cache>api 保存した結果",
          "api>user 検索結果",
        ]),
      ],
    ],
    trend: [
      "トレンド",
      [
        step("投稿を集計へ流す", "索引とは別に、同じ投稿をFlinkにも流す", ["kafka>flink 投稿"], {
          kafka: count(3, "投稿の列"),
        }),
        step("5分ごとに数える", "5分の窓に区切り、ハッシュタグごとの件数を出す", [], {
          flink: count(3, "#紅白歌合戦 3件"),
        }),
        step(
          "順位表に足す",
          "窓ごとのキーに件数を足す。ソート済みセットなので、並べ替えずに上位を引ける",
          ["flink>trend ZINCRBY 3"],
          { trend: count(3, "1位 #紅白歌合戦"), flink: count(0, "次の窓へ") },
        ),
        step("上位10件を読む", "直近の1時間の窓から上位10件を取る", [
          "user>api GET /trends",
          "api>trend 上位10件は？",
          "trend>api 上位10件",
        ]),
        step(
          "代表の投稿を付けて返す",
          "各ハッシュタグの代表の投稿を検索エンジンから取って返す",
          ["api>es1 代表は？", "es1>api 代表の投稿", "api>user トレンド一覧"],
          { user: "1位 #紅白歌合戦" },
        ),
      ],
    ],
  },
);

const sync = scene(
  "10-file-sync",
  "ファイル同期サービスの設計",
  "変わった部分だけが送られ、ほかの端末に反映される",
  {
    desktop: ["client", "デスクトップ", 0, -0.6],
    api: ["server", "同期API", 1.6, -0.6],
    diff: ["worker", "差分検出", 3, -1.8],
    s3: ["storage", "S3（チャンク）", 4.4, -0.8],
    meta: ["db", "メタデータDB", 2.6, 1.2],
    redis: ["cache", "Redis", 4, 0.9],
    notify: ["server", "通知サービス", 5.4, 1.2],
    mobile: ["client", "モバイル", 6.6, -0.2],
  },
  {
    diff: [
      "差分の同期",
      [
        step(
          "ファイルを4MBごとに分ける",
          "document.pdfの変更を検知し、3つのチャンクに分けてハッシュを計算する",
          [],
          { desktop: count(3, "hash1 hash2 hash3"), s3: count(1, "hash1"), mobile: "古い版を表示" },
        ),
        step("ハッシュだけを送る", "ファイル本体はまだ送らず、どのチャンクが足りないかを尋ねる", [
          "desktop>api ハッシュ3つ",
          "api>diff CheckChunks",
          "diff>s3 HEAD",
        ]),
        step(
          "足りないチャンクが分かる",
          "hash1は保存済みなので、hash2とhash3の署名付きURLだけが返る",
          ["s3>diff hash1だけある", "diff>api 不足 hash2 hash3", "api>desktop URL 2つ"],
          { diff: "hash1は既存" },
        ),
        step(
          "足りない分だけを送る",
          "APIを通さず、S3へ直接アップロードする",
          ["desktop>s3 chunk2 chunk3"],
          { s3: count(3, "hash1 hash2 hash3") },
        ),
        step(
          "バージョンを確定する",
          "チャンクがそろってから確定する。先に確定すると、別の端末がまだないチャンクを取りに行ってしまう",
          ["desktop>api commit（元は1）", "api>meta version 2"],
          { meta: count(2, "current_version = 2") },
        ),
        step(
          "変更を知らせる",
          "最新の状態をRedisに置き、接続中の端末へ通知する",
          ["api>redis PUBLISH", "redis>notify 変更あり", "notify>mobile 変更あり"],
          { redis: "version 2" },
        ),
        step(
          "ほかの端末が取り込む",
          "モバイルがチャンクを取り、ハッシュを検証して1つのファイルに戻す",
          ["mobile>api URLは？", "api>mobile URL", "mobile>s3 ダウンロード", "s3>mobile チャンク"],
          { mobile: count(3, "version 2を復元") },
        ),
      ],
    ],
    conflict: [
      "同時編集の衝突",
      [
        step("両方の端末が同じ版を持つ", "デスクトップもモバイルもversion 1から編集を始める", [], {
          desktop: "version 1",
          mobile: "version 1",
          meta: count(1, "version 1"),
        }),
        step(
          "デスクトップが先に確定する",
          "version 1を元にした変更がversion 2になる",
          ["desktop>api commit（元は1）", "api>meta version 2"],
          { meta: count(2, "version 2"), desktop: "version 2" },
        ),
        step(
          "モバイルも確定しようとする",
          "モバイルの変更もversion 1が元なので、今の最新と食い違う",
          ["mobile>api commit（元は1）", "api>meta 今の版は？", "meta>api version 2"],
          { api: "衝突を検知" },
        ),
        step(
          "両方を残す",
          "任意の形式のファイルは正しく混ぜる方法がないため、自動ではまとめない",
          ["api>meta 衝突した版も保存"],
          { meta: count(3, "version 2\n+ 衝突した版") },
        ),
        step(
          "利用者が選ぶ",
          "2つの版を見せ、どちらを使うかは利用者が決める",
          ["api>mobile 2つの版"],
          { mobile: count(2, "どちらを使う？") },
        ),
      ],
    ],
  },
);

export const ch10: Chapter = {
  id: "10",
  title: "10 応用設計2: SNS・リアルタイム検索・ファイル同期",
  scenes: [sns, search, sync],
};
