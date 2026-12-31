import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter, Step } from "../core/types.ts";
import { type Policy, runCache } from "../sims/eviction.ts";

const latency = scene(
  "03-latency",
  "ネットワークレイテンシを改善する",
  "接続先が近くなり、往復の距離が縮む",
  {
    jp: ["client", "日本の利用者", 0, -1.8],
    us: ["client", "米国の利用者", 0, 0],
    eu: ["client", "欧州の利用者", 0, 1.8],
    dns: ["control", "DNS", 1.4, -0.9],
    rjp: ["server", "日本リージョン", 3.4, -1.8],
    rus: ["server", "米国リージョン", 3.4, 0],
    reu: ["server", "欧州リージョン", 3.4, 1.8],
    dbjp: ["db", "日本のDB", 5, -1.8],
    dbus: ["db", "米国のDB", 5, 0],
    dbeu: ["db", "欧州のDB", 5, 1.8],
  },
  {
    single: [
      "1拠点",
      [
        step(
          "全員が日本へつなぐ",
          "サーバーは日本だけにある",
          [["jp>rjp 近い", "us>rjp 遠い", "eu>rjp 遠い"]],
          { rus: down("なし"), reu: down("なし"), dbus: down("なし"), dbeu: down("なし") },
        ),
        step("処理の時間は同じ", "リージョンの中でDBを読むのにかかる時間は、誰でも変わらない", [
          "rjp>dbjp クエリ",
          "dbjp>rjp 行",
        ]),
        step(
          "差が付くのは距離",
          "光の速さが下限になる。東京とロンドンの往復は、最短でも約100ミリ秒かかる",
          [["rjp>jp すぐ届く", "rjp?>us 移動中", "rjp?>eu 移動中"]],
          { jp: "表示済み", us: "待っている", eu: "待っている" },
        ),
      ],
    ],
    multi: [
      "複数リージョン",
      [
        step("最寄りを尋ねる", "GeoDNSが、近いリージョンの宛先を答える", [
          ["jp>dns どこ？", "us>dns どこ？", "eu>dns どこ？"],
          ["dns>jp 日本", "dns>us 米国", "dns>eu 欧州"],
        ]),
        step(
          "それぞれ近くへつなぐ",
          "判断に使うのは、多くの場合、利用者ではなくDNSリゾルバの位置",
          [["jp>rjp 近い", "us>rus 近い", "eu>reu 近い"]],
        ),
        step("リージョンの中で終える", "読み取りは、海を越えずに自分の地域のDBで済む", [
          ["rjp>dbjp クエリ", "rus>dbus クエリ", "reu>dbeu クエリ"],
          ["dbjp>rjp 行", "dbus>rus 行", "dbeu>reu 行"],
        ]),
        step(
          "全員にすぐ返る",
          "往復の距離が縮んだぶん、待ち時間が減る",
          [["rjp>jp 応答", "rus>us 応答", "reu>eu 応答"]],
          { jp: "表示済み", us: "表示済み", eu: "表示済み" },
        ),
        step(
          "裏で中身をそろえる",
          "DBどうしは複製で合わせる。各地で書き込みを受けるなら、更新の衝突を解決する仕組みが要る",
          ["dbjp>dbus 複製", "dbus>dbeu 複製"],
        ),
      ],
    ],
  },
);

