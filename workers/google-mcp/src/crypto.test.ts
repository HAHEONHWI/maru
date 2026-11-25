import { describe, expect, it } from "vitest";
import { decryptJson, encryptJson, generatePropsKey, openForToken, sealForToken, unwrapPropsKey, wrapPropsKey } from "./crypto.js";

describe("grant encryption", () => {
  it("hides a secret until the same token unwraps the key", async () => {
    const secret = "ya29.access/token!";
    const key = await generatePropsKey();
    const sealed = await encryptJson(key, { secret });
    expect(sealed).not.toContain(secret);
    expect(await decryptJson(key, sealed)).toEqual({ secret });

    const wrapped = await wrapPropsKey("gateway-token", key);
    expect(wrapped).not.toContain(secret);
    const opened = await unwrapPropsKey("gateway-token", wrapped);
    expect(opened).not.toBeNull();
    if (opened === null) return;
    expect(await decryptJson(opened, sealed)).toEqual({ secret });
    expect(await unwrapPropsKey("other-token", wrapped)).toBeNull();
  });

  it("seals a value for one presented token", async () => {
    const sealed = await sealForToken("code-1", "gateway-refresh");
    expect(sealed).not.toContain("gateway-refresh");
    expect(await openForToken("code-1", sealed)).toBe("gateway-refresh");
    expect(await openForToken("code-2", sealed)).toBeNull();
  });
});
