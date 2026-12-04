import { CUA_SESSION, type CuaCall } from "./mac-plan.js";
import { cuaFailure } from "./mac-reply.js";

type Fail = { readonly kind: "fail"; readonly text: string };

export function afterApps(stdout: string, code: number, app: string, stderr = ""): { readonly kind: "call"; readonly pid: number; readonly input: Record<string, unknown> } | Fail {
  const pid = pidOf(stdout, app);
  if (pid !== null) return { kind: "call", pid, input: { session: CUA_SESSION, pid } };
  return { kind: "fail", text: cuaFailure(stdout, code, stderr) ?? `No running app matches ${app}.` };
}

export function afterWindows(stdout: string, code: number, app: string, pid: number, includeScreenshot: boolean, stderr = ""): { readonly kind: "done"; readonly call: CuaCall } | Fail {
  const windowId = windowOf(stdout);
  if (windowId === null) {
    return { kind: "fail", text: cuaFailure(stdout, code, stderr) ?? `${app} has no window.` };
  }
  return {
    kind: "done",
    call: {
      tool: "get_window_state",
      input: {
        session: CUA_SESSION,
        pid,
        window_id: windowId,
        include_screenshot: includeScreenshot,
      },
    },
  };
}

function pidOf(stdout: string, app: string): number | null {
  const wanted = app.toLowerCase();
  for (const entry of recordsFrom(stdout, "apps")) {
    const name = text(entry["name"]) ?? text(entry["title"]) ?? "";
    if (name.toLowerCase() !== wanted) continue;
    const pid = integerOf(entry["pid"]);
    if (pid !== null) return pid;
  }
  return null;
}

function windowOf(stdout: string): number | null {
  const first = recordsFrom(stdout, "windows")[0];
  if (first === undefined) return null;
  return integerOf(first["window_id"] ?? first["windowId"] ?? first["id"]);
}

function recordsFrom(stdout: string, key: string): readonly Record<string, unknown>[] {
  const parsed = parseJson(stdout);
  if (Array.isArray(parsed)) return records(parsed);
  const row = objectOf(parsed);
  if (row === null) return [];
  const direct = records(row[key]);
  if (direct.length > 0) return direct;
  const data = objectOf(row["data"]);
  const nested = data === null ? [] : records(data[key]);
  if (nested.length > 0) return nested;
  const structured = objectOf(row["structuredContent"]);
  return structured === null ? [] : records(structured[key]);
}

function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  const out: Record<string, unknown>[] = [];
  for (const entry of value) {
    const row = objectOf(entry);
    if (row !== null) out.push(row);
  }
  return out;
}

function integerOf(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < 0 || value > 2_147_483_647) return null;
  return value;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
