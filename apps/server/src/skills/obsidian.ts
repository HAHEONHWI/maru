import { execFileSync } from "node:child_process";

export const OBSIDIAN_CLI_SKILL = "obsidian-cli";

const CHECK_MS = 30_000;

let checked: { readonly at: number; readonly running: boolean } | null = null;

export interface ObsidianProbe {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => number;
  readonly running: () => boolean;
}

const systemProbe: ObsidianProbe = {
  platform: process.platform,
  env: process.env,
  now: () => Date.now(),
  running: () => {
    try {
      execFileSync("pgrep", ["-x", "Obsidian"], { stdio: "ignore", timeout: 2000 });
      return true;
    } catch {
      return false;
    }
  },
};

export function skillShown(name: string, probe: ObsidianProbe = systemProbe): boolean {
  if (name !== OBSIDIAN_CLI_SKILL) return true;
  if (probe.platform !== "darwin" || probe.env["MARU_VAULT_GUARD"] === "1") return false;
  const now = probe.now();
  if (checked === null || now - checked.at > CHECK_MS) checked = { at: now, running: probe.running() };
  return checked.running;
}

export function forgetObsidianCheck(): void {
  checked = null;
}
