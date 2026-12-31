export interface Page {
  rows: number[];
  /** データベースが読んだ行の数。返さずに捨てた行も含む */
  read: number;
}

/** 新しい順に並んだ行から、先頭の offset 行を読み飛ばして返す */
export function byOffset(rows: number[], offset: number, limit: number): Page {
  const read = rows.slice(0, offset + limit);
  return { rows: read.slice(offset), read: read.length };
}

/** 新しい順に並んだ行から、前のページの最後の行より後ろを返す */
export function byCursor(rows: number[], after: number | undefined, limit: number): Page {
  const page = rows.filter((id) => after === undefined || id < after).slice(0, limit);
  return { rows: page, read: page.length };
}
