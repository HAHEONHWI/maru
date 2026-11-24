import {
  isReadMethod,
  type MethodName,
  type Move,
  type MovePhase,
  type Reach,
} from "@chaeyn/maru-protocol";
import { MethodError } from "../protocol/errors.js";
import { readArrival, writeArrival, type ArrivalRecord } from "./arrival.js";
import {
  readMoveRecord,
  toMove,
  writeMoveRecord,
  type MoveRecord,
} from "./record.js";

/** What a target answers after Go back told it to stand down. */
export const STOOD_DOWN =
  "This device stopped acting as the main device. The main device went back to the computer it moved from.";

/** The source's calls to its target, which a held target still takes. */
const TARGET_METHODS: ReadonlySet<MethodName> = new Set([
  "primary.release",
  "primary.abandon",
]);

/** A move still `locked` or `carried` this long after it started is cancelled (spec 0038, When a step fails). */
export const MOVE_LIMIT_MS = 30 * 60_000;

export const RESTARTED = "Maru Server restarted during the move.";
export const TIMED_OUT = "The move took longer than 30 minutes.";

/** The copy on the old main device is kept this long after the hand-over (spec 0038, Go back). */
export const KEEP_MS = 7 * 24 * 60 * 60_000;

/** The phases before the commit point, which a restart or the time limit cancels. */
const HOLDING: ReadonlySet<MovePhase> = new Set(["locked", "carried"]);

/** The phases in which the source refuses writes. After the hand-over it is no longer the main device. */
const REFUSING: ReadonlySet<MovePhase> = new Set([...HOLDING, "handed-over"]);

export interface MoveLockOptions {
  readonly file: string;
  /** The target's `arrival.json`. While it is held, this daemon answers reads only. */
  readonly arrivalFile?: string;
  readonly now: () => Date;
  /** Sends the passing `move` event. */
  readonly pass: (move: Move) => void;
  /** Runs after the source accepts writes again, so the scheduler can catch up. */
  readonly unlocked: () => void;
}

export interface LockRequest {
  readonly id: string;
  readonly target: { readonly device: string; readonly name: string };
  readonly reach: Reach;
}

/**
 * The source's side of a move: the record file and the one gate that refuses
 * every method outside the read list while the record holds the data.
 */
export class MoveLock {
  readonly #options: MoveLockOptions;
  #record: MoveRecord | null;
  #arrival: ArrivalRecord | null;
  readonly #arrivalFile: string | null;
  #timer: NodeJS.Timeout | null = null;

