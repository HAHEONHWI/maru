import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CANORA_VOCAB, normalize, phonemize } from "./g2p.js";

interface Fixture {
  text: string;
  normalized: string;
  phonemes: string;
}

const fixtures = JSON.parse(readFileSync(new URL("./g2p.fixtures.json", import.meta.url), "utf8")) as Fixture[];

describe("Canora Korean G2P", () => {
  it("knows the 114 symbols of the model vocabulary", () => {
    expect(Object.keys(CANORA_VOCAB)).toHaveLength(114);
  });

  it("has at least 150 fixtures from the Python module", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(150);
  });

  it.each(fixtures.map((fixture) => [JSON.stringify(fixture.text), fixture] as const))(
    "reads %s like the Python module",
    (_, { text, normalized, phonemes }) => {
      expect(normalize(text)).toBe(normalized);
      expect(phonemize(text)).toBe(phonemes);
    },
  );

  it("emits only symbols the model can embed", () => {
    const outside = fixtures.flatMap(({ text }) => Array.from(phonemize(text)).filter((symbol) => !Object.hasOwn(CANORA_VOCAB, symbol)));
    expect(outside).toEqual([]);
  });

  it("reads a number of 10^16 or more digit by digit, where the Python module raises IndexError", () => {
    expect(normalize("10,000,000,000,000,000원")).toBe(`일${"영".repeat(16)}원`);
  });
});
