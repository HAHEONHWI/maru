import { MoveLock } from "./lock.js";

export function idleMoveLock(): MoveLock {
  return new MoveLock({
    file: "/nonexistent/maru-test.move.json",
    now: () => new Date(),
    pass: () => undefined,
    unlocked: () => undefined,
  });
}
