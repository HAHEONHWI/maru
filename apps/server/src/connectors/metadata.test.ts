import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseClientMetadata } from "@chaeyn/maru-sign-in";

const metadataPath = new URL("../../oauth/client-metadata.json", import.meta.url);

describe("connector client metadata", () => {
  it("parses the published loopback document", () => {
    const document: unknown = JSON.parse(readFileSync(metadataPath, "utf8"));
    expect(parseClientMetadata(document)).toEqual({
      clientId: "https://google.maru.chaeyn.com/oauth/client-metadata.json",
      redirectUris: ["http://127.0.0.1/oauth/callback", "http://localhost/oauth/callback"],
    });
  });

  it.skipIf(process.env.MARU_OAUTH_METADATA_FETCH !== "1")("matches the site when MARU_OAUTH_METADATA_FETCH=1", async () => {
    const response = await fetch("https://google.maru.chaeyn.com/oauth/client-metadata.json");
    expect(response.ok).toBe(true);
    const remote: unknown = await response.json();
    expect(remote).toEqual(JSON.parse(readFileSync(metadataPath, "utf8")));
  });
});
