import { chmod, copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DaemonError } from "../daemon/errors.js";
import { DIRECTORY_MODE } from "../daemon/paths.js";
import type { CommandRunner } from "../secrets/command.js";

export const HELPER_BUNDLE_ID = "com.chaeyn.maru.server";
export const DESKTOP_BUNDLE_ID = "com.chaeyn.maru";
export const HELPER_NAME = "Maru Server";

const ICON = fileURLToPath(new URL("../../assets/icon.png", import.meta.url));

const USAGE = {
  NSLocalNetworkUsageDescription: "Maru Server finds and talks to your other devices and local services on your network when a bot asks.",
  NSAppleEventsUsageDescription: "Maru Server drives Mac apps such as Mail, Calendar, and Notes when a bot asks.",
  NSDesktopFolderUsageDescription: "Maru Server reads and writes files in your Desktop folder when a bot asks.",
  NSDocumentsFolderUsageDescription: "Maru Server reads and writes files in your Documents folder when a bot asks.",
  NSDownloadsFolderUsageDescription: "Maru Server reads and writes files in your Downloads folder when a bot asks.",
  NSRemovableVolumesUsageDescription: "Maru Server reads and writes files on external drives when a bot asks.",
} as const;

export interface HelperApp {
  readonly bundlePath: string;
  readonly executable: string;
}

export function helperAppPath(home: string): string {
  return join(home, "Library", "Application Support", "Maru", `${HELPER_NAME}.app`);
}

export async function installHelperApp(options: {
  readonly home: string;
  readonly nodePath: string;
  readonly run: CommandRunner;
  readonly icon?: string;
}): Promise<HelperApp> {
  const bundlePath = helperAppPath(options.home);
  const executable = join(bundlePath, "Contents", "MacOS", HELPER_NAME);
  const stamp = await nodeStamp(options.nodePath);
  const stampPath = join(bundlePath, "Contents", "Resources", "node.stamp");
  if (await isCurrent(executable, stampPath, stamp)) return { bundlePath, executable };

  await rm(bundlePath, { recursive: true, force: true });
  const macos = join(bundlePath, "Contents", "MacOS");
  const resources = join(bundlePath, "Contents", "Resources");
  await mkdir(macos, { recursive: true, mode: DIRECTORY_MODE });
  await mkdir(resources, { recursive: true, mode: DIRECTORY_MODE });
  await copyFile(options.nodePath, executable);
  await chmod(executable, 0o755);
  await writeFile(join(bundlePath, "Contents", "Info.plist"), infoPlist());
  const icns = await run(options.run, "sips", ["-s", "format", "icns", options.icon ?? ICON, "--out", join(resources, "AppIcon.icns")], false);
  if (!icns) await rm(join(resources, "AppIcon.icns"), { force: true });
  await run(options.run, "codesign", ["--force", "--sign", "-", "--identifier", HELPER_BUNDLE_ID, bundlePath], true);
  await writeFile(stampPath, stamp);
  return { bundlePath, executable };
}

async function run(runner: CommandRunner, command: string, args: readonly string[], required: boolean): Promise<boolean> {
  const result = await runner(command, args);
  if (result.status === 0) return true;
  if (required) {
    const detail = result.stderr.toString("utf8").trim();
    throw new DaemonError("refused", `${command} failed while building ${HELPER_NAME}.app${detail.length > 0 ? `: ${detail}` : ""}`);
  }
  return false;
}

async function nodeStamp(nodePath: string): Promise<string> {
  const info = await stat(nodePath);
  return `${nodePath}\n${String(info.size)}\n${String(info.mtimeMs)}\n`;
}

async function isCurrent(executable: string, stampPath: string, stamp: string): Promise<boolean> {
  try {
    await stat(executable);
    return (await readFile(stampPath, "utf8")) === stamp;
  } catch {
    return false;
  }
}

function infoPlist(): string {
  const usage = Object.entries(USAGE).flatMap(([key, text]) => [`<key>${key}</key>`, `<string>${text}</string>`]);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
    `<plist version="1.0">`,
    `<dict>`,
    `<key>CFBundleIdentifier</key>`,
    `<string>${HELPER_BUNDLE_ID}</string>`,
    `<key>CFBundleName</key>`,
    `<string>${HELPER_NAME}</string>`,
    `<key>CFBundleDisplayName</key>`,
    `<string>${HELPER_NAME}</string>`,
    `<key>CFBundleExecutable</key>`,
    `<string>${HELPER_NAME}</string>`,
    `<key>CFBundleIconFile</key>`,
    `<string>AppIcon</string>`,
    `<key>CFBundlePackageType</key>`,
    `<string>APPL</string>`,
    `<key>CFBundleVersion</key>`,
    `<string>1</string>`,
    `<key>CFBundleShortVersionString</key>`,
    `<string>1</string>`,
    `<key>LSUIElement</key>`,
    `<true/>`,
    ...usage,
    `</dict>`,
    `</plist>`,
    "",
  ].join("\n");
}
