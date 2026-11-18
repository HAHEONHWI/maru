import { writeFileSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import {
  APPEND_EVENT_SQL,
  DEFAULT_BUSY_TIMEOUT_MS,
  appendEvent,
  eventsAfter,
  migrate,
  openDatabase,
  type NewEvent,
  type StoredEvent,
} from "./database.js";
import { removeTempDirs, tempDatabaseFile } from "./temp-database.test-util.js";

afterEach(() => {
  removeTempDirs();
});

const WRITER_SOURCE = `
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(workerData.filename, {
  enableForeignKeyConstraints: true,
  timeout: workerData.timeoutMs,
});
db.exec("PRAGMA journal_mode = WAL");
const insert = db.prepare(workerData.sql);
const stored = [];
for (const event of workerData.events) {
  const row = insert.get(event.type, event.ref, event.createdAt);
  stored.push({
    seq: row.seq,
    type: row.type,
    ref: row.ref,
    createdAt: row.created_at,
  });
}
db.close();
parentPort.postMessage(stored);
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readWorkerEvents(message: unknown): StoredEvent[] {
  if (!Array.isArray(message)) throw new Error("writer returned a non-array");
  return message.map((item) => {
    if (!isRecord(item)) throw new Error("writer row is not an object");
    const { seq, type, ref, createdAt } = item;
    if (typeof seq !== "number" || !Number.isSafeInteger(seq)) {
      throw new Error("writer seq is not an integer");
    }
    if (typeof type !== "string") throw new Error("writer type is not text");
    if (ref !== null && typeof ref !== "string") throw new Error("writer ref is not text");
    if (typeof createdAt !== "string") throw new Error("writer createdAt is not text");
    return { seq, type, ref, createdAt };
  });
}

/** Second connection. Runs the same insert `appendEvent` prepares. */
function writeInWorker(filename: string, events: readonly NewEvent[]): Promise<StoredEvent[]> {
  const workerPath = path.join(path.dirname(filename), "writer.mjs");
  writeFileSync(workerPath, WRITER_SOURCE);
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, {
      execArgv: [],
      workerData: {
        filename,
        timeoutMs: DEFAULT_BUSY_TIMEOUT_MS,
        sql: APPEND_EVENT_SQL,
        events,
      },
    });
    worker.once("message", (message: unknown) => {
      try {
        resolve(readWorkerEvents(message));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("writer returned an unreadable payload"));
      }
    });
    worker.once("error", reject);
  });
}

function eventsOf(prefix: string, count: number): NewEvent[] {
  const events: NewEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    events.push({
      type: prefix,
      ref: `${prefix}-${String(index)}`,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  }
  return events;
}

function refsInOrder(events: readonly StoredEvent[], type: string): string[] {
  const refs: string[] = [];
  for (const event of events) {
    if (event.type === type && event.ref !== null) refs.push(event.ref);
  }
  return refs;
}

describe("events log", () => {
  it("reads everything after seq in order when two writers append", async () => {
    const filename = tempDatabaseFile();
    const db = openDatabase(filename);
    try {
      migrate(db);
      const baseline = appendEvent(db, {
        type: "baseline",
        ref: "start",
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      const writerA = eventsOf("writer-a", 40);
      const writerB = eventsOf("writer-b", 40);

      const reader = openDatabase(filename);
      try {
        const pendingB = writeInWorker(filename, writerB);
        const writtenA: StoredEvent[] = [];
        let snapshot: StoredEvent[] = [];
        for (const event of writerA) {
          writtenA.push(appendEvent(db, event));
          if (writtenA.length === 10) snapshot = eventsAfter(reader, baseline.seq);
        }
        const writtenB = await pendingB;

        const rows = eventsAfter(reader, baseline.seq);
        const snapshotMax = snapshot.at(-1)?.seq ?? baseline.seq;
        expect(snapshot.length).toBeGreaterThanOrEqual(10);
        expect(rows.filter((event) => event.seq <= snapshotMax)).toEqual(snapshot);
        expect(rows.some((event) => event.ref === "start")).toBe(false);
        expect(rows).toHaveLength(writerA.length + writerB.length);

        const seqs = rows.map((event) => event.seq);
        expect(new Set(seqs).size).toBe(seqs.length);
        for (let index = 1; index < seqs.length; index += 1) {
          const previous = seqs[index - 1];
          const current = seqs[index];
          expect(previous).toBeTypeOf("number");
          expect(current).toBeTypeOf("number");
          if (previous === undefined || current === undefined) {
            throw new Error("missing seq");
          }
          expect(current).toBeGreaterThan(previous);
        }

        expect(refsInOrder(rows, "writer-a")).toEqual(writerA.map((event) => event.ref));
        expect(refsInOrder(rows, "writer-b")).toEqual(writerB.map((event) => event.ref));
        expect(refsInOrder(writtenA, "writer-a")).toEqual(refsInOrder(rows, "writer-a"));
        expect(refsInOrder(writtenB, "writer-b")).toEqual(refsInOrder(rows, "writer-b"));

        const middle = rows[Math.floor(rows.length / 2)];
        if (middle === undefined) throw new Error("expected events");
        expect(eventsAfter(reader, middle.seq)).toEqual(rows.filter((event) => event.seq > middle.seq));
        expect(eventsAfter(reader, rows.at(-1)?.seq ?? baseline.seq)).toEqual([]);
      } finally {
        reader.close();
      }
    } finally {
      db.close();
    }
  });
});
