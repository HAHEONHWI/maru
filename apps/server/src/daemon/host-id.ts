import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { DaemonError, errorCode } from "./errors.js";
import { FILE_MODE } from "./paths.js";

export const HOST_ID_FILENAME = "host-id";
export const SIGNIN_HOST_ID_FILENAME = "signin-host-id";

const HOST_ID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function formatHostId(uuid: string = randomUUID()): string {
  return `urn:uuid:${uuid}`;
}

export async function readOrCreateHostId(path: string): Promise<string> {
  const existing = await readHostId(path);
  if (existing !== undefined) return existing;
  const created = formatHostId();
  try {
    await writeFile(path, `${created}\n`, { encoding: "utf8", mode: FILE_MODE, flag: "wx" });
    return created;
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
  }
  const raced = await readHostId(path);
  if (raced === undefined) throw new DaemonError("internal", "the host id file is not a urn:uuid value");
  return raced;
}

async function readHostId(path: string): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
  const value = text.trim();
  if (!HOST_ID.test(value)) throw new DaemonError("internal", "the host id file is not a urn:uuid value");
  return value;
}
