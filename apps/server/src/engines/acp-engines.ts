import type { AcpEngineConfig } from "./acp.js";

export interface AcpSignIn {
  readonly deviceArgs: readonly string[] | null;
  readonly tokenEnv: string | null;
  readonly tokenSource?: string;
  readonly tokenFormat?: "json";
}

export interface AcpEngineEntry extends AcpEngineConfig {
  readonly signIn: AcpSignIn;
}

export const ACP_ENGINE_NAMES = ["copilot", "auggie"] as const;

export type AcpEngineName = (typeof ACP_ENGINE_NAMES)[number];

export const ACP_ENGINES: Readonly<Record<AcpEngineName, AcpEngineEntry>> = {
  copilot: {
    name: "copilot",
    label: "GitHub Copilot",
    command: ["copilot", "--acp"],
    installDirs: ["~/.local/share/gh/copilot"],
    versionArgs: ["--version"],
    signIn: { deviceArgs: ["login", "--device-code"], tokenEnv: "COPILOT_GITHUB_TOKEN" },
  },
  auggie: {
    name: "auggie",
    label: "Auggie",
    command: ["auggie", "--acp"],
    versionArgs: ["--version"],
    signIn: {
      deviceArgs: null,
      tokenEnv: "AUGMENT_SESSION_AUTH",
      tokenSource: "the session JSON that auggie token print shows",
      tokenFormat: "json",
    },
  },
};

export function acpEngineName(engine: string | null | undefined): AcpEngineName | null {
  if (engine === null || engine === undefined) return null;
  return ACP_ENGINE_NAMES.find((name) => name === engine) ?? null;
}

export function acpEngineEntry(engine: string | null | undefined): AcpEngineEntry | null {
  const name = acpEngineName(engine);
  return name === null ? null : ACP_ENGINES[name];
}
