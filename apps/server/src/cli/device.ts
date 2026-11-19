import { randomUUID } from "node:crypto";
import type { Device } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

export type DeviceArgs =
  | { readonly action: "pair"; readonly name: string; readonly kind: "client" | "joined" }
  | { readonly action: "ls" }
  | { readonly action: "revoke"; readonly id: string };

export const DEVICE_USAGE = `  device pair <name> [--joined]        print a one-time pairing code (ten minutes)
  device ls                            list paired devices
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
  if (action === "pair") {
    const joined = rest.includes("--joined");
    const names = rest.filter((token) => token !== "--joined");
    const [name, ...extra] = names;
    if (name === undefined || name.startsWith("-") || extra.length > 0) {
      throw new UsageError("usage: maru device pair <name> [--joined]");
    }
    return { action, name, kind: joined ? "joined" : "client" };
  }
  throw new UsageError("usage: maru device pair | ls | revoke");
}

export async function runDevice(args: DeviceArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  switch (args.action) {
    case "pair": {
      const { code, expiresAt } = await callMethod(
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
      return `code: ${code}\nexpires: ${expiresAt}\n`;
    }
    case "ls": {
      const { devices } = await callMethod(socketPath, "device.list", {}, undefined, env);
      return formatDevices(devices);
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
      return `${device.id}  ${device.kind}  ${device.name}  ${state}\n`;
    })
    .join("");
}
