import { describe, expectTypeOf, it } from "vitest";
import type { EventData } from "./events.js";
import type { RequestFrame } from "./frames.js";
import type { Params, Result } from "./methods.js";
import type { Message } from "./model.js";

describe("inferred types", () => {
  it("keeps params and results exact", () => {
    expectTypeOf<Params<"account.test">>().toEqualTypeOf<{ readonly id: string }>();
    expectTypeOf<Result<"conversation.markRead">>().toEqualTypeOf<{ readonly readSeq: number; readonly unread: number }>();
    expectTypeOf<Params<"model.list">>().toEqualTypeOf<{ readonly account?: string }>();
    expectTypeOf<Result<"account.test">>().toEqualTypeOf<
      { readonly outcome: "ok" } | { readonly outcome: "failed"; readonly error: string }
    >();
  });

  it("narrows tagged unions and request frames", () => {
    expectTypeOf<Extract<Message, { kind: "step" }>["status"]>().toEqualTypeOf<"running" | "done" | "failed" | "denied">();
    expectTypeOf<EventData<"bot">>().toHaveProperty("change").toEqualTypeOf<"upsert" | "delete">();
    expectTypeOf<Extract<RequestFrame, { method: "hello" }>["params"]["lastSeq"]>().toEqualTypeOf<number | null>();
  });
});
