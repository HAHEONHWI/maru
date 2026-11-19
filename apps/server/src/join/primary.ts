import { DaemonError } from "../daemon/errors.js";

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
