import type { DatabaseSync } from "node:sqlite";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { eventsAfter } from "../db/database.js";
import type { RunsContext } from "../runs/runs.js";
import { renderEvent } from "./events.js";

export interface Subscriber {
  readonly device: string;
  sentSeq: number;
  events?: ReadonlySet<string>;
  send(frame: EventFrame): void;
  close(code: number, reason: string): void;
}

export const CLOSE_REVOKED = 4403;

function offer(subscriber: Subscriber, frame: EventFrame): void {
  if (subscriber.events === undefined || subscriber.events.has(frame.event)) subscriber.send(frame);
}

export class Hub {
  readonly #db: DatabaseSync;
  readonly #runs: RunsContext | null;
  readonly #subscribers = new Set<Subscriber>();

  constructor(db: DatabaseSync, runs?: RunsContext) {
    this.#db = db;
    this.#runs = runs ?? null;
  }

  add(subscriber: Subscriber): void {
    this.#subscribers.add(subscriber);
    this.#pump(subscriber);
  }

  has(subscriber: Subscriber): boolean {
    return this.#subscribers.has(subscriber);
  }

  remove(subscriber: Subscriber): void {
    this.#subscribers.delete(subscriber);
  }

  connected(device: string): boolean {
    for (const subscriber of this.#subscribers) {
      if (subscriber.device === device) return true;
    }
    return false;
  }

  flush(): void {
    const batch = this.#batch();
    for (const subscriber of this.#subscribers) this.#sendBatch(subscriber, batch);
  }

  pass(frame: EventFrame): void {
    const batch = this.#batch();
    for (const subscriber of this.#subscribers) {
      this.#sendBatch(subscriber, batch);
      offer(subscriber, frame);
    }
  }

  deliver(subscriber: Subscriber, frame: EventFrame): void {
    if (!this.#subscribers.has(subscriber)) return;
    this.#pump(subscriber);
    offer(subscriber, frame);
  }

  disconnect(device: string): void {
    for (const subscriber of this.#subscribers) {
      if (subscriber.device !== device) continue;
      this.#subscribers.delete(subscriber);
      setImmediate(() => {
        subscriber.close(CLOSE_REVOKED, "revoked");
      });
    }
  }

  #batch(): readonly { readonly seq: number; readonly frame: EventFrame | null }[] {
    let oldest = Number.POSITIVE_INFINITY;
    for (const subscriber of this.#subscribers) {
      if (subscriber.sentSeq < oldest) oldest = subscriber.sentSeq;
    }
    if (!Number.isFinite(oldest)) return [];
    return eventsAfter(this.#db, oldest).map((event) => ({
      seq: event.seq,
      frame: renderEvent(this.#db, event, this.#runs),
    }));
  }

  #sendBatch(subscriber: Subscriber, batch: readonly { readonly seq: number; readonly frame: EventFrame | null }[]): void {
    for (const item of batch) {
      if (item.seq <= subscriber.sentSeq) continue;
      if (item.frame !== null) offer(subscriber, item.frame);
      subscriber.sentSeq = item.seq;
    }
  }

  #pump(subscriber: Subscriber): void {
    for (const event of eventsAfter(this.#db, subscriber.sentSeq)) {
      const frame = renderEvent(this.#db, event, this.#runs);
      if (frame !== null) offer(subscriber, frame);
      subscriber.sentSeq = event.seq;
    }
  }
}