const cacheLayers = scene(
  "03-cache-layers",
  "キャッシュでパフォーマンスを向上させる",
  "奥の層まで行った結果が手前の層に残る",
  {
    client: ["client", "クライアント", 0, 0],
    cdn: ["edge", "CDN", 1.5, 0],
    app: ["server", "アプリケーション", 3, 0],
    redis: ["cache", "Redis", 4.6, -1.1],
    db: ["db", "データベース", 4.6, 1.1],
  },
  {
    miss: [
      "全層ミス",
      [
        step("CDNにない", "一番手前の層から順に探す", ["client>cdn 商品123", "cdn>app 転送"], {
          cdn: "空",
          redis: "空",
          db: count(1, "商品123"),
        }),
        step("Redisにもない", "2つ目の層も空振り", ["app>redis GET", "redis>app なし"], {
          app: "キャッシュミス",
        }),
        step("データベースまで行く", "最も奥の、最も遅い層で見つかる", [
          "app>db SELECT",
          "db>app 行",
        ]),
        step(
          "帰り道で残していく",
          "Redisには5分、CDNには1時間の期限を付けて置く",
          ["app>redis SET", "app>cdn 応答"],
          { redis: count(1, "商品123 残り5分"), cdn: count(1, "商品123 残り1時間") },
        ),
        step("利用者に届く", "次に読む人は、もっと手前の層で済む", ["cdn>client 商品123"], {
          client: "表示済み",
        }),
      ],
    ],
    hit: [
      "途中の層でヒット",
      [
        step(
          "別の地域の利用者が読む",
          "この地域のCDNにはまだないが、Redisには残っている",
          ["client>cdn 商品123", "cdn>app 転送"],
          { cdn: "空", redis: count(1, "商品123"), db: count(1, "商品123") },
        ),
        step(
          "Redisで見つかる",
          "データベースには問い合わせない",
          ["app>redis GET", "redis>app 商品123"],
          { app: "キャッシュヒット" },
        ),
        step(
          "CDNにも残す",
          "この地域でも、次からはCDNが答える",
          ["app>cdn 応答", "cdn>client 商品123"],
          { cdn: count(1, "商品123"), client: "表示済み" },
        ),
        step(
          "商品を更新する",
          "先にDBを更新し、そのあとでRedisとCDNの値を消す。逆の順だと、古い値がまた入ることがある",
          ["app>db UPDATE", "app>redis DEL", "app>cdn パージ"],
          { db: count(1, "商品123（新）"), redis: count(0, "空"), cdn: count(0, "空") },
        ),
      ],
    ],
  },
);

const POLICY_KEYS = ["A", "A", "A", "B", "C", "D"];

function evictionSteps(policy: Policy, reason: string): Step[] {
  const runs = runCache(3, policy, POLICY_KEYS);
  const show = (kept: string[]) => count(kept.length, kept.join(" "));
  const last = runs.at(-1)!;
  return [
    step("Aを3回読む", "容量は3個。Aだけがよく読まれている", ["app>cache A ×3"], {
      cache: show(runs[2]!.kept),
      db: "全データ",
    }),
    step("BとCを1回ずつ読む", "空きがあるうちは、何も捨てない", ["app>cache B C"], {
      cache: show(runs[4]!.kept),
    }),
    step("Dを入れたいが満杯", "どれか1つを捨てないと入らない", ["app?>cache D"], {
      cache: count(3, `${runs[4]!.kept.join(" ")}（満杯）`),
    }),
    step(`${last.evicted}を捨てる`, reason, ["app>cache D"], {
      cache: show(last.kept),
    }),
  ];
}

const cachePolicy = scene(
  "03-cache-policy",
  "キャッシュ戦略と排出ポリシー",
  "DBへ書く時点と、満杯のときに消えるキーが変わる",
  {
    app: ["server", "アプリケーション", 0, 0],
    cache: ["cache", "キャッシュ", 2, -0.8],
    db: ["db", "データベース", 4, 0.4],
  },
  {
    through: [
      "Write-Through",
      [
        step("キャッシュに書く", "まだ完了は返さない", ["app>cache 太郎"], {
          cache: count(1, "太郎"),
          db: "次郎",
        }),
        step("続けてDBにも書く", "同じ書き込みの中で、両方を更新する", ["cache>db 太郎"], {
          db: count(1, "太郎"),
        }),
        step(
          "両方が終わってから完了",
          "古い値が見える時間はないが、書き込みはDBの速さになる",
          ["db>cache 成功", "cache>app 完了"],
          { app: "完了" },
        ),
      ],
    ],
    back: [
      "Write-Back",
      [
        step(
          "キャッシュに書いてすぐ完了",
          "未反映の印（dirtyフラグ）を付けて、待たせずに返す",
          ["app>cache 1000", "cache>app 完了"],
          { cache: count(1, "1000 dirty"), db: "990", app: "完了" },
        ),
        step(
          "しばらくは食い違う",
          "この間にキャッシュが落ちると、更新が失われる。閲覧数のような値に限って使う",
          ["cache?>db 1000"],
        ),
        step("数秒後にDBへ書く", "裏側でまとめて反映する", ["cache>db 1000"], {
          db: count(1, "1000"),
        }),
        step(
          "成功してから印を外す",
          "先に外すと、失敗したときに一致したように見えてしまう",
          ["db>cache 成功"],
          { cache: count(1, "1000") },
        ),
      ],
    ],
    aside: [
      "Cache-Aside",
      [
        step(
          "まずキャッシュを見る",
          "読まれるまで、キャッシュには何もない",
          ["app>cache 商品456", "cache>app なし"],
          {
            cache: "空",
            db: count(1, "商品456"),
          },
        ),
        step("自分でDBから読む", "読みに行くのは、キャッシュではなくアプリケーション", [
          "app>db SELECT",
          "db>app 商品456",
        ]),
        step("自分でキャッシュに置く", "300秒の期限を付ける", ["app>cache SET 300秒"], {
          cache: count(1, "商品456"),
        }),
        step(
          "書き込みはDBが先",
          "DBを更新してからキャッシュを消す。次の読み取りで新しい値が入る",
          ["app>db UPDATE", "app>cache DEL"],
          { db: count(1, "商品456（新）"), cache: count(0, "空") },
        ),
      ],
    ],
    lru: [
      "LRU",
      evictionSteps(
        "lru",
        "最後に読まれたのが最も古いキーを捨てる。3回読まれたAでも、最近読まれていなければ消える",
      ),
    ],
    lfu: [
      "LFU",
      evictionSteps(
        "lfu",
        "読まれた回数が最も少ないキーを捨てる。Aは残るが、過去の人気だけで居座ることもある",
      ),
    ],
  },
);

