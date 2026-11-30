import { describe, expect, it } from "vitest";
import {
  parseJson,
  parseRequestFrame,
  parseServerFrame,
  PROTOCOL_VERSION,
} from "./frames.js";
import type { MethodName } from "./methods.js";
import { sampleBot } from "./test/samples.js";

const pending = new Map<number, MethodName>([
  [1, "hello"],
  [7, "bot.list"],
  [8, "settings.get"],
]);
const methodOf = (id: number) => pending.get(id);

describe("request frames", () => {
  it("accepts a known method with valid params", () => {
    const frame = { id: 7, method: "conversation.markRead", params: { conversation: "conv-main", seq: 3 } };
    expect(parseRequestFrame(frame)).toEqual({ ok: true, value: frame });
  });

  it("answers a broken envelope with bad_frame and keeps the id when it can", () => {
    expect(parseRequestFrame({ id: 7, method: "bot.list" })).toMatchObject({ ok: false, code: "bad_frame", id: 7 });
    expect(parseRequestFrame({ method: "bot.list", params: {} })).toMatchObject({ ok: false, code: "bad_frame", id: null });
    expect(parseRequestFrame({ id: -1, method: "bot.list", params: {} })).toMatchObject({ code: "bad_frame", id: null });
    expect(parseRequestFrame("bot.list")).toMatchObject({ ok: false, code: "bad_frame", id: null });
  });

  it("rejects an unknown field on the envelope", () => {
    const result = parseRequestFrame({ id: 1, method: "bot.list", params: {}, extra: true });
    expect(result).toMatchObject({ ok: false, code: "bad_frame", id: 1 });
  });

  it("answers an unknown method with unknown_method", () => {
    expect(parseRequestFrame({ id: 2, method: "not.a.method", params: {} })).toMatchObject({
      ok: false,
      code: "unknown_method",
      id: 2,
    });
    expect(parseRequestFrame({ id: 2, method: "toString", params: {} })).toMatchObject({ code: "unknown_method" });
    expect(parseRequestFrame({ id: 4, method: "note.list", params: {} })).toMatchObject({ code: "unknown_method" });
    expect(parseRequestFrame({ id: 5, method: "note.update", params: {} })).toMatchObject({ code: "unknown_method" });
  });

  it("answers bad params with invalid_params and the field path", () => {
    const result = parseRequestFrame({ id: 3, method: "hello", params: { protocol: 1.5, device: "d", signature: "s", lastSeq: null } });
    expect(result).toMatchObject({ ok: false, code: "invalid_params", id: 3 });
    if (!result.ok) expect(result.issues).toContainEqual({ path: "params.protocol", message: "must be an integer" });
  });

  it("refuses Full access without a well-formed confirmation value", () => {
    const result = parseRequestFrame({
      id: 4,
      method: "settings.update",
      params: { key: "k", permission: "full", confirm: "yes" },
    });
    expect(result).toMatchObject({ ok: false, code: "invalid_params" });
  });
});

describe("server frames", () => {
  it("parses an event", () => {
    const frame = { event: "bot", seq: 9, data: { change: "upsert", bot: sampleBot } };
    expect(parseServerFrame(frame, methodOf, "closed")).toEqual({ ok: true, value: { kind: "event", frame } });
  });

  it("rejects an unknown event and bad event data", () => {
    expect(parseServerFrame({ event: "worker", seq: 1, data: {} }, methodOf, "closed").ok).toBe(false);
    expect(parseServerFrame({ event: "note", seq: 1, data: { change: "delete", id: "note-1" } }, methodOf, "closed").ok).toBe(false);
    expect(parseServerFrame({ event: "note.update", seq: 1, data: { id: "note-1", update: "AQ", origin: "dev-1" } }, methodOf, "closed").ok).toBe(false);
    const result = parseServerFrame({ event: "read", seq: 1, data: { conversation: "c", readSeq: -1, unread: 0 } }, methodOf, "closed");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.path).toBe("data.readSeq");
  });

  it("checks a result against the method of its pending request", () => {
    const ok = parseServerFrame({ id: 7, ok: true, result: { bots: [], conversations: [] } }, methodOf, "closed");
    expect(ok).toMatchObject({ ok: true, value: { kind: "response", method: "bot.list" } });
    const wrong = parseServerFrame({ id: 8, ok: true, result: { bots: [], conversations: [] } }, methodOf, "closed");
    expect(wrong.ok).toBe(false);
  });

  it("parses an error response", () => {
    const frame = { id: 7, ok: false, error: { code: "version_mismatch", message: "server speaks 1" } };
    expect(parseServerFrame(frame, methodOf, "closed")).toEqual({
      ok: true,
      value: { kind: "response", method: "bot.list", frame },
    });
  });

  it("rejects a response with no pending request, an unknown error code, or both result and error", () => {
    expect(parseServerFrame({ id: 99, ok: true, result: {} }, methodOf, "closed").ok).toBe(false);
    expect(parseServerFrame({ id: 7, ok: false, error: { code: "teapot", message: "" } }, methodOf, "closed").ok).toBe(false);
    expect(
      parseServerFrame({ id: 7, ok: false, result: {}, error: { code: "internal", message: "" } }, methodOf, "closed").ok,
    ).toBe(false);
    expect(parseServerFrame({ id: 7, ok: true }, methodOf, "closed").ok).toBe(false);
    expect(parseServerFrame({ id: 7, ok: true, result: { bots: [], conversations: [] }, extra: 1 }, methodOf, "closed").ok).toBe(false);
  });
});

