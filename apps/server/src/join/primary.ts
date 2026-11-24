import type { Reach } from "@chaeyn/maru-protocol";
import { DaemonError } from "../daemon/errors.js";
import { DEFAULT_PORT } from "../daemon/paths.js";

export interface PrimaryAddress {
  readonly origin: string;
  readonly httpOrigin: string;
  readonly socketUrl: string;
}

const SCHEMES: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["http:", ["http:", "ws:"]],
  ["https:", ["https:", "wss:"]],
  ["ws:", ["http:", "ws:"]],
  ["wss:", ["https:", "wss:"]],
]);

export function parsePrimary(text: string): PrimaryAddress {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new DaemonError("invalid-params", "--join takes the primary's URL, such as https://maru.example.com");
  }
  const schemes = SCHEMES.get(url.protocol);
  if (schemes === undefined) throw new DaemonError("invalid-params", "--join takes an http, https, ws, or wss URL");
  const extra = url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "";
  if (extra || (url.pathname !== "/" && url.pathname !== "")) {
    throw new DaemonError("invalid-params", "--join takes a host and an optional port, with no path");
  }
  const [http, ws] = schemes;
  return {
    origin: `${url.protocol}//${url.host}`,
    httpOrigin: `${http}//${url.host}`,
    socketUrl: `${ws}//${url.host}/`,
  };
}

/** `--join` and `join.json` take a URL, or `ssh:<host>` with an optional `:<port>` (spec 0038, The reach record). */
export function parseJoinReach(text: string): Reach {
  const ssh = /^ssh:([^:\s]+)(?::(\d{1,5}))?$/.exec(text);
  if (ssh?.[1] !== undefined) {
    const port = ssh[2] === undefined ? DEFAULT_PORT : Number(ssh[2]);
    if (port < 1 || port > 65_535) throw new DaemonError("invalid-params", `${text} has no valid port`);
    return { kind: "ssh", host: ssh[1], port };
  }
  return { kind: "address", url: parsePrimary(text).socketUrl };
}

/** The text `join.json` and the service keep for a reach: the origin of an address, or `ssh:<host>:<port>`. */
export function reachText(reach: Reach): string {
  return reach.kind === "ssh" ? `ssh:${reach.host}:${String(reach.port)}` : parsePrimary(reach.url).origin;
}
