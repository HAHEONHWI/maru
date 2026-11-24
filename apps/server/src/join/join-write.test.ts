import { describe, expect, it } from "vitest";
import { createJoinWriter } from "./join-write.js";

interface Saved {
  readonly primary: string;
  readonly lastSeq: number | null;
}

const ORIGINAL: Saved = { primary: "ws://127.0.0.1:1/", lastSeq: null };
const FOLLOWED = "ws://127.0.0.1:2/";

describe("join.json writes", () => {
  it("keeps the followed primary when a cursor save was already queued", async () => {
    const written: Saved[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let blocked = true;
    const writer = createJoinWriter(async (record) => {
      if (blocked) {
        blocked = false;
        await gate;
      }
      written.push(record);
    }, ORIGINAL);

    const saving = writer.saveSeq(4);
    const followed = writer.edit((record) => ({ ...record, primary: FOLLOWED, lastSeq: 4 }));
    release();
    await saving;
    await followed;

    expect(writer.current()).toEqual({ primary: FOLLOWED, lastSeq: 4 });
    expect(written.at(-1)).toEqual({ primary: FOLLOWED, lastSeq: 4 });
  });

  it("keeps the new primary when a cursor save runs after a follow", async () => {
    const writer = createJoinWriter(() => Promise.resolve(), ORIGINAL);
    await writer.edit((record) => ({ ...record, primary: FOLLOWED, lastSeq: 3 }));
    await writer.saveSeq(5);
    expect(writer.current()).toEqual({ primary: FOLLOWED, lastSeq: 5 });
  });

  it("does not move the cursor backwards over a follow", async () => {
    const writer = createJoinWriter(() => Promise.resolve(), ORIGINAL);
    await writer.edit((record) => ({ ...record, primary: FOLLOWED, lastSeq: 8 }));
    await writer.saveSeq(2);
    expect(writer.current()).toEqual({ primary: FOLLOWED, lastSeq: 8 });
  });
});
