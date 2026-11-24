import type { Subscriber } from "../protocol/hub.js";

/** Connections that have a note open. Live `note.update` frames go only to these. */
export class NoteAudience {
  readonly #byNote = new Map<string, Set<Subscriber>>();
  readonly #byConnection = new Map<Subscriber, Set<string>>();

  open(id: string, connection: Subscriber): void {
    const openNotes = this.#byConnection.get(connection);
    if (openNotes?.has(id) === true) return;
    let open = this.#byNote.get(id);
    if (open === undefined) {
      open = new Set();
      this.#byNote.set(id, open);
    }
    open.add(connection);
    if (openNotes === undefined) this.#byConnection.set(connection, new Set([id]));
    else openNotes.add(id);
  }

  close(id: string, connection: Subscriber): void {
    this.#byNote.get(id)?.delete(connection);
    const openNotes = this.#byConnection.get(connection);
    if (openNotes === undefined) return;
    openNotes.delete(id);
    if (openNotes.size === 0) this.#byConnection.delete(connection);
  }

  drop(connection: Subscriber): void {
    const openNotes = this.#byConnection.get(connection);
    if (openNotes === undefined) return;
    for (const id of openNotes) this.#byNote.get(id)?.delete(connection);
    this.#byConnection.delete(connection);
  }

  listeners(id: string, except: Subscriber | null): Subscriber[] {
    const open = this.#byNote.get(id);
    if (open === undefined) return [];
    const list: Subscriber[] = [];
    for (const connection of open) {
      if (connection !== except) list.push(connection);
    }
    return list;
  }
}
