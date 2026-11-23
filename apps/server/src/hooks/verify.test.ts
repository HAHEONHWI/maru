import { describe, expect, it } from "vitest";
import { sign, verifySignature, type HookHeaders, type HookKind } from "./verify.js";

const SECRET = "test-hook-secret-0123456789abcdef";
const OTHER = "test-hook-secret-fedcba9876543210";
const BODY = Buffer.from('{"action":"opened","number":7}');
const NOW_MS = Date.parse("2026-01-02T03:04:05.000Z");
const STAMP = String(Math.floor(NOW_MS / 1000));

function slackHeaders(secret: string, stamp: string, body: Buffer): HookHeaders {
  return {
    "x-slack-request-timestamp": stamp,
    "x-slack-signature": `v0=${sign(secret, Buffer.concat([Buffer.from(`v0:${stamp}:`), body]))}`,
  };
}

interface Case {
  readonly name: string;
  readonly kind: HookKind;
  readonly headers: HookHeaders;
  readonly body?: Buffer;
  readonly ok: boolean;
}

const cases: readonly Case[] = [
  { name: "generic accepts the right secret", kind: "generic", headers: { "x-maru-signature": `sha256=${sign(SECRET, BODY)}` }, ok: true },
  { name: "generic refuses a wrong secret", kind: "generic", headers: { "x-maru-signature": `sha256=${sign(OTHER, BODY)}` }, ok: false },
  {
    name: "generic refuses a changed body",
    kind: "generic",
    headers: { "x-maru-signature": `sha256=${sign(SECRET, BODY)}` },
    body: Buffer.from('{"action":"opened","number":8}'),
    ok: false,
  },
  { name: "generic refuses a missing header", kind: "generic", headers: {}, ok: false },
  { name: "generic refuses a header with no prefix", kind: "generic", headers: { "x-maru-signature": sign(SECRET, BODY) }, ok: false },
  { name: "generic refuses a short signature", kind: "generic", headers: { "x-maru-signature": "sha256=abcd" }, ok: false },
  {
    name: "generic refuses upper-case hex",
    kind: "generic",
    headers: { "x-maru-signature": `sha256=${sign(SECRET, BODY).toUpperCase()}` },
    ok: false,
  },
  { name: "generic does not read the GitHub header", kind: "generic", headers: { "x-hub-signature-256": `sha256=${sign(SECRET, BODY)}` }, ok: false },
  { name: "github accepts the right secret", kind: "github", headers: { "x-hub-signature-256": `sha256=${sign(SECRET, BODY)}` }, ok: true },
  {
    name: "github reads the first value of a repeated header",
    kind: "github",
    headers: { "x-hub-signature-256": [`sha256=${sign(SECRET, BODY)}`, "sha256=00"] },
    ok: true,
  },
  { name: "github refuses a wrong secret", kind: "github", headers: { "x-hub-signature-256": `sha256=${sign(OTHER, BODY)}` }, ok: false },
  {
    name: "github refuses a changed body",
    kind: "github",
    headers: { "x-hub-signature-256": `sha256=${sign(SECRET, BODY)}` },
    body: Buffer.concat([BODY, Buffer.from(" ")]),
    ok: false,
  },
  { name: "github refuses a missing header", kind: "github", headers: {}, ok: false },
  { name: "github does not read the Maru header", kind: "github", headers: { "x-maru-signature": `sha256=${sign(SECRET, BODY)}` }, ok: false },
  { name: "slack accepts the right secret", kind: "slack", headers: slackHeaders(SECRET, STAMP, BODY), ok: true },
  { name: "slack refuses a wrong secret", kind: "slack", headers: slackHeaders(OTHER, STAMP, BODY), ok: false },
  {
    name: "slack refuses a changed body",
    kind: "slack",
    headers: slackHeaders(SECRET, STAMP, BODY),
    body: Buffer.from('{"action":"closed","number":7}'),
    ok: false,
  },
  { name: "slack accepts a timestamp five minutes old", kind: "slack", headers: slackHeaders(SECRET, String(Number(STAMP) - 300), BODY), ok: true },
  { name: "slack refuses a stale timestamp", kind: "slack", headers: slackHeaders(SECRET, String(Number(STAMP) - 301), BODY), ok: false },
  { name: "slack refuses a timestamp from the future", kind: "slack", headers: slackHeaders(SECRET, String(Number(STAMP) + 301), BODY), ok: false },
  {
    name: "slack refuses a missing timestamp",
    kind: "slack",
    headers: { "x-slack-signature": slackHeaders(SECRET, STAMP, BODY)["x-slack-signature"] },
    ok: false,
  },
  {
    name: "slack refuses a timestamp that is not a number",
    kind: "slack",
    headers: { ...slackHeaders(SECRET, STAMP, BODY), "x-slack-request-timestamp": `${STAMP}.5` },
    ok: false,
  },
  {
    name: "slack refuses a signature made for another timestamp",
    kind: "slack",
    headers: { ...slackHeaders(SECRET, String(Number(STAMP) - 10), BODY), "x-slack-request-timestamp": STAMP },
    ok: false,
  },
  { name: "slack refuses a missing signature", kind: "slack", headers: { "x-slack-request-timestamp": STAMP }, ok: false },
  {
    name: "slack refuses a body signature without the timestamp",
    kind: "slack",
    headers: { "x-slack-request-timestamp": STAMP, "x-slack-signature": `v0=${sign(SECRET, BODY)}` },
    ok: false,
  },
];

describe("hook signatures", () => {
  it.each(cases)("$name", ({ kind, headers, body, ok }) => {
    expect(verifySignature({ kind, secret: SECRET, headers, body: body ?? BODY, nowMs: NOW_MS })).toBe(ok);
  });

  it("signs the raw bytes, not the parsed JSON", () => {
    const spaced = Buffer.from('{ "action": "opened", "number": 7 }');
    const headers = { "x-maru-signature": `sha256=${sign(SECRET, spaced)}` };
    expect(verifySignature({ kind: "generic", secret: SECRET, headers, body: spaced, nowMs: NOW_MS })).toBe(true);
    expect(verifySignature({ kind: "generic", secret: SECRET, headers, body: BODY, nowMs: NOW_MS })).toBe(false);
  });

  it("matches the documented HMAC-SHA256 construction", () => {
    expect(sign("key", "The quick brown fox jumps over the lazy dog")).toBe(
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    );
  });
});