const cdnStatic = scene(
  "03-cdn-static",
  "CDNによる静的コンテンツのキャッシュ",
  "2回目からはエッジが返し、オリジンへの要求がなくなる",
  {
    tokyo: ["client", "東京の利用者", 0, -1.2],
    ny: ["client", "NYの利用者", 0, 1.2],
    et: ["edge", "東京エッジ", 1.6, -1.2],
    en: ["edge", "NYエッジ", 1.6, 1.2],
    origin: ["server", "オリジン", 3.6, 0],
    s3: ["storage", "S3", 5.2, 0],
  },
  {
    first: [
      "初回",
      [
        step("近くのエッジに頼む", "東京エッジには、まだファイルがない", ["tokyo>et logo.png"], {
          et: "空",
          en: "空",
          s3: count(1, "logo.png"),
        }),
        step("オリジンまで取りに行く", "オリジンがS3から取り出す", [
          "et>origin logo.png",
          "origin>s3 取得",
        ]),
        step(
          "エッジに残す",
          "max-age=86400が付いているので、24時間は使い回せる",
          ["s3>origin logo.png", "origin>et logo.png"],
          { et: count(1, "logo.png 24時間") },
        ),
        step("利用者に届く", "応答には X-Cache: MISS が付く", ["et>tokyo MISS"], {
          tokyo: "表示済み",
        }),
      ],
    ],
    second: [
      "2回目",
      [
        step(
          "同じエッジに頼む",
          "東京エッジに残っているので、すぐ返る",
          ["tokyo>et logo.png", "et>tokyo HIT"],
          { et: count(1, "logo.png"), en: "空", origin: "要求なし", s3: count(1, "logo.png") },
        ),
        step("何人来てもエッジで済む", "オリジンとS3には要求が届かない", [
          "tokyo>et logo.png ×100",
          "et>tokyo HIT ×100",
        ]),
        step(
          "別の地域は別のエッジ",
          "NYエッジには残っていないので、初回と同じ道をたどる",
          ["ny>en logo.png", "en>origin logo.png", "origin>s3 取得"],
          { origin: "要求 1回" },
        ),
        step(
          "NYにも残る",
          "エッジごとに1回だけ、オリジンへ取りに行く",
          ["s3>origin logo.png", "origin>en logo.png", "en>ny MISS"],
          { en: count(1, "logo.png"), ny: "表示済み" },
        ),
      ],
    ],
  },
);

