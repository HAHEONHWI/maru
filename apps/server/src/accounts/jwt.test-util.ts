import { createSign, generateKeyPairSync, webcrypto, type KeyObject } from "node:crypto";

export type TestKey = {
  readonly kid: string;
  readonly alg: "RS256" | "ES256";
  readonly privateKey: KeyObject;
  readonly jwk: webcrypto.JsonWebKey & { readonly kid: string };
};

export function testKey(alg: "RS256" | "ES256", kid: string): TestKey {
  const pair =
    alg === "RS256"
      ? generateKeyPairSync("rsa", { modulusLength: 2048 })
      : generateKeyPairSync("ec", { namedCurve: "P-256" });
  const exported = pair.publicKey.export({ format: "jwk" });
  return { kid, alg, privateKey: pair.privateKey, jwk: { ...exported, kid, alg } };
}

export function signIdToken(key: TestKey, payload: Readonly<Record<string, unknown>>): string {
  const header = base64url(JSON.stringify({ alg: key.alg, kid: key.kid, typ: "JWT" }));
  const body = base64url(JSON.stringify(payload));
  const signing = `${header}.${body}`;
  const signer = createSign(key.alg === "RS256" ? "RSA-SHA256" : "SHA256");
  signer.update(signing);
  signer.end();
  const signature =
    key.alg === "RS256"
      ? signer.sign(key.privateKey)
      : signer.sign({ key: key.privateKey, dsaEncoding: "ieee-p1363" });
  return `${signing}.${signature.toString("base64url")}`;
}

function base64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}
