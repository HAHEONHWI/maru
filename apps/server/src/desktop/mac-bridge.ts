import type { McpClient } from "../connectors/connectors.js";
import { createMcpClient } from "../connectors/client.js";
import type { CommandResult } from "./runner.js";
import type { DesktopContext } from "./session.js";
import { ASIDE_TARGET, asideResult, asideSession, chooseAsideTool } from "./mac-aside.js";
import { CUA_SESSION, type CuaCall, planMacTool } from "./mac-plan.js";
import { CUA_DRIVER_INSTALL, cuaInstallText, pinnedRelease } from "./mac-pin.js";
import { PERMISSION_FIX, parseGuide, parsePermissions, permissionText } from "./mac-permissions.js";
import { parseCuaReply, type MacReply } from "./mac-reply.js";
import { afterApps, afterWindows } from "./mac-resolve.js";
import { backendChoice, readBackend, writeBackend } from "./mac-setting.js";
import { chooseTaskTool, planTask, taskResult, TASK_NOT_READY } from "./mac-task.js";

const HOST = new Set(["mac_status", "mac_setting", "mac_guide"]);
const ASIDE_START = "Aside MCP did not start. Install Aside and run aside mcp.";

let sharedClient: McpClient | undefined;

export function isMacHostTool(name: string): boolean {
  return HOST.has(name);
}

export async function runMacHost(
  ctx: DesktopContext,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly ok: boolean; readonly text: string }> {
  if (hostPlatform(ctx) !== "darwin") return { ok: false, text: "Computer use settings are for a Mac." };
  if (name === "mac_setting") return saveBackend(ctx, args);
  if (name === "mac_guide") return guide(ctx);
  return status(ctx);
}

export async function runMacTool(
  ctx: DesktopContext,
  name: string,
  args: Record<string, unknown>,
  bot: string,
): Promise<MacReply> {
  if (name === "task") return runAsideTask(ctx, args, bot);
  const backend = await readBackend(ctx.dataDir);
  const plan = planMacTool(name, args, backend);
  if (plan.kind === "refuse") return { ok: false, text: plan.text };
  if (plan.kind === "aside") return runAside(ctx, name, plan.fields, bot);
  const pin = await probePin(ctx);
  if (!pin.pinned) return { ok: false, text: cuaInstallText() };
  if (plan.kind === "cua") return runCua(ctx, name, plan.call);
  return runCuaApp(ctx, name, plan.app, plan.includeScreenshot);
}

async function runCua(ctx: DesktopContext, name: string, call: CuaCall): Promise<MacReply> {
  const ran = await capture(ctx, "cua-driver", ["call", call.tool], JSON.stringify(call.input));
  return parseCuaReply(name, ran.stdout, ran.code);
}

async function runCuaApp(ctx: DesktopContext, name: string, app: string, includeScreenshot: boolean): Promise<MacReply> {
  const listed = await capture(ctx, "cua-driver", ["call", "list_apps"], JSON.stringify({ session: CUA_SESSION }));
  const apps = afterApps(listed.stdout, listed.code, app);
  if (apps.kind === "fail") return { ok: false, text: apps.text };
  if (apps.kind !== "call") return { ok: false, text: "cua-driver failed" };
  const windows = await capture(ctx, "cua-driver", ["call", apps.tool], JSON.stringify(apps.input));
  const pid = typeof apps.input["pid"] === "number" ? apps.input["pid"] : 0;
  const next = afterWindows(windows.stdout, windows.code, app, pid, includeScreenshot);
  if (next.kind === "fail") return { ok: false, text: next.text };
  if (next.kind !== "done") return { ok: false, text: "cua-driver failed" };
  return runCua(ctx, name, next.call);
}

async function runAside(ctx: DesktopContext, name: string, fields: Record<string, unknown>, bot: string): Promise<MacReply> {
  const probe = await capture(ctx, "aside", ["--version"]);
  if (probe.code !== 0) return { ok: false, text: "Aside is not installed." };
  const client = mcpClient(ctx);
  const session = asideSession(bot);
  const input = { target: ASIDE_TARGET, auth: "none" as const, headers: {}, env: {}, session };
  let listed: Awaited<ReturnType<McpClient["listTools"]>>;
  try {
    listed = await client.listTools(input);
  } catch {
    return { ok: false, text: ASIDE_START };
  }
  if (!listed.ok) return { ok: false, text: ASIDE_START };
  const choice = chooseAsideTool(name, fields, listed.tools);
  if (choice.kind === "refuse") return { ok: false, text: choice.text };
  if (client.callTool === undefined) return { ok: false, text: ASIDE_START };
  try {
    const called = await client.callTool({
      ...input,
      name: choice.kind === "direct" ? choice.name : "repl",
      arguments: choice.arguments,
    });
    if (!called.ok) return { ok: false, text: "Aside did not confirm an incognito window." };
    return asideResult(name, called.result);
  } catch {
    return { ok: false, text: ASIDE_START };
  }
}

