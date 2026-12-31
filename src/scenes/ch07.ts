import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";
import { byCursor, byOffset } from "../sims/pages.ts";

const upload = scene(
  "07-upload",
  "ファイルをオブジェクトストレージにアップロードする",
  "ファイル本体がAPIを通らずストレージへ直接届く",
  {
    user: ["client", "利用者", 0, 0],
    api: ["server", "APIサーバー", 2, -1.1],
    db: ["db", "データベース", 4, -1.9],
    s3: ["storage", "S3", 4, 0.8],
    fn: ["worker", "Lambda", 5.8, 0.8],
  },
  {
    via: [
      "API経由",
      [
        step("ファイルをAPIに送る", "10MBの本体が、まずAPIサーバーに届く", ["user>api 10MB"], {
          api: count(10, "10MBを保持"),
          s3: "空",
        }),
        step("APIがS3へ送り直す", "同じ10MBが、もう一度ネットワークを流れる", ["api>s3 10MB"], {
          s3: count(10, "photo.jpg"),
        }),
        step(
          "重なると手一杯になる",
          "100MBが同時に100件来ると、受け止めるだけでサーバーの帯域とメモリが埋まる",
          ["user!>api 100MB ×100"],
          { api: count(12, "帯域とメモリが限界"), user: "待たされる" },
        ),
      ],
    ],
    direct: [
      "署名付きURL",
      [
        step(
          "送ってよいか尋ねる",
          "ファイル名とサイズだけを送る",
          ["user>api photo.jpg 10MB", "api>db uploading"],
          { db: "status: uploading", api: "数バイトだけ", s3: "空" },
        ),
        step(
          "期限付きのURLをもらう",
          "15分だけ使える、分割した部分ごとのURL",
          ["api>user URL 2つ"],
          {
            user: count(2, "5MB ×2に分割"),
          },
        ),
        step(
          "S3へ直接送る",
          "APIサーバーを通らない。失敗しても、その部分だけを送り直せる",
          [["user>s3 1つ目 0-5MB", "user>s3 2つ目 5-10MB"]],
          { s3: count(10, "2つの部分") },
        ),
        step(
          "1つにつなげる",
          "完成したことを確かめてから、completedにする",
          ["user>api 完了", "api>s3 結合", "s3>api 結合済み", "api>db completed"],
          { s3: count(10, "photo.jpg"), db: "status: completed" },
        ),
        step(
          "届いた後に中身を調べる",
          "途中では検査できないので、終わるまでは公開しない。縮小した画像もここで作る",
          [
            "s3>fn 作成の通知",
            "fn>s3 元の画像は？",
            "s3>fn 元の画像",
            "fn>s3 縮小した画像",
            "fn>db processed",
          ],
          { fn: "検査と縮小", db: "processed: true", s3: count(12, "元の画像と縮小版") },
        ),
      ],
    ],
  },
);

