import { sha256Hex } from "./crypto.js";
import type { Kv } from "./kv.js";

const WINDOW_MS = 60_000;
const WINDOW_TTL_SECONDS = 120;

export async function allowRate(
  kv: Kv,
  bucket: string,
  ip: string,
  limit: number,
  now: number,
): Promise<boolean> {
  const windowId = Math.floor(now / WINDOW_MS);
  const ipHash = await sha256Hex(ip);
  const key = `rate:${bucket}:${ipHash}:${String(windowId)}`;
  const stored = await kv.get(key);
  const current = stored === null ? 0 : Number(stored);
  if (!Number.isInteger(current) || current < 0 || current >= limit) return false;
  await kv.put(key, String(current + 1), WINDOW_TTL_SECONDS);
  return true;
}
