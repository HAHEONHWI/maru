export interface Pinned {
  readonly name: string;
  readonly url: string;
  readonly bytes: number;
  readonly digest: { readonly algorithm: "sha256" | "sha512"; readonly hex: string };
  readonly to: string;
  readonly unpack?: { readonly strip: number; readonly members?: readonly string[] };
}

export const NANO_DIR = "cohere-nano";
export const RUNTIME_DIR = "runtime";
export const SHERPA_DIR = "sherpa-onnx";
export const SUPERTONIC_DIR = "supertonic";
export const NANO_FILES = ["preprocessor.onnx", "encoder.int8.onnx", "decoder.int8.onnx", "vocab.txt"] as const;

const NANO = "https://huggingface.co/AugmentedHearing/cohere-transcribe-2.0-nano-onnx/resolve/c0ae7fc1dd08f12e7bc4a381a08b271e0e9a7632";
const SHERPA = "https://github.com/k2-fsa/sherpa-onnx/releases/download";

const sha256 = (hex: string) => ({ algorithm: "sha256", hex }) as const;
const sha512 = (hex: string) => ({ algorithm: "sha512", hex }) as const;

const nano = (name: (typeof NANO_FILES)[number], bytes: number, hex: string): Pinned => ({
  name,
  url: `${NANO}/${name}`,
  bytes,
  digest: sha256(hex),
  to: `${NANO_DIR}/${name}`,
});

const COMMON: readonly Pinned[] = [
  nano("preprocessor.onnx", 1_190_501, "af35125d4b94b6425f222d1d85c11fe839b66c709770177ad1c174ce347d548d"),
  nano("encoder.int8.onnx", 569_336_058, "b06b9cb352dad7695657fd8e37c3d11f4a156e87297aaf41b208bbe8d72b6b98"),
  nano("decoder.int8.onnx", 152_210_239, "ded4bc9fe0c527307fd2a14413a23a423ce09e5fc6e987dff6209898acca3ce6"),
  nano("vocab.txt", 207_432, "21ab6cd6f8e45f78021764f2e904e66434ff3a82508463a7f0a218eada320899"),
  {
    name: "onnxruntime-common",
    url: "https://registry.npmjs.org/onnxruntime-common/-/onnxruntime-common-1.31.1.tgz",
    bytes: 72_322,
    digest: sha512("17e9e760d890b66349f7957a47f8ac049aa2569740342aec30483539a17e0646e5dc602dcd62d1ecd835ecb77442d62d609ca8b4e1cf2733909f563a3cb663a6"),
    to: `${RUNTIME_DIR}/node_modules/onnxruntime-common`,
    unpack: { strip: 1 },
  },
  {
    name: "Supertonic 3",
    url: `${SHERPA}/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2`,
    bytes: 128_774_318,
    digest: sha256("82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427"),
    to: SUPERTONIC_DIR,
    unpack: { strip: 1 },
  },
];

const ORT_NODE = {
  name: "onnxruntime-node",
  url: "https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-1.31.1.tgz",
  bytes: 115_391_311,
  digest: sha512("8a39d28216c31d559a4369c33e655c70f9421c8f241f5331d5a2786bfab344fd7a6c1715b3813712a6502990a48569dba8dd6db905b16a08a616d0e96cf61843"),
  to: `${RUNTIME_DIR}/node_modules/onnxruntime-node`,
} as const;

const ortNode = (platform: string): Pinned => ({
  ...ORT_NODE,
  unpack: { strip: 1, members: ["package/package.json", "package/dist", `package/bin/napi-v6/${platform}`] },
});

const PLATFORMS: Readonly<Record<string, readonly Pinned[]>> = {
  "linux-x64": [
    ...COMMON,
    ortNode("linux/x64"),
    {
      name: "sherpa-onnx",
      url: `${SHERPA}/v2.0.3/sherpa-onnx-v2.0.3-linux-x64-shared.tar.bz2`,
      bytes: 29_936_514,
      digest: sha256("615b1bf0140bf09051c15fde6579e48543696352ebd477217d2e69b49d9aec13"),
      to: SHERPA_DIR,
      unpack: { strip: 1 },
    },
  ],
  "darwin-arm64": [
    ...COMMON,
    ortNode("darwin/arm64"),
    {
      name: "sherpa-onnx",
      url: `${SHERPA}/v2.0.3/sherpa-onnx-v2.0.3-osx-arm64-shared.tar.bz2`,
      bytes: 21_914_267,
      digest: sha256("14afb4ed15dc4f376c69be5a795039824e47f5ffcfc2488556f796ecaf420d07"),
      to: SHERPA_DIR,
      unpack: { strip: 1 },
    },
  ],
};

export function pinnedFor(platform: NodeJS.Platform, arch: string): readonly Pinned[] | null {
  return PLATFORMS[`${platform}-${arch}`] ?? null;
}
