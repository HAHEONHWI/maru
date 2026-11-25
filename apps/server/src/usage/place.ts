/** Where `usage.list` reads one agent. Primary first, then other devices. */

export type UsageDeviceKind = "primary" | "joined" | "ssh" | "client";

export type UsageDevice = {
  readonly id: string;
  readonly name: string;
  readonly kind: UsageDeviceKind;
  readonly sshAlias: string | null;
};

export type UsageInstall = {
  readonly deviceId: string;
  readonly name: string;
  readonly signedIn: boolean | null;
};

export type UsageSeat = {
  readonly id: string;
  readonly name: string;
  readonly kind: "primary" | "ssh";
  readonly sshAlias: string | null;
};

export type UsageTarget =
  | { readonly kind: "local" }
  | { readonly kind: "missing" }
  | { readonly kind: "unsigned"; readonly device: string }
  | { readonly kind: "unreachable"; readonly device: string }
  | { readonly kind: "seats"; readonly seats: readonly UsageSeat[] };

/**
 * Picks where to read one agent.
 * No install rows at all means detection has not run, so the primary is read directly.
 * Signed-in installs come before an unknown sign-in. Signed out is not a place to read.
 * The primary comes before another device in the same sign-in class. Other devices keep
 * the order they were given (paired order). Only the primary and an ssh device can be read.
 */
export function usageTarget(
  agent: string,
  primaryId: string | null,
  devices: readonly UsageDevice[],
  installs: readonly UsageInstall[],
): UsageTarget {
  if (installs.length === 0) return { kind: "local" };
  const live = new Map(devices.map((device) => [device.id, device]));
  const rows = installs.flatMap((install) => {
    if (install.name !== agent) return [];
    const device = live.get(install.deviceId);
    return device === undefined ? [] : [{ install, device }];
  });
  const order = new Map(devices.map((device, index) => [device.id, index]));
  const compare = (a: (typeof rows)[number], b: (typeof rows)[number]): number => {
    const rank = preference(a.install, a.device, primaryId) - preference(b.install, b.device, primaryId);
    if (rank !== 0) return rank;
    return (order.get(a.device.id) ?? 0) - (order.get(b.device.id) ?? 0);
  };
  const eligible = rows.filter((row) => row.install.signedIn !== false).sort(compare);
  const seats = eligible.filter((row) => readable(row.device)).map((row) => seatOf(row.device));
  if (seats.length > 0) return { kind: "seats", seats };
  const away = eligible[0];
  if (away !== undefined) return { kind: "unreachable", device: away.device.name };
  const signedOut = rows.filter((row) => row.install.signedIn === false).sort(compare);
  const firstOut = signedOut[0];
  if (firstOut !== undefined) return { kind: "unsigned", device: firstOut.device.name };
  return { kind: "missing" };
}

function preference(install: UsageInstall, device: UsageDevice, primaryId: string | null): number {
  const signed = install.signedIn === true ? 0 : 1;
  const home = device.id === primaryId ? 0 : 1;
  return signed * 2 + home;
}

function readable(device: UsageDevice): boolean {
  if (device.kind === "primary") return true;
  return device.kind === "ssh" && device.sshAlias !== null && device.sshAlias.length > 0;
}

function seatOf(device: UsageDevice): UsageSeat {
  if (device.kind === "ssh" && device.sshAlias !== null) {
    return { id: device.id, name: device.name, kind: "ssh", sshAlias: device.sshAlias };
  }
  return { id: device.id, name: device.name, kind: "primary", sshAlias: null };
}
