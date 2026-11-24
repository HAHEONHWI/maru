import type { Subscriber } from "../protocol/hub.js";

/** Connections that have a document open. Live `document.update` frames go only to these. */
export class DocumentAudience {
  readonly #byDocument = new Map<string, Set<Subscriber>>();
  readonly #byConnection = new Map<Subscriber, Set<string>>();

  open(id: string, connection: Subscriber): void {
    const openDocuments = this.#byConnection.get(connection);
    if (openDocuments?.has(id) === true) return;
    let open = this.#byDocument.get(id);
    if (open === undefined) {
      open = new Set();
      this.#byDocument.set(id, open);
    }
    open.add(connection);
    if (openDocuments === undefined) this.#byConnection.set(connection, new Set([id]));
    else openDocuments.add(id);
  }

  close(id: string, connection: Subscriber): void {
    this.#byDocument.get(id)?.delete(connection);
    const openDocuments = this.#byConnection.get(connection);
    if (openDocuments === undefined) return;
    openDocuments.delete(id);
    if (openDocuments.size === 0) this.#byConnection.delete(connection);
  }

  drop(connection: Subscriber): void {
    const openDocuments = this.#byConnection.get(connection);
    if (openDocuments === undefined) return;
    for (const id of openDocuments) this.#byDocument.get(id)?.delete(connection);
    this.#byConnection.delete(connection);
  }

  listeners(id: string, except: Subscriber | null): Subscriber[] {
    const open = this.#byDocument.get(id);
    if (open === undefined) return [];
    const list: Subscriber[] = [];
    for (const connection of open) {
      if (connection !== except) list.push(connection);
    }
    return list;
  }
}
