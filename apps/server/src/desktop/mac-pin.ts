/** Release required on a Mac host. Not an npm dependency. */
export const CUA_DRIVER_PIN = "0.62.1";

export const CUA_DRIVER_INSTALL =
  'CUA_DRIVER_RS_VERSION=0.62.1 /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"';

export type PinCheck = {
  readonly release: string | null;
  readonly pinned: boolean;
};

export function cuaInstallText(): string {
  return `cua-driver ${CUA_DRIVER_PIN} is required. Install it with ${CUA_DRIVER_INSTALL}.`;
}

/**
 * `data.version` is the cua-driver release.
 * A top-level `version` of a JSON envelope is not the release.
 * A plain line that contains a semver is also accepted (`cua-driver 0.62.1`).
 */
export function pinnedRelease(stdout: string): PinCheck {
  const release = releaseFrom(stdout);
  return { release, pinned: release === CUA_DRIVER_PIN };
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
