import type { DatabaseSync } from "node:sqlite";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { eventsAfter } from "../db/database.js";
import type { RunsContext } from "../runs/runs.js";
import { renderEvent } from "./events.js";

/** A connection that passed `hello` and receives events. */
export interface Subscriber {
  readonly device: string;
  /** The newest `seq` this connection has been sent. */
  sentSeq: number;
  send(frame: EventFrame): void;
  close(code: number, reason: string): void;
}

/** WebSocket close code for a revoked device. */
export const CLOSE_REVOKED = 4403;

/**
 * Every live connection reads the log from its own `sentSeq`. Replay after
 * `hello` and live delivery after a write are the same read, so each
 * connection gets every stored event once and in order.
 */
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

  /** False once the connection's device was revoked. */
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

  /** Send each connection what was stored since its `sentSeq`. Call after every write. */
  flush(): void {
    for (const subscriber of this.#subscribers) this.#pump(subscriber);
  }

  /**
   * A passing event (`message.delta`). It is not stored. The frame's `seq` is
   * the newest stored seq, and resume does not replay it (spec §2.4). Each
   * connection first gets the stored events it has not been sent, so a delta
   * never arrives ahead of an event with a lower `seq`.
   */
  pass(frame: EventFrame): void {
    for (const subscriber of this.#subscribers) {
      this.#pump(subscriber);
      subscriber.send(frame);
    }
  }

  /**
   * Stop sending to a device at once and close its connections on the next
   * tick, after the response to the call that revoked it has gone out.
   */
  disconnect(device: string): void {
    for (const subscriber of this.#subscribers) {
      if (subscriber.device !== device) continue;
      this.#subscribers.delete(subscriber);
      setImmediate(() => {
        subscriber.close(CLOSE_REVOKED, "revoked");
      });
    }
  }

  #pump(subscriber: Subscriber): void {
    for (const event of eventsAfter(this.#db, subscriber.sentSeq)) {
      const frame = renderEvent(this.#db, event, this.#runs);
      if (frame !== null) subscriber.send(frame);
      subscriber.sentSeq = event.seq;
    }
  }
}
