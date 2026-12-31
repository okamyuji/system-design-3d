export interface SnowflakeParts {
  time: number;
  dc: number;
  worker: number;
  seq: number;
}

const PER_MS = 4096;

/** 上の桁から、時刻41ビット、データセンター5ビット、ワーカー5ビット、連番12ビット */
export function snowflake({ time, dc, worker, seq }: SnowflakeParts): bigint {
  return (BigInt(time) << 22n) | (BigInt(dc) << 17n) | (BigInt(worker) << 12n) | BigInt(seq);
}

export function createGenerator(dc: number, worker: number): (time: number) => SnowflakeParts {
  let last: { time: number; seq: number } | undefined;
  return (time) => {
    if (last && time < last.time) throw new Error(`時刻が戻りました: ${last.time} → ${time}`);
    const seq = last?.time === time ? last.seq + 1 : 0;
    if (seq === PER_MS) throw new Error(`1ミリ秒の${PER_MS}個を使い切りました`);
    last = { time, seq };
    return { time, dc, worker, seq };
  };
}