describe("server frames from a newer server", () => {
  const helloBeforeDataId = { id: 1, ok: true, result: { device: "dev-1", eventSeq: 4 } };
  const helloFromLater = { id: 1, ok: true, result: { device: "dev-1", eventSeq: 4, dataId: "data-1", region: "later" } };
  const botFromLater = {
    event: "bot",
    seq: 9,
    data: { change: "upsert", bot: { ...sampleBot, account: { id: "acct-1" } }, origin: "later" },
    trace: "later",
  };
  const listFromLater = { id: 7, ok: true, result: { bots: [{ ...sampleBot, later: true }], conversations: [], cursor: "x" }, took: 3 };

  it("reads fields it does not know when open, and keeps the fields it knows", () => {
    expect(parseServerFrame(helloBeforeDataId, methodOf, "open").ok).toBe(true);
    expect(parseServerFrame(helloFromLater, methodOf, "open")).toMatchObject({
      ok: true,
      value: { kind: "response", method: "hello", frame: { result: { device: "dev-1", eventSeq: 4, dataId: "data-1" } } },
    });
    expect(parseServerFrame(botFromLater, methodOf, "open")).toMatchObject({
      ok: true,
      value: { kind: "event", frame: { event: "bot", seq: 9, data: { bot: { id: sampleBot.id } } } },
    });
    expect(parseServerFrame(listFromLater, methodOf, "open")).toMatchObject({ ok: true, value: { kind: "response", method: "bot.list" } });
  });

  it("refuses the same frames when closed", () => {
    expect(parseServerFrame(helloFromLater, methodOf, "closed")).toEqual({
      ok: false,
      issues: [{ path: "result.region", message: "unknown field" }],
    });
    expect(parseServerFrame(botFromLater, methodOf, "closed").ok).toBe(false);
    expect(parseServerFrame(listFromLater, methodOf, "closed").ok).toBe(false);
  });

  it("passes over an event it does not know when open", () => {
    const frame = { event: "later.thing", seq: 10, data: { any: 1 } };
    expect(parseServerFrame(frame, methodOf, "open")).toEqual({ ok: true, value: { kind: "unknown event", event: "later.thing", seq: 10 } });
    expect(parseServerFrame(frame, methodOf, "closed").ok).toBe(false);
  });

  it("still refuses a known field with a bad value, or a missing one, when open", () => {
    const bad = parseServerFrame({ event: "read", seq: 1, data: { conversation: "c", readSeq: -1, unread: 0, later: 1 } }, methodOf, "open");
    expect(bad).toEqual({ ok: false, issues: [{ path: "data.readSeq", message: "must be between 0 and 9007199254740991" }] });
    expect(parseServerFrame({ id: 1, ok: true, result: { device: "dev-1", later: 1 } }, methodOf, "open")).toEqual({
      ok: false,
      issues: [{ path: "result.eventSeq", message: "is required" }],
    });
  });
});

describe("protocol basics", () => {
  it("has one integer version", () => {
    expect(Number.isSafeInteger(PROTOCOL_VERSION)).toBe(true);
  });

  it("parses JSON text and reports text that is not JSON", () => {
    expect(parseJson('{"id":1}')).toEqual({ ok: true, value: { id: 1 } });
    expect(parseJson("{").ok).toBe(false);
  });
});