const cdnDynamic = scene(
  "03-cdn-dynamic",
  "CDNによる動的コンテンツのキャッシュ",
  "キャッシュキーの作り方でヒットするかどうかが変わる",
  {
    u1: ["client", "利用者123", 0, -1],
    u2: ["client", "利用者456", 0, 1],
    fn: ["edge", "Edge Function", 1.7, 0],
    cache: ["cache", "エッジのキャッシュ", 3, -1.5],
    api: ["server", "オリジンAPI", 3.6, 0.6],
    db: ["db", "データベース", 5.2, 0.6],
  },
  {
    miss: [
      "ミス",
      [
        step(
          "エッジで本人か確かめる",
          "トークンを検証し、その中の利用者IDからキャッシュキーを作る。URLで渡されたIDは使わない",
          ["u1>fn GET /api/feed"],
          { fn: "キー user_id:123", cache: "空" },
        ),
        step("このキーの値はまだない", "オリジンへ取りに行く", [
          "fn>cache user_id:123",
          "cache>fn なし",
          "fn>api /api/feed",
          "api>db クエリ",
        ]),
        step(
          "60秒だけ残す",
          "動く内容なので、期限を短くする",
          ["db>api 行", "api>fn フィード", "fn>cache 保存 60秒"],
          { cache: count(1, "user_id:123") },
        ),
        step("本人に返す", "利用者123のフィードが表示される", ["fn>u1 123のフィード"], {
          u1: "表示済み",
        }),
      ],
    ],
    hit: [
      "ヒット",
      [
        step(
          "60秒以内にもう一度",
          "同じ利用者なので、同じキーになる",
          [
            "u1>fn GET /api/feed",
            "fn>cache user_id:123",
            "cache>fn 123のフィード",
            "fn>u1 123のフィード",
          ],
          { fn: "キー user_id:123", cache: count(1, "user_id:123"), api: "要求なし" },
        ),
        step(
          "別の人は別のキー",
          "URLが同じでもキーが違うので、他人のフィードは返らない",
          ["u2>fn GET /api/feed", "fn>cache user_id:456", "cache>fn なし"],
          { fn: "キー user_id:456" },
        ),
        step(
          "利用者456の分も残る",
          "キーを分けるほど安全になるが、ヒット率は下がる",
          [
            "fn>api /api/feed",
            "api>db クエリ",
            "db>api 行",
            "api>fn フィード",
            "fn>cache 保存 60秒",
            "fn>u2 456のフィード",
          ],
          { cache: count(2, "user_id:123\nuser_id:456"), api: "要求 1回" },
        ),
        step(
          "投稿したら消す",
          "利用者123が投稿すると、123のキーだけを消す",
          ["u1>fn POST /api/posts", "fn>api 転送", "api>cache パージ 123"],
          { cache: count(1, "user_id:456") },
        ),
      ],
    ],
  },
);

const inmemory = scene(
  "03-inmemory",
  "インメモリデータベースを使ったキャッシュ",
  "キーの担当ノードが決まり、停止時はレプリカが引き継ぐ",
  {
    app: ["server", "アプリケーション", 0, 0],
    m1: ["cache", "マスター1", 2.2, -1.7],
    m2: ["cache", "マスター2", 2.2, 0],
    m3: ["cache", "マスター3", 2.2, 1.7],
    r1: ["cache", "レプリカ1", 4.2, -1.7],
    r2: ["cache", "レプリカ2", 4.2, 0],
    r3: ["cache", "レプリカ3", 4.2, 1.7],
  },
  {
    rw: [
      "読み書き",
      [
        step(
          "キーで担当が決まる",
          "キーからスロットを計算し、担当のマスターへ送る",
          [["app>m1 user:123", "app>m3 leaderboard"]],
          { m1: count(1, "user:123"), m3: count(1, "leaderboard") },
        ),
        step(
          "加算は1つの命令で済む",
          "INCRは読み取りと加算を分けずに行うので、同時に呼ばれても数を失わない",
          ["app>m2 INCR 閲覧数"],
          { m2: count(1, "閲覧数 457") },
        ),
        step(
          "レプリカへ写す",
          "複製は非同期なので、応答は待たせない",
          [["m1>r1 複製", "m2>r2 複製", "m3>r3 複製"]],
          {
            r1: count(1, "user:123"),
            r2: count(1, "閲覧数 457"),
            r3: count(1, "leaderboard"),
          },
        ),
        step(
          "順位は並べ替えずに読む",
          "ソート済みセットなら、上位10件をすぐ取れる",
          ["app>m3 上位10件は？", "m3>app 上位10件"],
          { app: "ランキング表示" },
        ),
      ],
    ],
    failover: [
      "ノード停止",
      [
        step(
          "加算を受け付ける",
          "複製が届く前に、マスター2が成功を返す",
          ["app>m2 INCR 閲覧数", "m2>app 458"],
          { m2: count(1, "閲覧数 458"), r2: count(1, "閲覧数 457") },
        ),
        step("マスター2が落ちる", "458は、まだレプリカに届いていない", ["m2!>r2 458"], {
          m2: down("停止"),
        }),
        step(
          "レプリカが引き継ぐ",
          "担当のスロットはレプリカ2が受け持つ。ほかのノードは影響を受けない",
          ["app>r2 GET 閲覧数", "app>m1 user:123"],
          { r2: count(1, "閲覧数 457\nマスターに昇格"), m1: "通常どおり" },
        ),
        step(
          "直近の1件は失われる",
          "閲覧数なら許せる。課金の根拠になるデータは、ここだけに置かない",
          ["r2>app 457"],
          { app: "458 → 457" },
        ),
      ],
    ],
  },
);

