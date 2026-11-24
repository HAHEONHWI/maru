import * as Y from "yjs";

export const DOC_CACHE_LIMIT = 64;
export const DOC_IDLE_MS = 10 * 60 * 1000;

interface Entry {
  doc: Y.Doc;
  used: number;
}

/** The in-memory copies of documents. Eviction does not write back: the database is the source of truth. */
export class DocCache {
  readonly #docs = new Map<string, Entry>();

  get(id: string, now: number, load: () => Y.Doc): Y.Doc {
    const hit = this.#fresh(id, now);
    if (hit !== null) return hit;
    this.#evictIdle(now);
    while (this.#docs.size >= DOC_CACHE_LIMIT) this.#dropOldest();
    const doc = load();
    this.#docs.set(id, { doc, used: now });
    return doc;
  }

  /** The cached document, or null when it is missing or idle. Does not load. */
  peek(id: string, now: number): Y.Doc | null {
    return this.#fresh(id, now);
  }

  insert(id: string, doc: Y.Doc, now: number): void {
    this.#drop(id);
    this.#evictIdle(now);
    while (this.#docs.size >= DOC_CACHE_LIMIT) this.#dropOldest();
    this.#docs.set(id, { doc, used: now });
  }

  drop(id: string): void {
    this.#drop(id);
  }

  clear(): void {
    this.#docs.clear();
  }

  #fresh(id: string, now: number): Y.Doc | null {
    const hit = this.#docs.get(id);
    if (hit === undefined) return null;
    if (now - hit.used >= DOC_IDLE_MS) {
      this.#drop(id);
      return null;
    }
    hit.used = now;
    this.#docs.delete(id);
    this.#docs.set(id, hit);
    return hit.doc;
  }

  #evictIdle(now: number): void {
    for (const [id, entry] of [...this.#docs]) {
      if (now - entry.used >= DOC_IDLE_MS) this.#drop(id);
    }
  }

  #dropOldest(): void {
    const oldest = this.#docs.keys().next().value;
    if (oldest !== undefined) this.#drop(oldest);
  }

  #drop(id: string): void {
    this.#docs.delete(id);
  }
}

/** A document whose content is `ystate` then each update, with garbage collection on. */
export function loadDocumentDoc(ystate: Uint8Array, updates: readonly Uint8Array[]): Y.Doc {
  const doc = new Y.Doc({ gc: true });
  if (ystate.byteLength > 0) Y.applyUpdate(doc, ystate);
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
}
