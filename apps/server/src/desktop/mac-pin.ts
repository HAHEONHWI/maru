/** Release installed in the Linux image and required on a Mac host. Not an npm dependency. */
export const AGENT_DESKTOP_PIN = "1.3.1";

export const AGENT_DESKTOP_INSTALL = "npm install -g agent-desktop@1.3.1";

export type PinCheck = {
  readonly release: string | null;
  readonly pinned: boolean;
};

/**
 * `data.version` from `agent-desktop version` is the release.
 * A top-level `version` of the JSON envelope (such as 2.6) is not the release.
 * A plain line that contains a release is accepted when the output is not JSON.
 */
export function pinnedRelease(stdout: string): PinCheck {
  const release = releaseFrom(stdout);
  return { release, pinned: release === AGENT_DESKTOP_PIN };
}

function releaseFrom(stdout: string): string | null {
  const trimmed = stdout.trim();
  if (trimmed.startsWith("{")) {
    try {
      const version = jsonRelease(JSON.parse(trimmed) as unknown);
      if (version !== null) return version;
    } catch {
      return semver(trimmed);
    }
  }
  return semver(trimmed);
}

function jsonRelease(value: unknown): string | null {
  const row = objectOf(value);
  if (row === null) return null;
  const data = objectOf(row["data"]);
  if (data !== null && typeof data["version"] === "string") return data["version"];
  return null;
}

function semver(text: string): string | null {
  const match = /\b(\d+\.\d+\.\d+)\b/.exec(text);
  return match?.[1] ?? null;
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