  /** Reads the record and cancels a move that a restart interrupted before the commit point. */
  constructor(options: MoveLockOptions) {
    this.#options = options;
    this.#record = readMoveRecord(options.file);
    this.#arrivalFile = options.arrivalFile ?? null;
    this.#arrival =
      this.#arrivalFile === null ? null : readArrival(this.#arrivalFile);
    if (this.#holding()) this.cancel(RESTARTED);
  }

  /** The move in progress or the last one. A hold past {@link MOVE_LIMIT_MS} is cancelled first. */
  current(): Move | null {
    this.#expire();
    if (this.#record !== null) return toMove(this.#record);
    return this.#arrival?.move ?? null;
  }

  /** The move this daemon received, while it holds the copy. */
  arrival(): ArrivalRecord | null {
    return this.#arrival?.held === true ? this.#arrival : null;
  }

  /** The text a refused write gets, or null when the source accepts writes. */
  refusal(): string | null {
    this.#expire();
    if (this.#arrival?.held === true)
      return this.#arrival.move.phase === "reverted"
        ? STOOD_DOWN
        : "This device holds a copy of the main device and waits for the hand-over.";
    const record = this.#record;
    if (record === null || !REFUSING.has(record.phase)) return null;
    return record.phase === "handed-over"
      ? `The main device moved to ${record.target.name}.`
      : `The main device is moving to ${record.target.name}.`;
  }

  /** Refuses a method that is not on the read list while the source is held. A held target still takes `primary.release`. */
  assertAllows(method: MethodName): void {
    if (isReadMethod(method)) return;
    if (TARGET_METHODS.has(method) && this.#arrival !== null) return;
    const refusal = this.refusal();
    if (refusal !== null) throw new MethodError("unavailable", refusal);
  }

  lock(request: LockRequest): Move {
    this.#expire();
    if (this.#holding())
      throw new MethodError("conflict", "another move is in progress");
    const record: MoveRecord = {
      version: 1,
      id: request.id,
      target: request.target,
      reach: request.reach,
      phase: "locked",
      startedAt: this.#options.now().toISOString(),
      handedOverAt: null,
      keepUntil: null,
      copyDeletedAt: null,
      devices: [],
      reason: null,
    };
    this.#write(record);
    this.#timer = setTimeout(() => {
      this.#expire();
    }, MOVE_LIMIT_MS);
    this.#timer.unref();
    return toMove(record);
  }

  /** The target holds the restored copy. The source stays locked until the hand-over or a cancel. */
  carried(id: string): void {
    const record = this.#record;
    if (record?.id !== id || record.phase !== "locked") return;
    this.#write({ ...record, phase: "carried" });
  }

  /** The source's record after the commit point, while it still has to finish the hand-over. */
  handedOver(): MoveRecord | null {
    return this.#record?.phase === "handed-over" ? this.#record : null;
  }

  /**
   * The commit point (spec 0038, Hand over): from here the target is the main
   * device and a restart finishes the move instead of cancelling it. The record
   * keeps every paired device key for the `moved` answer.
   */
  handOver(id: string, devices: MoveRecord["devices"]): void {
    const record = this.#record;
    if (record?.id !== id || record.phase !== "carried")
      throw new MethodError("conflict", `move ${id} is not carried`);
    this.#clearTimer();
    const now = this.#options.now();
    this.#write({
      ...record,
      phase: "handed-over",
      handedOverAt: now.toISOString(),
      keepUntil: new Date(now.getTime() + KEEP_MS).toISOString(),
      devices,
    });
  }

  /**
   * On the target: ends the hold of the move `id`, which only the source's
   * device may do. Safe to repeat. The scheduler starts on the next tick.
   */
  release(id: string, caller: string): Move {
    const arrival = this.#fromSource(id, caller);
    if (arrival.move.phase === "reverted")
      throw new MethodError("conflict", STOOD_DOWN);
    if (!arrival.held) return arrival.move;
    const move: Move = {
      ...arrival.move,
      phase: "handed-over",
      handedOverAt: this.#options.now().toISOString(),
    };
    this.#arrive({ ...arrival, held: false, move });
    this.#options.unlocked();
    return move;
  }

  /**
   * On the target, for Go back: stops acting as the main device. It keeps the
   * data and answers reads only, like a held copy. Safe to repeat.
   */
  abandon(id: string, caller: string): Move {
    const arrival = this.#fromSource(id, caller);
    if (arrival.move.phase === "reverted") return arrival.move;
    const move: Move = { ...arrival.move, phase: "reverted" };
    this.#arrive({ ...arrival, held: true, move });
    return move;
  }

  #fromSource(id: string, caller: string): ArrivalRecord {
    const arrival = this.#arrival;
    if (arrival?.move.id !== id)
      throw new MethodError("not_found", `this device holds no move ${id}`);
    if (caller !== arrival.source)
      throw new MethodError(
        "forbidden",
        "only the device the main device moved from may do this",
      );
    return arrival;
  }

  #arrive(arrival: ArrivalRecord): void {
    if (this.#arrivalFile === null)
      throw new MethodError("internal", "this daemon keeps no arrival record");
    writeArrival(this.#arrivalFile, arrival);
    this.#arrival = arrival;
    this.#options.pass(arrival.move);
  }

  /** Before the commit point: the source is the main device again and nothing it had changed. */
  cancel(reason: string): void {
    const record = this.#record;
    if (record === null || !HOLDING.has(record.phase)) return;
    this.#clearTimer();
    this.#write({ ...record, phase: "cancelled", reason });
    this.#options.unlocked();
  }

  close(): void {
    this.#clearTimer();
  }

  #holding(): boolean {
    return this.#record !== null && HOLDING.has(this.#record.phase);
  }

  #expire(): void {
    const record = this.#record;
    if (record === null || !HOLDING.has(record.phase)) return;
    if (
      this.#options.now().getTime() - Date.parse(record.startedAt) >=
      MOVE_LIMIT_MS
    )
      this.cancel(TIMED_OUT);
  }

  #write(record: MoveRecord): void {
    writeMoveRecord(this.#options.file, record);
    this.#record = record;
    this.#options.pass(toMove(record));
  }

  #clearTimer(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