const parallel = scene(
  "03-parallel",
  "並列分散処理によるパフォーマンス向上",
  "大きなタスクが分かれ、部分結果が1つに集まる",
  {
    client: ["client", "クライアント", 0, 0],
    coord: ["control", "コーディネーター", 1.4, 0],
    q: ["queue", "タスクキュー", 2.8, 0],
    w1: ["worker", "ワーカー1", 4.3, -1.6],
    w2: ["worker", "ワーカー2", 4.3, 0],
    w3: ["worker", "ワーカー3", 4.3, 1.6],
    store: ["storage", "部分結果", 6, 0],
  },
  {
    single: [
      "1台で処理",
      [
        step(
          "100チャンクを1台に渡す",
          "分けずに、1つのタスクとして渡す",
          ["client>coord 100チャンク", "coord>q 1タスク"],
          { q: count(1, "Chunk 1-100"), w2: down("なし"), w3: down("なし") },
        ),
        step("端から順に進む", "1台分の時間が、そのまま待ち時間になる", ["q>w1 Chunk 1-100"], {
          w1: count(3, "3分の1まで完了"),
          q: count(0, "空"),
        }),
        step("終わるまで待つ", "100チャンクがすべて終わって、やっと結果が出る", ["w1>store 結果"], {
          w1: count(9, "全部完了"),
          store: count(1, "結果 1件"),
        }),
      ],
    ],
    multi: [
      "複数台で処理",
      [
        step(
          "3つに分ける",
          "範囲が重ならず隙間もないので、どのチャンクもちょうど1つのタスクに入る",
          ["client>coord 100チャンク", "coord>q 3タスク"],
          { q: count(3, "1-33 34-66 67-100") },
        ),
        step(
          "同時に取り出す",
          "空いたワーカーが1つずつ持っていく",
          [["q>w1 1-33", "q>w2 34-66", "q>w3 67-100"]],
          { w1: "処理中", w2: "処理中", w3: "処理中", q: count(0, "空") },
        ),
        step(
          "部分結果を置く",
          "外に保存しておくと、ワーカーが落ちても済んだ分は無駄にならない",
          [["w1>store 部分1", "w2>store 部分2", "w3>store 部分3"]],
          { store: count(3, "部分結果 3件"), w1: "完了", w2: "完了", w3: "完了" },
        ),
        step(
          "1つにまとめて返す",
          "分けられない部分は残る。2割が直列なら、何台に増やしても5倍までしか速くならない",
          ["store>coord 集約", "coord>client 最終結果"],
          { store: count(1, "最終結果"), client: "受信" },
        ),
      ],
    ],
  },
);

const index = scene(
  "03-index",
  "データベースインデックス",
  "読む行の数が、全行から索引でたどる数だけに減る",
  {
    app: ["server", "アプリケーション", 0, 0],
    db: ["db", "データベース", 1.8, 0],
    idx: ["data", "インデックス", 3.4, -1.5],
    t1: ["data", "表の1行目〜", 4.8, -0.2],
    t2: ["data", "該当の行", 4.8, 1],
    t3: ["data", "〜表の100万行目", 4.8, 2.2],
  },
  {
    scan: [
      "全行を走査",
      [
        step("メールアドレスで探す", "どこにあるかの手がかりがない", ["app>db email = test@..."], {
          idx: down("なし"),
          db: "計画 全表走査",
        }),
        step(
          "先頭から全部読む",
          "100万行を1行ずつ確かめる",
          ["db>t1 確認", "db>t2 確認", "db>t3 確認"],
          { t1: count(4, "読んだ"), t2: count(4, "読んだ"), t3: count(4, "読んだ") },
        ),
        step(
          "見つかるのは1行",
          "読んだ行のほとんどは捨てる。応答まで1000ミリ秒",
          ["t2>db 1行", "db>app 1000ms"],
          { app: "1000ms" },
        ),
      ],
    ],
    index: [
      "インデックス",
      [
        step(
          "先に索引を作っておく",
          "メールアドレスの順に並べ、行の位置を添えて持つ",
          ["db>idx CREATE INDEX"],
          { idx: count(3, "emailの順") },
        ),
        step(
          "索引をたどる",
          "並んでいるので、数回の比較で目的の値に着く",
          ["app>db email = test@...", "db>idx 検索", "idx>db 行の位置"],
          { db: "計画 索引を使う" },
        ),
        step(
          "その行だけを読む",
          "ほかの行には触れない。応答は5ミリ秒",
          ["db>t2 直接読む", "t2>db 1行", "db>app 5ms"],
          { t2: count(1, "読んだ"), t1: "読まない", t3: "読まない", app: "5ms" },
        ),
        step(
          "書き込みは重くなる",
          "行を足すたびに索引も書き換える。使わない索引は消す",
          ["app>db INSERT", "db>t3 行を追加", "db>idx 索引も追加"],
          { idx: count(4, "emailの順"), t3: count(1, "追加") },
        ),
      ],
    ],
    covering: [
      "カバリング",
      [
        step(
          "欲しい列も索引に入れる",
          "SELECTで使う列まで、索引に含めておく",
          ["db>idx CREATE INDEX"],
          { idx: count(6, "emailと名前") },
        ),
        step(
          "索引だけで答えが出る",
          "名前も索引にあるので、表へ読みに行かない",
          ["app>db 名前は？", "db>idx 検索", "idx>db 名前"],
          { t1: "読まない", t2: "読まない", t3: "読まない" },
        ),
        step(
          "そのまま返す",
          "読み取りは減るが、索引が大きくなり、更新で書き換える量も増える",
          ["db>app 名前"],
          { app: "受信" },
        ),
      ],
    ],
  },
);