const delayQueue = scene(
  "07-delay-queue",
  "遅延キューを使って処理を遅らせる",
  "時刻になるまで見えず、時刻が来ると取り出せる",
  {
    user: ["client", "利用者", 0, 0],
    api: ["server", "APIサーバー", 1.5, 0],
    q: ["queue", "遅延キュー", 3.2, -1.4],
    zset: ["cache", "Redis\nソート済みセット", 3.2, 1.2],
    sch: ["control", "スケジューラー", 4.8, 1.2],
    worker: ["worker", "ワーカー", 5, -0.6],
    notify: ["server", "通知サービス", 6.6, -0.6],
  },
  {
    queue: [
      "キューの遅延",
      [
        step(
          "300秒後に、と頼む",
          "メッセージに待ち時間を付けて入れる",
          ["user>api 5分後に", "api>q 遅延 300秒"],
          {
            q: count(1, "見えない 残り300秒"),
          },
        ),
        step(
          "まだ取り出せない",
          "ワーカーが見に来ても、空に見える",
          ["worker>q あるか？", "q>worker なし"],
          {
            q: count(1, "見えない 残り120秒"),
          },
        ),
        step(
          "時刻が来ると見える",
          "普通のメッセージと同じように取り出せる",
          ["worker>q あるか？", "q>worker 通知"],
          {
            q: count(0, "空"),
            worker: "実行中",
          },
        ),
        step(
          "実行する",
          "手軽だが、遅らせられる長さに上限がある。Amazon SQSは15分まで",
          ["worker>notify 会議開始"],
          { notify: "送信済み", worker: "待機中" },
        ),
      ],
    ],
    zset: [
      "Redisのソート済みセット",
      [
        step(
          "実行する時刻を付けて登録する",
          "30分後の時刻を順位の値にする。上限はない",
          ["user>api 30分後に", "api>zset task_123"],
          { zset: count(1, "task_123 残り30分") },
        ),
        step(
          "10秒ごとに見に行く",
          "今の時刻より前のものだけを尋ねる。まだ空",
          ["sch>zset 今までの分は？", "zset>sch なし"],
          {
            sch: "10秒間隔",
          },
        ),
        step(
          "時刻が来たら見つかる",
          "見に行く間隔のぶん、最大10秒遅れる",
          ["sch>zset 今までの分は？", "zset>sch task_123"],
          {
            zset: count(1, "task_123 時刻到来"),
          },
        ),
        step(
          "消せた1台だけが進む",
          "スケジューラーが2台あっても、削除に成功した側だけが依頼を出す",
          ["sch>zset 削除", "zset>sch 削除できた", "sch>worker 実行依頼"],
          { zset: count(0, "空"), worker: "実行中" },
        ),
        step(
          "実行する",
          "消した直後に落ちると失われる。困る用途では、終わってから消す",
          ["worker>notify 会議開始"],
          { notify: "送信済み", worker: "待機中" },
        ),
      ],
    ],
  },
);

const ROWS = [9, 8, 7, 6, 5, 4];
const GROWN = [10, ...ROWS];
const first = byOffset(ROWS, 0, 2);
const offset2 = byOffset(GROWN, 2, 2);
const cursor2 = byCursor(GROWN, first.rows.at(-1), 2);
const ids = (rows: number[]) => rows.join(" ");

const pagination = scene(
  "07-pagination",
  "ページネーションを設計する",
  "読み飛ばす行の数と、途中で行が増えたときの重複が変わる",
  {
    client: ["client", "クライアント", 0, 0],
    api: ["server", "APIサーバー", 1.8, 0],
    db: ["db", "データベース", 3.6, 0],
    rows: ["data", "投稿（新しい順）", 5.4, 0],
  },
  {
    offset: [
      "オフセット",
      [
        step(
          "1ページ目を読む",
          "2件ずつ表示する。先頭から2行を読む",
          ["client>api page=1", "api>db OFFSET 0", "db>api 2行", "api>client 1ページ目"],
          {
            rows: count(6, ids(ROWS)),
            db: count(first.read, `読んだ行 ${first.read}`),
            client: ids(first.rows),
          },
        ),
        step("見ている間に投稿が増える", "先頭に10番が入り、全体が1つずつ後ろへずれる", [], {
          rows: count(7, ids(GROWN)),
        }),
        step(
          "2ページ目は飛ばして読む",
          `先頭の2行は読んで捨てる。合わせて${offset2.read}行を読む`,
          ["client>api page=2", "api>db OFFSET 2"],
          { db: count(offset2.read, `読んだ行 ${offset2.read}`) },
        ),
        step(
          "8番がまた出る",
          "ずれた分だけ、前のページと重なる",
          ["db>api 2行", "api>client 2ページ目"],
          {
            client: `${ids(offset2.rows)}\n8番が重複`,
          },
        ),
        step(
          "深いページほど遅い",
          "10万件目からの20件は、10万行を読んで捨ててから返す",
          ["client>api 深いページ", "api>db OFFSET 100000"],
          { db: count(12, "10万行を捨てる") },
        ),
      ],
    ],
    cursor: [
      "カーソル",
      [
        step(
          "1ページ目を読む",
          "続きを読むための目印として、最後の行の番号も返す",
          ["client>api 最初の2件", "api>db LIMIT 2", "db>api 2行", "api>client 1ページ目"],
          {
            rows: count(6, ids(ROWS)),
            db: count(first.read, `読んだ行 ${first.read}`),
            client: `${ids(first.rows)}\n目印 ${first.rows.at(-1)}`,
          },
        ),
        step("見ている間に投稿が増える", "先頭に10番が入る", [], { rows: count(7, ids(GROWN)) }),
        step(
          "目印の続きから読む",
          `8より小さい番号、という条件で探す。読むのは${cursor2.read}行だけ`,
          ["client>api cursor=8", "api>db id < 8"],
          { db: count(cursor2.read, `読んだ行 ${cursor2.read}`) },
        ),
        step(
          "重なりも抜けもない",
          "何ページ目でも速さは同じ。ただし、5ページ目へ直接飛ぶことはできない",
          ["db>api 2行", "api>client 2ページ目"],
          { client: `${ids(cursor2.rows)}\n目印 ${cursor2.rows.at(-1)}` },
        ),
      ],
    ],
  },
);

