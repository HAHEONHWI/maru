import { ICLOUD_ACCESS_STATES, type DeviceResult } from "@chaeyn/maru-protocol";
import { spawnRunner, type CommandRunner } from "../desktop/runner.js";
import type { DeviceRequestHandlers } from "../join/requests.js";
import { MethodError } from "../protocol/errors.js";
import { runHelper, type HelperAnswer } from "./helper.js";
import { PlanError, planCall } from "./plan.js";
import { ICLOUD_SERVICES, macTool, type ICloudService } from "./tools.js";

export type ICloudAccess = DeviceResult<"icloud.access">;
export type ICloudCallResult = DeviceResult<"icloud.call">;

/** iCloud through macOS itself, on the Mac this daemon runs on. */
export interface MacICloud {
  access(prompt: boolean): Promise<ICloudAccess>;
  call(tool: string, args: unknown): Promise<ICloudCallResult>;
}

export interface MacICloudOptions {
  /** How osascript runs. Tests pass a fake. */
  readonly run?: CommandRunner;
  readonly platform?: NodeJS.Platform;
  readonly now?: () => Date;
}

const TEXT_MAX = 100_000;

export const SERVICE_TITLE: Readonly<Record<ICloudService, string>> = {
  calendar: "Calendar",
  reminders: "Reminders",
  contacts: "Contacts",
  mail: "Mail",
};

/** Where the person changes the answer in System Settings. Mail is an Automation answer, not a privacy list of its own. */
export function settingsPath(service: ICloudService): string {
  if (service === "mail") return "System Settings → Privacy & Security → Automation, and allow Maru to control Mail";
  const pane = service === "calendar" ? "Calendars" : SERVICE_TITLE[service];
  return `System Settings → Privacy & Security → ${pane}, and turn on Maru`;
}

export function deniedText(service: ICloudService, state: string): string {
  const title = SERVICE_TITLE[service];
  if (state === "restricted") return `${title} is restricted on this Mac by a profile or Screen Time, so Maru cannot use it.`;
  if (state === "not_determined") return `${title} has not been allowed yet. Connect iCloud on this Mac again to see the macOS prompt.`;
  return `${title} is not allowed for Maru on this Mac. To change it, open ${settingsPath(service)}.`;
}

export function missingText(service: ICloudService): string {
  if (service === "mail") return "Mail on this Mac has no iCloud account. Add it in Mail → Settings → Accounts.";
  const what = service === "calendar" ? "Calendars" : SERVICE_TITLE[service];
  return `This Mac has no iCloud ${SERVICE_TITLE[service]}. Turn on ${what} under System Settings → your Apple Account → iCloud.`;
}

export function createMacICloud(options: MacICloudOptions = {}): MacICloud {
  const run = options.run ?? spawnRunner;
  const platform = options.platform ?? process.platform;
  const now = options.now ?? (() => new Date());
  const needMac = (): void => {
    if (platform !== "darwin") throw new MethodError("unavailable", "iCloud on this Mac needs macOS, and this device is not a Mac.");
  };
  return {
    async access(prompt) {
      needMac();
      const answer = await runHelper(run, { op: "access", prompt });
      if (!answer.ok || !("result" in answer)) throw new MethodError("internal", "The iCloud helper on this Mac did not answer.");
      return accessOf(answer.result);
    },
    async call(tool, args) {
      needMac();
      if (macTool(tool) === undefined) return { ok: false, text: "This connection has no tool with that name." };
      let request;
      try {
        request = planCall(tool, args, now().getTime());
      } catch (error) {
        if (error instanceof PlanError) return { ok: false, text: error.message };
        throw error;
      }
      return callText(await runHelper(run, request));
    },
  };
}

function callText(answer: HelperAnswer): ICloudCallResult {
  if (answer.ok) return { ok: true, text: clip(JSON.stringify(answer.result ?? null)) };
  if ("denied" in answer && isService(answer.denied)) return { ok: false, text: deniedText(answer.denied, answer.state) };
  if ("missing" in answer && isService(answer.missing)) return { ok: false, text: missingText(answer.missing) };
  if ("error" in answer && typeof answer.error === "string") return { ok: false, text: clip(answer.error) };
  return { ok: false, text: "The iCloud helper on this Mac failed." };
}

function accessOf(value: unknown): ICloudAccess {
  const record = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const state = (service: ICloudService) => {
    const raw = record[service];
    return ICLOUD_ACCESS_STATES.find((item) => item === raw) ?? "unknown";
  };
  return { calendar: state("calendar"), reminders: state("reminders"), contacts: state("contacts"), mail: state("mail") };
}

function isService(value: unknown): value is ICloudService {
  return ICLOUD_SERVICES.some((service) => service === value);
}

function clip(text: string): string {
  return text.length <= TEXT_MAX ? text : `${text.slice(0, TEXT_MAX - 40)} … (cut at ${String(TEXT_MAX)} characters)`;
}

/** The asking of a permission waits for the person at the macOS prompt. */
export function icloudRequestHandlers(mac: MacICloud): DeviceRequestHandlers {
  return {
    "icloud.access": (params) => mac.access(params.prompt),
    "icloud.call": (params) => mac.call(params.tool, params.arguments),
  };
}
