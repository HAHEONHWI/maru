import { MoveLock } from "./lock.js";

/** A lock with no move, for tests that build `Services` by hand. Nothing writes its file. */
export function idleMoveLock(): MoveLock {
  return new MoveLock({
    file: "/nonexistent/maru-test.move.json",
    now: () => new Date(),
    pass: () => undefined,
    unlocked: () => undefined,
  });
}
