import { count, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";

const contest = scene(
  "11-contest",
  "競技プログラミングコンテストの設計",
  "提出が採点待ち、実行中、結果と変わり順位が動く",
  {
    user: ["client", "参加者", 0, 0],
    api: ["server", "提出API", 1.6, 0],
    db: ["db", "提出の記録", 2.6, -1.9],
    q: ["queue", "採点待ちのキュー", 3.2, 0],
    judge: ["worker", "ジャッジ", 4.8, 0],
    box: ["gateway", "サンドボックス", 6.4, 0],
    rank: ["cache", "Redis（順位表）", 4, 1.9],
  },
  {
    ac: [
      "正解",
      [
        step(
          "コードを提出する",
          "すぐに受付だけを返す",
          ["user>api 提出", "api>db pending", "api>user 受付"],
          {
            db: "pending",
            user: "採点待ち",
            rank: count(3, "あなたは3位"),
          },
        ),
        step(
          "順番を待つ",
          "終了の直前は毎秒100件が集まる。台数を増やしきれない分は、待ってもらう",
          ["api>q 提出"],
          { q: count(6, "6件待ち") },
        ),
        step(
          "隔離した場所で動かす",
          "ネットワークを切り、時間とメモリに上限を付ける",
          ["q>judge 提出", "judge>box コード"],
          { q: count(5, "5件待ち"), box: "実行中", db: "judging", user: "採点中" },
        ),
        step("20件すべてに正解する", "1つでも間違えば、そこで打ち切る", ["box>judge 20 / 20"], {
          judge: "AC",
          box: "空き",
        }),
        step(
          "自分の得点だけを更新する",
          "全提出を数え直さない。順位表の1行だけが変わる",
          ["judge>db AC 100点", "judge>rank ZADD"],
          { db: "AC 100点", rank: count(3, "あなたは1位") },
        ),
        step(
          "順位が動く",
          "毎秒5000件の参照にも、並べ替えずに答えられる",
          ["user>api 順位は？", "api>rank 上位は？", "rank>api 順位表", "api>user 順位表"],
          {
            user: "AC 1位",
          },
        ),
      ],
    ],
    tle: [
      "時間切れ",
      [
        step(
          "終わらないコードを提出する",
          "無限ループが入っている",
          ["user>api 提出", "api>db pending", "api>user 受付", "api>q 提出"],
          {
            q: count(1, "1件待ち"),
            db: "pending",
            user: "採点待ち",
            rank: count(3, "あなたは3位"),
          },
        ),
        step(
          "動かしてみる",
          "外から見ても、終わるかどうかは分からない",
          ["q>judge 提出", "judge>box コード"],
          {
            q: count(0, "空"),
            box: "実行中",
            db: "judging",
          },
        ),
        step(
          "上限で止める",
          "決めた時間を過ぎたら、強制的に終わらせる",
          ["judge>box 打ち切り", "box>judge 時間切れ"],
          {
            box: "強制終了",
            judge: "TLE",
          },
        ),
        step(
          "順位表には触れない",
          "結果だけを記録する。順位表に載るのは、正解した提出の得点だけ",
          ["judge>db TLE", "user>api 結果は？", "api>db 結果は？", "db>api TLE", "api>user TLE"],
          { db: "TLE", user: "TLE", rank: count(3, "あなたは3位のまま") },
        ),
      ],
    ],
  },
);

const jobAlert = scene(
  "11-job-alert",
  "ビジネスSNS求人アラートサービスの設計",
  "条件に合う求人だけが通知に変わる",
  {
    seeker: ["client", "求職者", 0, 1.2],
    alert: ["server", "アラートAPI", 1.6, 1.2],
    alertdb: ["db", "アラート設定DB", 1.8, 2.6],
    company: ["client", "企業", 0, -1.2],
    job: ["server", "求人API", 1.6, -1.2],
    es: ["storage", "Elasticsearch", 3.4, 0],
    matcher: ["worker", "照合ワーカー", 5, -1.2],
    ml: ["control", "順位付けのモデル", 6.6, -1.9],
    q: ["queue", "通知キュー", 6, 0.4],
    mail: ["worker", "メール送信", 4.4, 2],
  },
  {
    register: [
      "求人の登録",
      [
        step(
          "希望の条件を登録する",
          "Pythonと機械学習、勤務地は東京",
          ["seeker>alert 条件", "alert>alertdb INSERT"],
          { alertdb: count(1, "条件 200万件") },
        ),
        step(
          "条件のほうを索引に入れておく",
          "ふつうの検索と逆に、検索条件を保存しておく",
          ["alert>es 条件をクエリで登録"],
          { es: count(6, "条件 200万件") },
        ),
        step("企業が求人を出す", "1日に1万件が増える", ["company>job 求人", "job>es 求人を登録"], {
          es: count(7, "条件 200万件\n求人 1万件"),
          company: "掲載済み",
        }),
        step("総当たりはしない", "200万件と1万件を全部比べると200億回になり、5時間以上かかる", [], {
          matcher: "朝に照合する",
        }),
      ],
    ],
    match: [
      "照合と通知",
      [
        step(
          "毎朝6時に始める",
          "この24時間に増えた求人だけを取る",
          ["matcher>es 新しい求人は？", "es>matcher 新しい求人"],
          {
            es: count(6, "条件 200万件"),
            matcher: count(4, "求人 1万件"),
          },
        ),
        step(
          "1つの求人に合う条件を引く",
          "求人から条件を探すので、照合は求人の数だけで済む",
          ["matcher>es この求人に合う条件は？", "es>matcher 該当した条件"],
          { matcher: count(3, "候補の求人 3件") },
        ),
        step(
          "その人に合う順に並べる",
          "応募の履歴などから点を付ける",
          ["matcher>ml 候補", "ml>matcher 0.92"],
          {
            ml: "点を付けた",
          },
        ),
        step(
          "1人1通にまとめる",
          "上位10件までを選び、照合が全部終わってから入れる",
          ["matcher>q 1人分"],
          { q: count(1, "1人に1件"), matcher: "完了" },
        ),
        step(
          "少しずつ送る",
          "毎秒100通が上限なら、200万通に約6時間かかる。届いてほしい時刻から逆算する",
          ["q>mail 1人分", "mail>seeker 新しい求人", "mail>alertdb 求人ごとの送信記録"],
          { seeker: "メール 1通", q: count(0, "空"), alertdb: count(2, "送信済みも記録") },
        ),
      ],
    ],
  },
);

const analytics = scene(
  "11-analytics",
  "Webアクセス解析サービスの設計",
  "同じイベントが速報の集計と日次の集計に分かれる",
  {
    site: ["client", "計測するサイト", 0, 0],
    collector: ["server", "収集サーバー", 1.6, 0],
    kafka: ["queue", "Kafka", 3.2, 0],
    flink: ["worker", "Flink", 4.8, -1.5],
    redis: ["cache", "Redis（速報）", 6.4, -1.5],
    s3: ["storage", "S3（生データ）", 4.4, 1.5],
    spark: ["worker", "Spark", 5.6, 1.5],
    bq: ["db", "BigQuery（確定）", 6.9, 1.5],
    dash: ["client", "ダッシュボード", 8.2, 0],
  },
  {
    realtime: [
      "速報",
      [
        step(
          "受け取ったらすぐ返す",
          "閲覧者の画面を遅らせないように、後ろの処理を待たない",
          ["site>collector page_view", "collector>site 200"],
          { site: "待たされない" },
        ),
        step(
          "Kafkaに流す",
          "1つのサイトに偏らないように、イベントごとに散らす",
          ["collector>kafka イベント"],
          {
            kafka: count(6, "平均 毎秒12000件"),
          },
        ),
        step("1分ごとに数える", "サイトとイベントの種類ごとにまとめる", ["kafka>flink イベント"], {
          flink: count(2, "page_view 1523\nadd_to_cart 42"),
        }),
        step("合計に足す", "多数のイベントが、2つの数字に縮む", ["flink>redis +1523 と +42"], {
          redis: count(2, "今日の速報値"),
        }),
      ],
    ],
    daily: [
      "日次の集計",
      [
        step(
          "同じイベントをそのまま残す",
          "速報とは別に、同じ列を独立して読む",
          ["kafka>s3 生のイベント"],
          {
            kafka: count(6, "平均 毎秒12000件"),
            s3: count(12, "1日 10億件"),
          },
        ),
        step("午前2時にまとめて読む", "遅れて届いた分も含めて集計する", ["s3>spark 1日分"], {
          spark: "集計中",
        }),
        step("軸ごとに集計する", "ページ、端末、地域ごとの行にする", ["spark>bq 集計"], {
          spark: "完了",
          bq: count(4, "確定値と\nスケッチ"),
        }),
        step(
          "人数は足し算できない",
          "同じ人が2日来ると2人になる。重なりを除ける形（スケッチ）で持ち、合わせて数える",
          ["dash>bq 7日分の人数は？", "bq>dash 推定値"],
          { dash: "推定の人数" },
        ),
      ],
    ],
    dashboard: [
      "ダッシュボード",
      [
        step(
          "画面を開く",
          "今日の分は速報から、昨日までは確定した集計から読む",
          [
            ["dash>redis 今日は？", "dash>bq 昨日までは？"],
            ["redis>dash 今日", "bq>dash 昨日まで"],
          ],
          { redis: count(2, "速報値"), bq: count(4, "確定値") },
        ),
        step(
          "2つを分けて見せる",
          "遅れて届くイベントの扱いが違うので、同じ日でも数が食い違うことがある",
          [],
          {
            dash: count(2, "速報値 / 確定値"),
          },
        ),
        step(
          "翌朝に置き換わる",
          "今日の分も、夜の集計が終わると確定値になる",
          ["dash>bq 確定した分は？", "bq>dash 確定した今日の分"],
          {
            bq: count(5, "確定値"),
            dash: count(1, "確定値"),
          },
        ),
        step(
          "計算を直したら作り直せる",
          "生のイベントを残してあるので、過去の分も新しい方法で計算し直せる",
          ["s3>spark 過去の分", "spark>bq 作り直し"],
          { s3: count(12, "保存してある"), bq: count(5, "確定値（再計算）") },
        ),
      ],
    ],
  },
);

export const ch11: Chapter = {
  id: "11",
  title: "11 応用設計3: コンテスト基盤・求人アラート・アクセス解析",
  scenes: [contest, jobAlert, analytics],
};
