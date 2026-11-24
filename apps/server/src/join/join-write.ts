/**
 * One queue for `join.json`. A cursor save and a follow run one at a time,
 * and a cursor save copies the record as it is when that save runs, so it
 * cannot put an older primary back.
 */
export interface JoinWriter<T extends { readonly lastSeq: number | null }> {
  readonly current: () => T;
  readonly saveSeq: (seq: number) => Promise<void>;
  readonly edit: (change: (record: T) => T) => Promise<void>;
}

export function createJoinWriter<T extends { readonly lastSeq: number | null }>(
  persist: (record: T) => Promise<void>,
  initial: T,
): JoinWriter<T> {
  let current = initial;
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (produce: (record: T) => T | null): Promise<void> => {
    const run = chain.then(async () => {
      const next = produce(current);
      if (next === null) return;
      current = next;
      await persist(current);
    });
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  return {
    current: () => current,
    saveSeq: (seq) =>
      enqueue((record) => {
        if (record.lastSeq !== null && record.lastSeq >= seq) return null;
        return { ...record, lastSeq: seq };
      }),
    edit: (change) => enqueue((record) => change(record)),
  };
}