const slowQuery = scene(
  "03-slow-query",
  "スロークエリ分析と最適化",
  "遅いクエリが記録から見つかり、直すと実行時間が縮む",
  {
    app: ["server", "アプリケーション", 0, -1],
    db: ["db", "データベース", 2, -1],
    log: ["storage", "スロークエリログ", 4, -1],
    tool: ["control", "分析ツール", 4, 1],
    dev: ["client", "開発者", 1.6, 1.2],
  },
  {
    find: [
      "見つける",
      [
        step(
          "遅いクエリが記録される",
          "1秒を超えたクエリがログに残る",
          ["app>db 注文の一覧", "db>app 4.8秒", "db>log 記録"],
          { log: count(3, "遅いクエリ"), app: "5秒待ち" },
        ),
        step(
          "合計時間で並べる",
          "1回の遅さだけでなく、回数を掛けた合計で見る",
          ["log>tool 集計", "tool>dev 1000回/日"],
          { tool: "平均4.8秒\n累計80分/日" },
        ),
        step(
          "実行計画を見る",
          "推測で直さず、データベースがどう読んでいるかを確かめる",
          ["dev>db EXPLAIN", "db>dev type: ALL"],
          { db: count(10, "100万行を走査"), dev: "原因は全表走査" },
        ),
      ],
    ],
    fixed: [
      "直した後",
      [
        step(
          "索引を作る",
          "絞り込みに使うcreated_atにインデックスを付ける",
          ["dev>db CREATE INDEX"],
          { db: count(10, "100万行を走査"), app: "5秒待ち" },
        ),
        step(
          "計画が変わったか確かめる",
          "読む行が100万行から1万行に減った",
          ["dev>db EXPLAIN", "db>dev type: range"],
          { db: count(1, "1万行だけ読む"), dev: "索引を使っている" },
        ),
        step("実行時間が縮む", "5秒が50ミリ秒になる", ["app>db 注文の一覧", "db>app 50ms"], {
          app: "50ms",
        }),
        step(
          "結合の結果を先に作る",
          "さらに速くするなら非正規化する。元の表が変わったとき、いつ作り直すかも決めておく",
          ["dev>db order_summary"],
          { db: count(1, "結合済みの表") },
        ),
        step(
          "さらに短くなる",
          "結合をせずに読めるので、50ミリ秒が10ミリ秒になる",
          ["app>db 注文の一覧", "db>app 10ms"],
          { app: "10ms" },
        ),
        step(
          "遅い記録がなくなる",
          "データが増えると性質も変わるので、監視は続ける",
          ["db>log 記録なし"],
          { log: count(0, "0件") },
        ),
      ],
    ],
  },
);

export const ch03: Chapter = {
  id: "03",
  title: "03 パフォーマンス設計",
  scenes: [
    latency,
    cacheLayers,
    cachePolicy,
    cdnStatic,
    cdnDynamic,
    inmemory,
    parallel,
    index,
    slowQuery,
  ],
};