const searchScene = scene(
  "07-search",
  "全文検索を導入する",
  "文書が単語に分かれ、転置インデックスに載る",
  {
    db: ["db", "商品DB", 0, -1.2],
    indexer: ["worker", "インデクサー", 1.8, -1.2],
    es: ["storage", "Elasticsearch", 3.8, 0],
    api: ["server", "APIサーバー", 1.8, 1.2],
    user: ["client", "利用者", 0, 1.2],
  },
  {
    index: [
      "索引の更新",
      [
        step("商品が追加される", "DBの変更がインデクサーに伝わる", ["db>indexer 商品123"], {
          db: count(1, "iPhone 15 Pro"),
          es: "空",
        }),
        step("文書を送る", "検索エンジンに書くのは、インデクサーだけ", ["indexer>es 文書123"], {
          es: count(1, "iPhone 15 Pro"),
        }),
        step("単語に分ける", "1つの文章が、3つの単語になる", [], {
          es: count(3, "iPhone / 15 / Pro"),
        }),
        step(
          "単語から文書を引けるようにする",
          "どの単語がどの文書にあるかの表を作る。これを転置インデックスと呼ぶ",
          ["es>indexer 完了"],
          { es: count(3, "iPhone → 123\n15 → 123\nPro → 123") },
        ),
      ],
    ],
    query: [
      "検索",
      [
        step("言葉で探す", "表記が商品名と違っている", ["user>api アイフォン 15", "api>es 検索"], {
          es: count(3, "iPhone → 123\n15 → 123\nPro → 123"),
          db: count(1, "iPhone 15 Pro"),
        }),
        step("検索語も分けて広げる", "同義語の辞書で、アイフォンをiPhoneに読み替える", [], {
          es: count(2, "iPhone / 15"),
        }),
        step(
          "表を引いて点を付ける",
          "2つの単語が当たった文書123が上位に来る",
          ["es>api 123 8.5点"],
          {
            api: count(1, "文書123"),
          },
        ),
        step(
          "詳しい情報はDBから取る",
          "在庫などは本体のDBが正しい。検索エンジンは、いつでも作り直せる写しとして扱う",
          ["api>db id = 123", "db>api 在庫"],
        ),
        step("合わせて返す", "当たった部分を強調して見せる", ["api>user 検索結果"], {
          user: "iPhone 15 Pro",
        }),
      ],
    ],
  },
);

