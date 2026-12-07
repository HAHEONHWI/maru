import { describe, expect, it } from "vitest";
import { FeatureMissingError, supports } from "./features.js";
import { METHODS } from "./methods.js";
import { VOICE_PUSH_MAX_BYTES } from "./model.js";
import { parse } from "./schema.js";

const VOICE_METHODS = ["voice.status", "voice.stt.open", "voice.stt.push", "voice.stt.close", "voice.stt.cancel"] as const;

function base64Of(bytes: number): string {
  return Buffer.alloc(bytes, 7).toString("base64");
}

describe("voice methods", () => {
  it("opens with a two-letter language or null for detection", () => {
    const open = METHODS["voice.stt.open"].params;
    expect(parse(open, { language: null }).ok).toBe(true);
    expect(parse(open, { language: "ko" }).ok).toBe(true);
    for (const language of ["kor", "KO", "k", "", "k1"]) expect(parse(open, { language }).ok, language).toBe(false);
    expect(parse(open, {}).ok).toBe(false);
  });

  it("takes at most 131,072 bytes of audio in one push", () => {
    const push = METHODS["voice.stt.push"].params;
    for (const bytes of [0, 1, 2, 3, VOICE_PUSH_MAX_BYTES - 1, VOICE_PUSH_MAX_BYTES]) {
      expect(parse(push, { session: "stt-1", audio: base64Of(bytes) }).ok, String(bytes)).toBe(true);
    }
    expect(parse(push, { session: "stt-1", audio: base64Of(VOICE_PUSH_MAX_BYTES + 1) }).ok).toBe(false);
    expect(parse(push, { session: "stt-1", audio: "A".repeat(Math.ceil(VOICE_PUSH_MAX_BYTES / 3) * 4) }).ok).toBe(false);
  });

  it("refuses audio that is not base64", () => {
    const push = METHODS["voice.stt.push"].params;
    for (const audio of ["AAA", "AA=A", "AAAA=", "AA-_", "AA A", "@@@@"]) {
      expect(parse(push, { session: "stt-1", audio }).ok, audio).toBe(false);
    }
  });

  it("reads engine names, backends, and reasons it does not know", () => {
    const status = METHODS["voice.status"].result;
    const later = { engine: "soniox", backend: "satellite", remote: true, ready: false, reason: "quota" };
    expect(parse(status, { stt: [later] }).ok).toBe(true);
    expect(parse(status, { stt: [{ ...later, reason: "" }] }).ok).toBe(false);
  });

  it("answers an empty transcript when nothing was heard", () => {
    expect(parse(METHODS["voice.stt.close"].result, { text: "", engine: "whisper-cpp" }).ok).toBe(true);
  });

  it("names the server update when the server predates voice", () => {
    const oldServer = METHODS["app.version"].result;
    const answer = parse(oldServer, { version: "0.2.0", minDesktop: "0.1.0", features: ["hello", "app.version", "websearch.get"] });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    for (const method of VOICE_METHODS) {
      expect(supports(answer.value.features ?? null, method)).toBe(false);
      expect(new FeatureMissingError({ side: "server", feature: method }).message).toBe(
        "This needs a newer Maru Server. Update Maru Server.",
      );
    }
  });
});
