import { createHash } from "node:crypto";

// SHA-256 of every guideline a catalog connector has shipped with, the current one included.
// A stored guideline that matches one of these came from the catalog, so an update may replace it.
// catalog-guidelines.test.ts fails until a changed guideline is added here.
export const SHIPPED_GUIDELINES: Readonly<Record<string, readonly string[]>> = {
  "calendar": [
    "287fd0fe8472c7224181c2c9d0f54a147caea38b571b292ea87363490599fec0",
    "3e72a58931698ad66a7e90f436c00e2bae025fc2951ff2e8f76e268a7885416c",
  ],
  "calendar-mcp": [
    "3e72a58931698ad66a7e90f436c00e2bae025fc2951ff2e8f76e268a7885416c",
  ],
  "cloudflare": [
    "7927c7a098d3cc01c84053e5d729821f8945563ba212380dbad152faac568d67",
    "fbb02571cadac799cc7437e87b99e92e2490444c807955d00f3ad0c9d40b19db",
  ],
  "drive": [
    "181d25706a54c0b0a67bcc97110cf1d5b19b50c875a2a8c7b3c4c62fd43cd1ee",
    "cafdc2ebc2210d086e13a3b33564785c36b040ad1470ab282436459dab3abdc0",
  ],
  "drive-mcp": [
    "cafdc2ebc2210d086e13a3b33564785c36b040ad1470ab282436459dab3abdc0",
  ],
  "figma": [
    "4806afd7003f828d5f5df0b7c4f33b88d9f91a43983164430c9881f1fad94760",
    "6dd5456a7407ee6fa4d8feab415fa966c5b94ad65ffbc205b17706a2e4c1c6d3",
    "d5c032470a460f28d1c795f6ade26bb2cef70143c7ab346ecc5afb434a1afc42",
  ],
  "figma-token": [
    "d5c032470a460f28d1c795f6ade26bb2cef70143c7ab346ecc5afb434a1afc42",
  ],
  "flow": [
    "36edb493c0c22a46b3ed8d362fe219092790bce1a40e287806bb469a46ffb669",
    "70ecf2ec129993ce32f79704d192b7962e5fbf5430305d79a5f898003f0fc978",
  ],
  "github": [
    "2021164a03a6ee5bc3147850fa2b1a06f32bf2841af2de2fd81eec308742cce5",
    "66437ed8cd12932ad354696e3c4550248c43d49fa7c33ae0d5e278a1008ea612",
  ],
  "gmail": [
    "8ad46f3197bc155b430fbdddfc74da99c8c32965cfa6d252a0a57865accf3962",
    "9da2147fc0c421c69e47c6cd75177aa9bba007c56c4937c260ebbe987103e42a",
  ],
  "gmail-mcp": [
    "9da2147fc0c421c69e47c6cd75177aa9bba007c56c4937c260ebbe987103e42a",
  ],
  "icloud": [
    "14352d7f6b10905e84be17ac079559ebe312891e6409dd03348b06ca138c4248",
    "f71b64bd5259022e97d76360e28658a44318f5ee99d1f093d7adcf3c1a250d91",
  ],
  "icloud-mac": [
    "6431a2940d2bfb99e323f787ee9ecce308ed0778a00847963563584775f97b3e",
    "93aafc7f9a37e4c4b388b4333456f454e7c3295017df889fffa2cd3f51aeaba7",
  ],
  "iphone": [
    "96a997ef1ffc6651136a10ff2c06acddd987b6973cbe0aa7544b3767d56d5886",
  ],
  "notion": [
    "15757c1e2f2a92ba62c6991121aecc9e2ae1c557433f7a3e14890f26aa45898b",
    "e51493995c88958bbd9dae244957ddd472aecc4ad3dbdc7af790cae1cc114773",
  ],
  "slack": [
    "2af61ded93ec5e4225b99ad7d418dd0004e7aebf23773ee53578b8adec199bc7",
    "69d4c06d9b0e2a1a4cc7d16e41b738636cb2b491de5c9e5a73726d162963da05",
  ],
};

export function guidelineHash(guidelines: string): string {
  return createHash("sha256").update(guidelines).digest("hex");
}

export function shippedGuideline(connectorId: string, guidelines: string): boolean {
  return SHIPPED_GUIDELINES[connectorId]?.includes(guidelineHash(guidelines)) ?? false;
}