const auth = scene(
  "07-auth",
  "ユーザーを認証・認可する",
  "コードがトークンに換わり、期限が切れると拒否される",
  {
    user: ["client", "利用者", 0, 0],
    client: ["server", "クライアントアプリ", 1.8, 0],
    authz: ["gateway", "認証サーバー", 3.8, -1.4],
    api: ["server", "APIサーバー", 3.8, 1.2],
    redis: ["cache", "Redis（失効一覧）", 5.6, 0.2],
    db: ["db", "データベース", 5.6, 2],
  },
  {
    jwt: [
      "JWT",
      [
        step(
          "ログインしてトークンをもらう",
          "署名の付いたJWTが返る。中身は誰でも読めるので、秘密は入れない",
          ["client>authz IDとパスワード", "authz>client JWT"],
          { client: "JWT 残り15分" },
        ),
        step("トークンを付けて頼む", "サーバーはログイン状態を覚えていない", [
          "user>client プロフィール",
          "client>api Bearer JWT",
        ]),
        step(
          "その場で確かめる",
          "署名、期限の順に見て、最後に失効の一覧にないかを調べる",
          ["api>redis 失効している？", "redis>api なし"],
          { api: "署名OK 期限OK", redis: "一覧になし" },
        ),
        step(
          "通ってからデータを読む",
          "3つの確認が済むまで、DBには進まない",
          ["api>db id = 123", "db>api 利用者123", "api>client プロフィール"],
          { client: "表示済み" },
        ),
      ],
    ],
    code: [
      "認可コード",
      [
        step(
          "認証サーバーへ案内する",
          "パスワードは認証サーバーに直接入力する。アプリには渡さない",
          ["user>client ログイン", "client>authz 認可リクエスト"],
          { authz: "本人を確認" },
        ),
        step(
          "短い命のコードが返る",
          "戻り先は、事前に登録したURLと完全に一致した場合だけ使う",
          ["authz>client 認可コード"],
          { client: "認可コード" },
        ),
        step(
          "コードをトークンに換える",
          "PKCEの検証値も送る。コードだけを盗んでも、トークンには換えられない",
          ["client>authz コードと検証値", "authz>client アクセストークン"],
          { client: "アクセストークン", authz: "コードは使用済み" },
        ),
        step(
          "トークンで使う",
          "許された範囲の機能だけを呼べる",
          ["client>api Bearer トークン", "api>client データ"],
          {
            api: "範囲を確認",
          },
        ),
      ],
    ],
    expired: [
      "期限切れ",
      [
        step(
          "期限の切れたトークンで頼む",
          "短い期限にしておくと、盗まれても長くは使えない",
          ["client>api Bearer JWT"],
          { client: "JWT 期限切れ", api: "期限NG" },
        ),
        step("拒否される", "DBには届かない", ["api>client 401"], { db: "届かない" }),
        step(
          "新しいトークンをもらう",
          "Cookieに入れたリフレッシュトークンを使う。利用者は再ログインしなくてよい",
          ["client>authz refresh", "authz>client 新しいJWT"],
          { client: "JWT 残り15分" },
        ),
        step(
          "やり直すと通る",
          "同じ要求を送り直す",
          ["client>api Bearer 新しいJWT", "api>client データ"],
          {
            api: "期限OK",
          },
        ),
        step(
          "ログアウトはすぐに効かせる",
          "期限の前でも使えないように、トークンのIDを失効の一覧に載せる",
          ["client>authz ログアウト", "authz>redis 失効"],
          { redis: count(1, "失効 1件"), client: "トークンなし" },
        ),
      ],
    ],
  },
);

const tenant = scene(
  "07-tenant",
  "SaaSのマルチテナントを設計する",
  "データを分ける位置が行からDBに変わる",
  {
    ua: ["client", "テナントA", 0, -1.2],
    ub: ["client", "テナントB", 0, 1.2],
    app: ["server", "アプリケーション", 1.8, 0],
    shared: ["db", "共有DB", 4, -1.8],
    router: ["gateway", "テナントルーター", 3.4, 0.8],
    dba: ["db", "A専用DB", 5.2, 0],
    dbb: ["db", "B専用DB", 5.2, 1.8],
  },
  {
    shared: [
      "共有DB",
      [
        step(
          "同じ表に全員の行がある",
          "tenant_idの列で見分ける。費用が最も安い",
          [["ua>app 注文の一覧", "ub>app 注文の一覧"]],
          {
            shared: count(5, "Aの3行 Bの2行"),
            dba: down("なし"),
            dbb: down("なし"),
            router: down("なし"),
          },
        ),
        step(
          "トークンからテナントを決める",
          "リクエストの値は書き換えられるので使わない。接続にテナントAを設定する",
          ["app>shared tenant = A"],
          { app: "Aとして接続" },
        ),
        step(
          "条件を書き忘れても守られる",
          "DBの行レベルセキュリティが、tenant_id = A の条件を必ず足す",
          ["app>shared SELECT（条件なし）", "shared>app Aの3行"],
          { shared: count(3, "見えるのは\nAの3行だけ") },
        ),
        step(
          "Aの行だけが返る",
          "ほかのテナントの行は、アプリケーションに届かない",
          ["app>ua 3行"],
          {
            ua: count(3, "自分の3行"),
          },
        ),
      ],
    ],
    separate: [
      "テナント別DB",
      [
        step(
          "テナントごとにDBがある",
          "規制で物理的な分離が求められる場合や、大口の顧客に向く",
          ["ua>app 商品を登録"],
          {
            dba: count(3, "Aの3行"),
            dbb: count(2, "Bの2行"),
            shared: down("使わない"),
            app: "トークンはA",
          },
        ),
        step(
          "つなぐ先を引く",
          "ルーターが、テナントからDBの接続先を調べる",
          ["app>router tenant A"],
          {
            router: "A → A専用DB",
          },
        ),
        step("AのDBに書く", "BのDBには、つながりもしない", ["router>dba INSERT"], {
          dba: count(4, "Aの4行"),
        }),
        step(
          "別のテナントを名乗ると断る",
          "トークンはAなのに、Bのデータを求めている",
          ["ua>app tenant B の注文", "app>ua 403"],
          { ua: "403", app: "不一致を検知" },
        ),
        step(
          "数だけ費用がかかる",
          "1000社あれば1000個のDBを運用する。大口だけを分ける構成が多い",
          ["ub>app 注文の一覧", "app>router tenant B", "router>dbb SELECT"],
          { router: "B → B専用DB" },
        ),
      ],
    ],
  },
);

