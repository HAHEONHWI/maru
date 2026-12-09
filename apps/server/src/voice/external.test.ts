import { describe, expect, it } from "vitest";
import { sentenceLanguage } from "./external.js";

describe("external text-to-speech", () => {
  it("names the language of each sentence from its script", () => {
    expect(sentenceLanguage("회의는 세 시입니다.")).toBe("ko");
    expect(sentenceLanguage("こんにちは")).toBe("ja");
    expect(sentenceLanguage("カタカナ")).toBe("ja");
    expect(sentenceLanguage("Meeting at 3 with 김 팀장.")).toBe("ko");
    expect(sentenceLanguage("Bonjour.")).toBe("en");
  });
});