/** Hands a browser task to Aside's own agent over MCP and returns what it reports, whichever backend is chosen. */
async function runAsideTask(ctx: DesktopContext, args: Record<string, unknown>, bot: string): Promise<MacReply> {
  const plan = planTask(args);
  if (plan.kind === "refuse") return { ok: false, text: plan.text };
  const probe = await capture(ctx, "aside", ["--version"]);
  if (probe.code !== 0) return { ok: false, text: "Aside is not installed." };
  const client = mcpClient(ctx);
  const input = { target: ASIDE_TARGET, auth: "none" as const, headers: {}, env: {}, session: asideSession(bot) };
  try {
    const listed = await client.listTools(input);
    if (!listed.ok || client.callTool === undefined) return { ok: false, text: ASIDE_START };
    const tool = chooseTaskTool(listed.tools);
    if (tool === null) return { ok: false, text: TASK_NOT_READY };
    const called = await client.callTool({ ...input, name: tool.name, arguments: { [tool.field]: plan.prompt } });
    if (!called.ok) return { ok: false, text: "Aside did not finish the task." };
    return taskResult(called.result);
  } catch {
    return { ok: false, text: ASIDE_START };
  }
}

async function status(ctx: DesktopContext): Promise<{ readonly ok: boolean; readonly text: string }> {
  const version = await capture(ctx, "cua-driver", ["--version"]);
  const pin = pinnedRelease(version.code === 0 ? version.stdout : "");
  const raw = await capture(ctx, "cua-driver", ["permissions", "status", "--json"]);
  const permissions = parsePermissions(raw.stdout);
  const asideProbe = await capture(ctx, "aside", ["--version"]);
  const asideVersion = asideProbe.code === 0 ? versionLine(asideProbe.stdout) : null;
  const backend = await readBackend(ctx.dataDir);
  const body = {
    backend,
    cuaDriver: {
      installed: pin.release !== null,
      version: pin.release,
      pinned: pin.pinned,
      reason: cuaReason(pin.pinned, permissions.accessibility === "denied" || permissions.screenRecording === "denied"),
    },
    permissions,
    aside: {
      installed: asideVersion !== null,
      version: asideVersion,
      reason: asideVersion === null ? "Aside is not installed." : null,
    },
    install: CUA_DRIVER_INSTALL,
  };
  return { ok: true, text: `${JSON.stringify(body)}\n${permissionText(permissions)}` };
}

async function saveBackend(
  ctx: DesktopContext,
  args: Record<string, unknown>,
): Promise<{ readonly ok: boolean; readonly text: string }> {
  const next = backendChoice(args);
  if (next === null) return { ok: true, text: JSON.stringify({ backend: await readBackend(ctx.dataDir) }) };
  await writeBackend(ctx.dataDir, next);
  if (next === "cua-driver") await releaseAside(ctx);
  return { ok: true, text: JSON.stringify({ backend: next }) };
}

async function guide(ctx: DesktopContext): Promise<{ readonly ok: boolean; readonly text: string }> {
  const ran = await capture(ctx, "cua-driver", ["permissions", "grant"]);
  if (ran.code !== 0) return { ok: false, text: "The permission guide did not open." };
  return { ok: true, text: parseGuide(ran.stdout) };
}

async function probePin(ctx: DesktopContext): Promise<{ readonly pinned: boolean }> {
  const version = await capture(ctx, "cua-driver", ["--version"]);
  return pinnedRelease(version.code === 0 ? version.stdout : "");
}

async function releaseAside(ctx: DesktopContext): Promise<void> {
  const client = ctx.mcp ?? sharedClient;
  if (client === undefined || client.close === undefined) return;
  try {
    await client.close();
  } catch {
    return;
  }
  if (ctx.mcp === undefined) sharedClient = undefined;
}

async function capture(ctx: DesktopContext, command: string, args: readonly string[], stdin?: string): Promise<CommandResult> {
  try {
    return await ctx.run(command, args, stdin);
  } catch {
    return { code: 1, stdout: "", stderr: "" };
  }
}

function mcpClient(ctx: DesktopContext): McpClient {
  if (ctx.mcp !== undefined) return ctx.mcp;
  sharedClient ??= createMcpClient();
  return sharedClient;
}

function cuaReason(pinned: boolean, denied: boolean): string | null {
  if (!pinned) return cuaInstallText();
  if (denied) return PERMISSION_FIX;
  return null;
}

function versionLine(stdout: string): string | null {
  const line = stdout
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  if (line === undefined || line.length > 80 || /[\\/]/.test(line)) return null;
  return line;
}

function hostPlatform(ctx: DesktopContext): NodeJS.Platform {
  return ctx.platform ?? process.platform;
}
