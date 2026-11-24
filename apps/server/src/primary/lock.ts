import {
  isReadMethod,
  type MethodName,
  type Move,
  type MovePhase,
  type Reach,
} from "@chaeyn/maru-protocol";
import { MethodError } from "../protocol/errors.js";
import { readArrival, type ArrivalRecord } from "./arrival.js";
import {
  readMoveRecord,
  toMove,
  writeMoveRecord,
  type MoveRecord,
} from "./record.js";

/** A move still `locked` or `carried` this long after it started is cancelled (spec 0038, When a step fails). */
export const MOVE_LIMIT_MS = 30 * 60_000;

export const RESTARTED = "Maru Server restarted during the move.";
export const TIMED_OUT = "The move took longer than 30 minutes.";

/** The phases in which the source refuses writes. */
const HOLDING: ReadonlySet<MovePhase> = new Set(["locked", "carried"]);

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
  readonly #arrival: ArrivalRecord | null;
  #timer: NodeJS.Timeout | null = null;

  /** Reads the record and cancels a move that a restart interrupted before the commit point. */
  constructor(options: MoveLockOptions) {
    this.#options = options;
    this.#record = readMoveRecord(options.file);
    this.#arrival =
      options.arrivalFile === undefined
        ? null
        : readArrival(options.arrivalFile);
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
      return "This device holds a copy of the main device and waits for the hand-over.";
    if (!this.#holding() || this.#record === null) return null;
    return `The main device is moving to ${this.#record.target.name}.`;
  }

  /** Refuses a method that is not on the read list while the source is held. */
  assertAllows(method: MethodName): void {
    if (isReadMethod(method)) return;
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
