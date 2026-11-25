import type { CommandResult } from "./runner.js";
import type { DesktopContext } from "./session.js";
import { planMacTool } from "./mac-plan.js";
import { AGENT_DESKTOP_INSTALL, AGENT_DESKTOP_PIN, pinnedRelease } from "./mac-pin.js";
import { parseGuide, parsePermissions, permissionText } from "./mac-permissions.js";
import { parseAgentReply, parseAsideReply, type MacReply } from "./mac-reply.js";
import { asideFlag, readAside, writeAside } from "./mac-setting.js";

const HOST = new Set(["mac_status", "mac_setting", "mac_guide"]);

export function isMacHostTool(name: string): boolean {
  return HOST.has(name);
}

export async function runMacHost(
  ctx: DesktopContext,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly ok: boolean; readonly text: string }> {
  if (hostPlatform(ctx) !== "darwin") return { ok: false, text: "Computer use settings are for a Mac." };
  if (name === "mac_setting") return saveAside(ctx, args);
  if (name === "mac_guide") return guide(ctx);
  return status(ctx);
}

export async function runMacTool(ctx: DesktopContext, name: string, args: Record<string, unknown>): Promise<MacReply> {
  const aside = await readAside(ctx.dataDir);
  const plan = planMacTool(name, args, aside);
  if (plan.kind === "refuse") return { ok: false, text: plan.text };
  if (plan.argv.command === "aside") {
    const probe = await capture(ctx, "aside", ["--version"]);
    if (probe.code !== 0) return { ok: false, text: "Aside is not installed." };
  } else {
    const pin = await capture(ctx, "agent-desktop", ["version"]);
    if (!pinnedRelease(pin.stdout).pinned) {
      return {
        ok: false,
        text: `agent-desktop ${AGENT_DESKTOP_PIN} is required. Install it with ${AGENT_DESKTOP_INSTALL}.`,
      };
    }
  }
  const ran = await capture(ctx, plan.argv.command, plan.argv.args, plan.argv.stdin);
  if (plan.argv.command === "aside") return parseAsideReply(ran.stdout);
  return parseAgentReply(name, ran.stdout, ran.code);
}

async function status(ctx: DesktopContext): Promise<{ readonly ok: boolean; readonly text: string }> {
  const version = await capture(ctx, "agent-desktop", ["version"]);
  const pin = pinnedRelease(version.code === 0 ? version.stdout : "");
  const raw = await capture(ctx, "agent-desktop", ["status"]);
  const permissions = parsePermissions(raw.stdout);
  const asideProbe = await capture(ctx, "aside", ["--version"]);
  const asideVersion = asideProbe.code === 0 ? versionLine(asideProbe.stdout) : null;
  const body = {
    agentDesktop: { installed: pin.release !== null, version: pin.release, pinned: pin.pinned },
    permissions,
    aside: { installed: asideVersion !== null, version: asideVersion },
    asideEnabled: await readAside(ctx.dataDir),
    install: AGENT_DESKTOP_INSTALL,
  };
  return { ok: true, text: `${JSON.stringify(body)}\n${permissionText(permissions)}` };
}

async function saveAside(
  ctx: DesktopContext,
  args: Record<string, unknown>,
): Promise<{ readonly ok: boolean; readonly text: string }> {
  const next = asideFlag(args["aside"]);
  if (next === null) return { ok: true, text: JSON.stringify({ aside: await readAside(ctx.dataDir) }) };
  await writeAside(ctx.dataDir, next);
  return { ok: true, text: JSON.stringify({ aside: next }) };
}

async function guide(ctx: DesktopContext): Promise<{ readonly ok: boolean; readonly text: string }> {
  const ran = await capture(ctx, "agent-desktop", ["permissions", "--guide"]);
  if (ran.code !== 0) return { ok: false, text: "The permission guide did not open." };
  return { ok: true, text: parseGuide(ran.stdout) };
}

async function capture(
  ctx: DesktopContext,
  command: string,
  args: readonly string[],
  stdin?: string,
): Promise<CommandResult> {
  try {
    return await ctx.run(command, args, stdin);
  } catch {
    return { code: 1, stdout: "", stderr: "" };
  }
}

function versionLine(stdout: string): string | null {
  const line = stdout
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0) ?? "";
  if (line.length === 0 || line.length > 80 || /[\\/]/.test(line)) return null;
  return line;
}

function hostPlatform(ctx: DesktopContext): NodeJS.Platform {
  return ctx.platform ?? process.platform;
}