const security = scene(
  "07-security",
  "セキュリティ設計（暗号化、TLS/SSL）",
  "区間と保存先ごとに、平文か暗号文かが変わる",
  {
    client: ["client", "クライアント", 0, 0],
    lb: ["lb", "ロードバランサー", 1.8, 0],
    app: ["server", "アプリケーション", 3.6, 0],
    kms: ["control", "KMS（鍵管理）", 4.6, -1.6],
    db: ["db", "データベース", 5.4, 0.6],
    thief: ["client", "盗聴者", 1.8, 1.9],
  },
  {
    transit: [
      "通信の暗号化",
      [
        step(
          "鍵の材料を交換する",
          "TLS 1.3では、最初の1往復で済む",
          ["client>lb Client Hello", "lb>client 材料と、暗号化した証明書"],
          { client: "鍵を計算", lb: "鍵を計算" },
        ),
        step("相手が本物かを確かめる", "証明書の署名を確かめてから使う", ["client>lb Finished"], {
          client: "証明書OK",
        }),
        step(
          "暗号文で送る",
          "途中で盗み見ても、中身は読めない",
          [["client>lb x8Fq...", "client>thief x8Fq..."]],
          {
            thief: "読めない",
            lb: "平文に戻す",
          },
        ),
        step(
          "その先をどうするか決める",
          "ここで終端すると、背後は平文になる。規制がある場合などは、もう一度暗号化する",
          ["lb>app 再び暗号化"],
          { app: "平文に戻す" },
        ),
      ],
    ],
    rest: [
      "保存時の暗号化",
      [
        step("番号を受け取る", "アプリケーションの中では平文", ["client>lb 番号", "lb>app 番号"], {
          app: "123-45-6789",
        }),
        step(
          "鍵をもらう",
          "平文の鍵と、暗号化した鍵の組が返る",
          ["app>kms 鍵を作って", "kms>app 鍵の組"],
          {
            app: "123-45-6789\n平文の鍵",
          },
        ),
        step(
          "暗号化してから保存する",
          "DBに届くのは、暗号文と、暗号化した鍵だけ。検索や並べ替えはできなくなる",
          ["app>db 暗号文と鍵"],
          { db: count(2, "x8Fq... と\n暗号化した鍵"), app: "平文の鍵を破棄" },
        ),
        step("DBを盗んでも読めない", "鍵を開けられるのはKMSだけ", ["db>thief x8Fq..."], {
          thief: "読めない",
        }),
        step(
          "使うときだけ戻す",
          "KMSに鍵を開けてもらい、画面には末尾だけを見せる",
          [
            "db>app 暗号文と鍵",
            "app>kms 鍵を開けて",
            "kms>app 平文の鍵",
            "app>lb ***-**-6789",
            "lb>client ***-**-6789",
          ],
          { client: "***-**-6789" },
        ),
      ],
    ],
  },
);

export const ch07: Chapter = {
  id: "07",
  title: "07 アプリケーション設計パターン",
  scenes: [upload, delayQueue, pagination, searchScene, auth, tenant, security],
};
