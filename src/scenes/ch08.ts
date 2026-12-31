import { count, down, scene, step } from "../core/dsl.ts";
import type { Chapter } from "../core/types.ts";
import { tumble } from "../sims/windows.ts";

const batch = scene(
  "08-batch",
  "大量のイベントデータをバッチ処理する",
  "生データが整形、集計されて件数が減る",
  {
    cron: ["control", "スケジューラー", 0, -1.4],
    s3: ["storage", "S3（生データ）", 0, 0.8],
    w1: ["worker", "ワーカー1", 2.2, -1.6],
    w2: ["worker", "ワーカー2", 2.2, 0],
    w3: ["worker", "ワーカー3", 2.2, 1.6],
    dwh: ["db", "データウェアハウス", 4.4, 0],
    bi: ["client", "BIツール", 6, 0],
  },
  {
    daily: [
      "日次の実行",
      [
        step(
          "午前2時に始まる",
          "前の日のイベント100GBがたまっている",
          [["cron>w1 ジョブ起動", "cron>w2 ジョブ起動", "cron>w3 ジョブ起動"]],
          {
            s3: count(12, "1日分 100GB"),
            dwh: "空",
          },
        ),
        step(
          "分けて読む",
          "日付で分けて置いてあるので、1日分だけを読めば済む",
          [["s3>w1 part 1", "s3>w2 part 2", "s3>w3 part 3"]],
          { w1: count(4, "生データ"), w2: count(4, "生データ"), w3: count(4, "生データ") },
        ),
        step("整えて、要らないものを捨てる", "ここまでは、各ワーカーが独立して進められる", [], {
          w1: count(3, "整形済み"),
          w2: count(3, "整形済み"),
          w3: count(3, "整形済み"),
        }),
        step(
          "同じ利用者を1か所に集める",
          "利用者ごとに数えるため、ワーカーの間で行を渡し合う",
          ["w1>w2 user 2", "w2>w3 user 3", "w3>w1 user 1"],
          {
            w1: count(1, "user 1の合計"),
            w2: count(1, "user 2の合計"),
            w3: count(1, "user 3の合計"),
          },
        ),
        step(
          "集計だけを保存する",
          "1日分のイベントが、利用者ごとの1行になる",
          [["w1>dwh 集計", "w2>dwh 集計", "w3>dwh 集計"]],
          { dwh: count(3, "1日分の集計") },
        ),
        step("朝のレポートに使う", "処理は45分。結果は、終わるまで見られない", ["dwh>bi 集計"], {
          bi: "レポート更新",
        }),
      ],
    ],
    retry: [
      "失敗して再実行",
      [
        step(
          "書き込みの途中で落ちる",
          "3つのうち2つだけを書いたところで止まった",
          [["w1>dwh 集計", "w2>dwh 集計", "w3!>dwh 集計"]],
          { s3: count(12, "1日分 100GB"), dwh: count(2, "2つだけ書けた"), w3: down("停止") },
        ),
        step(
          "そのまま追加すると二重になる",
          "同じ日の分をもう一度足すと、2つ分が重複する",
          [["w1>dwh 集計（2回目）", "w2>dwh 集計（2回目）"]],
          { dwh: count(5, "3件のはずが5件") },
        ),
        step(
          "別の場所に全部書く",
          "生データが残っているので、最初から作り直せる",
          [["s3>w1 part 1", "s3>w2 part 2", "s3>w3 part 3"]],
          { w1: "再計算", w2: "再計算", w3: "再計算", dwh: count(2, "公開中は古いまま") },
        ),
        step(
          "そろったら一度に切り替える",
          "何回実行しても、1日分はちょうど1回分になる",
          [["w1>dwh 集計", "w2>dwh 集計", "w3>dwh 集計"]],
          { dwh: count(3, "1日分の集計"), w1: "完了", w2: "完了", w3: "完了" },
        ),
      ],
    ],
  },
);

const EVENTS = [1, 2, 4, 6, 8].map((event) => ({ event, arrival: event }));
const LATE_OK = { event: 3, arrival: 6 };
const TOO_LATE = { event: 4.5, arrival: 14 };
const GRACE = 2;
const inOrder = tumble(EVENTS, 5, GRACE).counts;
const withLate = tumble([...EVENTS, LATE_OK, TOO_LATE], 5, GRACE);
const win = (counts: Map<number, number>, start: number) => counts.get(start) ?? 0;

