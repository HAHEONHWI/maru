export interface Kv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface KvBinding {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

type Row = {
  readonly value: string;
  readonly expiresAt: number | null;
};

export class MemoryKv implements Kv {
  private readonly rows = new Map<string, Row>();

  constructor(private readonly now: () => number) {}

  get(key: string): Promise<string | null> {
    const row = this.rows.get(key);
    if (row === undefined) return Promise.resolve(null);
    if (row.expiresAt !== null && row.expiresAt <= this.now()) {
      this.rows.delete(key);
      return Promise.resolve(null);
    }
    return Promise.resolve(row.value);
  }

  put(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const expiresAt = ttlSeconds === undefined ? null : this.now() + ttlSeconds * 1000;
    this.rows.set(key, { value, expiresAt });
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.rows.delete(key);
    return Promise.resolve();
  }

  /** Every stored key and value, including rows past their ttl. */
  dump(): readonly string[] {
    const out: string[] = [];
    for (const [key, row] of this.rows) {
      out.push(key, row.value);
    }
    return out;
  }
}

export function bindKv(binding: KvBinding): Kv {
  return {
    get: (key) => binding.get(key),
    put: (key, value, ttlSeconds) => {
      if (ttlSeconds === undefined) return binding.put(key, value);
      return binding.put(key, value, { expirationTtl: ttlSeconds });
    },
    delete: (key) => binding.delete(key),
  };
}
