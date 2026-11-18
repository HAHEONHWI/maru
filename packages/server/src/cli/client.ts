import { request as httpRequest } from "node:http";
import { boolean, integer, object, parse, string } from "@chaeyn/maru-protocol";
import type { DaemonStatus } from "../daemon/status.js";
import { DaemonError } from "../daemon/errors.js";

const REQUEST_TIMEOUT_MS = 2_000;

const statusSchema = object({
  ok: boolean,
  pid: integer({ min: 1 }),
  dataDir: string({ min: 1, max: 4096 }),
  host: string({ min: 1, max: 255 }),
  port: integer({ min: 1, max: 65535 }),
  socketPath: string({ min: 1, max: 4096 }),
  protocol: integer({ min: 1 }),
  schemaVersion: integer({ min: 0 }),
  startedAt: string({ min: 1, max: 40 }),
});

export interface DaemonResponse {
  readonly statusCode: number;
  readonly body: unknown;
}

/** One HTTP request over the daemon's Unix socket. CLI commands use this and nothing else. */
export function requestDaemon(socketPath: string, pathname: string): Promise<DaemonResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ socketPath, path: pathname, method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        try {
          resolve({ statusCode: res.statusCode ?? 0, body: JSON.parse(text) as unknown });
        } catch (error) {
          reject(new DaemonError("bad-response", "the daemon returned non-JSON", { cause: error }));
        }
      });
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new DaemonError("unreachable", "the daemon did not answer in time"));
    });
    req.on("error", (error) => {
      if (error instanceof DaemonError) {
        reject(error);
        return;
      }
      reject(new DaemonError("unreachable", "the daemon is not running", { cause: error }));
    });
    req.end();
  });
}

export async function fetchStatus(socketPath: string): Promise<DaemonStatus> {
  let response: DaemonResponse;
  try {
    response = await requestDaemon(socketPath, "/status");
  } catch (error) {
    if (error instanceof DaemonError && error.code === "unreachable") {
      throw new DaemonError("unreachable", "the daemon is not running", { cause: error });
    }
    throw error;
  }
  if (response.statusCode !== 200) {
    throw new DaemonError("bad-response", `the daemon answered GET /status with ${String(response.statusCode)}`);
  }
  const parsed = parse(statusSchema, response.body);
  if (!parsed.ok || !parsed.value.ok) {
    throw new DaemonError("bad-response", "the daemon returned an unexpected status");
  }
  const value = parsed.value;
  return {
    pid: value.pid,
    dataDir: value.dataDir,
    host: value.host,
    port: value.port,
    socketPath: value.socketPath,
    protocol: value.protocol,
    schemaVersion: value.schemaVersion,
    startedAt: value.startedAt,
  };
}

export function formatStatus(status: DaemonStatus): string {
  return [
    "status: running",
    `pid: ${String(status.pid)}`,
    `data: ${status.dataDir}`,
    `http: ${status.host}:${String(status.port)}`,
    `socket: ${status.socketPath}`,
    `protocol: ${String(status.protocol)}`,
    `schema: ${String(status.schemaVersion)}`,
    `started: ${status.startedAt}`,
    "",
  ].join("\n");
}