const stream = scene(
  "08-stream",
  "大量のイベントデータをストリーム処理する",
  "イベントが時間の窓ごとにまとまる",
  {
    app: ["client", "アプリ", 0, 0],
    kafka: ["queue", "Kafka", 1.5, 0],
    flink: ["worker", "Flink", 3, 0],
    wa: ["data", "窓 00:00-00:05", 4.6, -1.2],
    wb: ["data", "窓 00:05-00:10", 4.6, 1.2],
    sink: ["storage", "集計の保存先", 6.4, -1.2],
    fix: ["storage", "後で補正", 3.4, 2.2],
  },
  {
    window: [
      "窓の集計",
      [
        step(
          "イベントが届き続ける",
          "終わりがないので、どこかで区切らないと集計できない",
          ["app>kafka 1分 2分 4分", "kafka>flink 1分 2分 4分"],
          { kafka: "流れ続ける" },
        ),
        step("起きた時刻で窓に入れる", "5分ごとに区切り、重ならない窓に分ける", ["flink>wa 3件"], {
          wa: count(win(inOrder, 0), `${win(inOrder, 0)}件`),
        }),
        step(
          "次の窓が始まる",
          "6分と8分のイベントは、2つ目の窓に入る",
          ["app>kafka 6分 8分", "kafka>flink 6分 8分", "flink>wb 2件"],
          { wb: count(win(inOrder, 5), `${win(inOrder, 5)}件`) },
        ),
        step(
          "閉じた窓の結果を出す",
          `猶予の${GRACE}分を過ぎた窓から、集計を外へ書く`,
          ["wa>sink 00:00の分 3件"],
          { sink: count(win(inOrder, 0), "00:00の分 3件"), wa: count(0, "出力済み") },
        ),
        step(
          "途中の状態も残しておく",
          "30秒ごとに、数えた値と読んだ位置を一緒に保存する。落ちても、二重にも抜けにもならない",
          ["flink>sink チェックポイント"],
          { flink: "読んだ位置も記録" },
        ),
      ],
    ],
    late: [
      "遅れて届くイベント",
      [
        step(
          "3分のイベントが、まだ来ない",
          "圏外の端末で起きたので、届いていない",
          ["app?>kafka 3分"],
          {
            wa: count(win(inOrder, 0), `${win(inOrder, 0)}件`),
            wb: count(win(inOrder, 5), `${win(inOrder, 5)}件`),
          },
        ),
        step("6分に届く", `窓は5分で閉じるが、${GRACE}分の猶予を置いてあるので間に合う`, [
          "app>kafka 3分",
          "kafka>flink 3分",
        ]),
        step("起きた時刻の窓に入れる", "届いた時刻ではなく、起きた時刻で数える", ["flink>wa 3分"], {
          wa: count(win(withLate.counts, 0), `${win(withLate.counts, 0)}件`),
        }),
        step(
          "猶予の後に結果を出す",
          "猶予を延ばすほど正確になるが、結果が出るのも遅くなる",
          ["wa>sink 00:00の分 4件"],
          { sink: count(win(withLate.counts, 0), "00:00の分 4件"), wa: count(0, "出力済み") },
        ),
        step(
          "14分に届いた分は間に合わない",
          "もう結果を出した窓なので、捨てるか、別の経路で後から直す",
          ["app>kafka 4.5分", "kafka>flink 4.5分", "flink>fix 4.5分"],
          { fix: count(withLate.late.length, "00:00の分に1件") },
        ),
      ],
    ],
  },
);

const olap = scene(
  "08-olap",
  "アナリティクス用のデータベースを活用する",
  "行の並びが列の並びに変わり、読む量が減る",
  {
    oltp: ["db", "業務用DB（行）", 0, 0],
    etl: ["worker", "CDCとETL", 1.8, 0],
    date: ["data", "日付の列", 3.8, -1.8],
    amount: ["data", "金額の列", 3.8, -0.6],
    user: ["data", "利用者の列", 3.8, 0.6],
    addr: ["data", "住所の列", 3.8, 1.8],
    bi: ["client", "BIツール", 5.8, -1.2],
  },
  {
    row: [
      "行で読む",
      [
        step("日別の売上を出したい", "要るのは、日付と金額だけ", ["bi>oltp 日別の売上は？"], {
          oltp: count(12, "3行 × 4列"),
          date: "未作成",
          amount: "未作成",
          user: "未作成",
          addr: "未作成",
        }),
        step(
          "全部の列を読む",
          "行ごとにまとめて置いてあるので、使わない利用者と住所も一緒に読む",
          ["oltp>bi 12個の値"],
          { bi: count(12, "読んだ値 12\n使う値 6") },
        ),
        step(
          "業務の処理まで遅くなる",
          "重い集計と注文の処理が、同じDBを取り合う",
          ["bi>oltp もう一度集計"],
          { oltp: count(12, "注文の処理が遅れる") },
        ),
      ],
    ],
    column: [
      "列で読む",
      [
        step(
          "変更を取り出す",
          "業務用のDBには問い合わせず、変更の記録から写す",
          ["oltp>etl 注文 3行"],
          {
            oltp: count(12, "3行 × 4列"),
            etl: count(12, "3行を受信"),
          },
        ),
        step(
          "列ごとに並べ替える",
          "同じ列の値を続けて置く。似た値が並ぶので、よく圧縮できる",
          [["etl>date 日付", "etl>amount 金額", "etl>user 利用者", "etl>addr 住所"]],
          {
            date: count(3, "3個"),
            amount: count(3, "3個"),
            user: count(3, "3個"),
            addr: count(3, "3個"),
            etl: count(0, "変換済み"),
          },
        ),
        step(
          "要る列だけを読む",
          "日付と金額だけで済み、残りの列には触れない",
          [
            ["bi>date 全部", "bi>amount 全部"],
            ["date>bi 3個", "amount>bi 3個"],
          ],
          {
            bi: count(6, "読んだ値 6\n使う値 6"),
            user: count(3, "読まない"),
            addr: count(3, "読まない"),
          },
        ),
        step(
          "1行を取るのは苦手",
          "注文1件の表示には、全部の列を回って集める。業務用と分析用を分けるのはこのため",
          [
            ["bi>date 注文1件", "bi>amount 注文1件", "bi>user 注文1件", "bi>addr 注文1件"],
            ["date>bi 1個", "amount>bi 1個", "user>bi 1個", "addr>bi 1個"],
          ],
          { user: count(3, "1個だけ使う"), addr: count(3, "1個だけ使う") },
        ),
      ],
    ],
  },
);

export const ch08: Chapter = {
  id: "08",
  title: "08 ビッグデータ処理設計",
  scenes: [batch, stream, olap],
};
