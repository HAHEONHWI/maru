import { randomUUID } from "node:crypto";
import type { Device } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

export type DeviceArgs =
  | { readonly action: "pair"; readonly name: string; readonly kind: "client" | "joined" }
  | { readonly action: "add"; readonly name: string; readonly host: string }
  | { readonly action: "ls" }
  | { readonly action: "rename"; readonly id: string; readonly name: string }
  | { readonly action: "revoke"; readonly id: string };

export const DEVICE_USAGE = `  device pair <name> [--joined]        print a one-time pairing code (ten minutes)
  device add <name> <host>             add an ssh device and probe it
  device ls                            list paired devices
  device rename <id> <name>            rename a device
  device revoke <id>                   revoke a device and disconnect it
`;

export function parseDeviceArgs(argv: readonly string[]): DeviceArgs {
  const [action, ...rest] = argv;
  if (action === "ls") {
    if (rest.length > 0) throw new UsageError("device ls takes no arguments");
    return { action };
  }
  if (action === "revoke") {
    const [id, ...extra] = rest;
    if (id === undefined || extra.length > 0) throw new UsageError("usage: maru device revoke <id>");
    return { action, id };
  }
  if (action === "add") {
    const [name, host, ...extra] = rest;
    if (name === undefined || host === undefined || name.startsWith("-") || extra.length > 0) {
      throw new UsageError("usage: maru device add <name> <host>");
    }
    return { action, name, host };
  }
  if (action === "rename") {
    const [id, name, ...extra] = rest;
    if (id === undefined || name === undefined || name.startsWith("-") || extra.length > 0) {
      throw new UsageError("usage: maru device rename <id> <name>");
    }
    return { action, id, name };
  }
  if (action === "pair") {
    const joined = rest.includes("--joined");
    const names = rest.filter((token) => token !== "--joined");
    const [name, ...extra] = names;
    if (name === undefined || name.startsWith("-") || extra.length > 0) {
      throw new UsageError("usage: maru device pair <name> [--joined]");
    }
    return { action, name, kind: joined ? "joined" : "client" };
  }
  throw new UsageError("usage: maru device pair | add | ls | rename | revoke");
}

export async function runDevice(args: DeviceArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  switch (args.action) {
    case "pair": {
      const issued = await callMethod(
        socketPath,
        "device.add",
        {
          name: args.name,
          kind: args.kind,
          key: randomUUID(),
        },
        undefined,
        env,
      );
      if (issued.kind === "ssh") throw new UsageError("device pair does not add an ssh host");
      return `code: ${issued.code}\nexpires: ${issued.expiresAt}\n`;
    }
    case "add": {
      const added = await callMethod(
        socketPath,
        "device.add",
        { kind: "ssh", name: args.name, host: args.host, key: randomUUID() },
        60_000,
        env,
      );
      if (added.kind !== "ssh") throw new UsageError("device add expected an ssh device");
      return `added ${added.device.id}\n`;
    }
    case "ls": {
      const { devices } = await callMethod(socketPath, "device.list", {}, undefined, env);
      return formatDevices(devices);
    }
    case "rename": {
      const device = await callMethod(
        socketPath,
        "device.rename",
        { id: args.id, name: args.name, key: randomUUID() },
        60_000,
        env,
      );
      return `renamed ${device.id}  ${device.name}\n`;
    }
    case "revoke":
      await callMethod(socketPath, "device.revoke", { id: args.id, key: randomUUID() }, undefined, env);
      return `revoked ${args.id}\n`;
  }
}

function formatDevices(devices: readonly Device[]): string {
  if (devices.length === 0) return "no devices\n";
  return devices
    .map((device) => {
      const state = device.revoked ? "revoked" : `last seen ${device.lastSeenAt ?? "never"}`;
      if (device.kind === "ssh") return `${device.id}  ssh  ${device.name}  ${device.sshAlias}  ${state}\n`;
      return `${device.id}  ${device.kind}  ${device.name}  ${state}\n`;
    })
    .join("");
}
