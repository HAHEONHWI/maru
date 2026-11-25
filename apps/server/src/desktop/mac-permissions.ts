export type PermissionState = "granted" | "denied" | "not_required" | "unknown";

export type MacPermissions = {
  readonly accessibility: PermissionState;
  readonly screenRecording: PermissionState;
};

const STATES = new Set<PermissionState>(["granted", "denied", "not_required", "unknown"]);

const GUIDE = new Set(["started", "already_running", "not_needed"]);

export const PERMISSION_FIX =
  "Run cua-driver permissions grant, then allow CuaDriver in System Settings > Privacy & Security.";

/** Permission states only. Clipboard text and trees in the same JSON are ignored. */
export function parsePermissions(stdout: string): MacPermissions {
  const permissions = permissionsOf(stdout);
  return {
    accessibility: stateOf(permissions?.["accessibility"]),
    screenRecording: stateOf(permissions?.["screen_recording"] ?? permissions?.["screenRecording"]),
  };
}

export function permissionText(permissions: MacPermissions): string {
  const lines = [`accessibility ${permissions.accessibility}`, `screen recording ${permissions.screenRecording}`];
  if (permissions.accessibility === "denied" || permissions.screenRecording === "denied") {
    lines.push(PERMISSION_FIX);
  }
  return lines.join("\n");
}

/** A short guide result. Raw command output is not returned. */
export function parseGuide(stdout: string): string {
  const data = dataOf(stdout);
  const guide = data?.["guide"];
  if (typeof guide === "string" && GUIDE.has(guide)) return `permissions guide ${guide}`;
  return "permissions guide started";
}

function permissionsOf(stdout: string): Record<string, unknown> | null {
  const row = dataOf(stdout);
  if (row === null) return null;
  const nested = objectOf(row["permissions"]);
  if (nested !== null) return nested;
  if ("accessibility" in row || "screen_recording" in row || "screenRecording" in row) return row;
  return null;
}

function dataOf(stdout: string): Record<string, unknown> | null {
  try {
    const row = objectOf(JSON.parse(stdout) as unknown);
    if (row === null) return null;
    const data = objectOf(row["data"]);
    return data ?? row;
  } catch {
    return null;
  }
}

function stateOf(value: unknown): PermissionState {
  if (typeof value === "string" && STATES.has(value as PermissionState)) return value as PermissionState;
  if (value === true) return "granted";
  if (value === false) return "denied";
  return "unknown";
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
