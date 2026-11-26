/**
 * One release line for the desktop and the server. While the line is 0.x,
 * a bug fix bumps PATCH and a feature or a data-format change bumps MINOR.
 * 1.0.0 is a separate decision. Prerelease order matches the updater:
 * `X.Y.Z-beta.N` < `X.Y.Z-dev.N` < `X.Y.Z-nightly.M` < `X.Y.Z`.
 */
export const RELEASE_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|nightly|dev)\.(0|[1-9]\d*))?$/;

/**
 * Oldest desktop this server will keep talking to. The floor is the first
 * Beta of the line, because a Beta sorts below its stable release and the
 * 0.1.0 line ships as Betas first.
 */
export const MIN_DESKTOP_VERSION = "0.1.0-beta.1";

/**
 * Oldest server this desktop will keep talking to. One below the first Beta,
 * because a server built from a checkout with no release stamp reports
 * `X.Y.Z-beta.0` (below every Beta build) and must still connect.
 */
export const MIN_SERVER_VERSION = "0.1.0-beta.0";

export type ReleaseChannel = "beta" | "dev" | "nightly";

export type ReleaseVersion = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly channel: ReleaseChannel | null;
  readonly prerelease: number;
};

const CHANNEL_RANK: Record<ReleaseChannel, number> = { beta: 0, dev: 1, nightly: 2 };

export function parseReleaseVersion(value: string): ReleaseVersion | null {
  const match = RELEASE_VERSION_PATTERN.exec(value);
  if (!match) return null;
  const major = match[1];
  const minor = match[2];
  const patch = match[3];
  if (major === undefined || minor === undefined || patch === undefined) return null;
  const channel = channelOf(match[4]);
  const prereleaseText = match[5];
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    channel,
    prerelease: channel === null || prereleaseText === undefined ? 0 : Number(prereleaseText),
  };
}

function channelOf(value: string | undefined): ReleaseChannel | null {
  if (value === "beta" || value === "dev" || value === "nightly") return value;
  return null;
}

/** Negative when `left` is older. Null when either side is not a release version. */
export function compareReleaseVersions(left: string, right: string): -1 | 0 | 1 | null {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) return null;
  return compareParsed(a, b);
}

function compareParsed(left: ReleaseVersion, right: ReleaseVersion): -1 | 0 | 1 {
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  if (left.channel === null && right.channel === null) return 0;
  if (left.channel === null) return 1;
  if (right.channel === null) return -1;
  if (left.channel !== right.channel) {
    return CHANNEL_RANK[left.channel] < CHANNEL_RANK[right.channel] ? -1 : 1;
  }
  if (left.prerelease === right.prerelease) return 0;
  return left.prerelease < right.prerelease ? -1 : 1;
}

export function desktopUpdateText(minDesktop: string, desktop: string): string {
  return `Update Maru to ${minDesktop} or newer. This app is ${desktop}.`;
}

export function serverUpdateText(minServer: string, server: string): string {
  return `Update Maru Server to ${minServer} or newer. This server is ${server}.`;
}

export function missingServerText(minServer: string): string {
  return `Update Maru Server to ${minServer} or newer. This server did not report a release version.`;
}

export type PeerCheck = {
  readonly desktop: string;
  readonly minServer: string;
  readonly server: string;
  readonly minDesktop: string;
};

export type PeerVerdict = { readonly kind: "ok" } | { readonly kind: "update"; readonly text: string };

/**
 * The desktop message wins when both sides are too old, so the person updates
 * the app they are looking at first.
 */
export function checkPeers(input: PeerCheck): PeerVerdict {
  const desktop = parseReleaseVersion(input.desktop);
  const server = parseReleaseVersion(input.server);
  const minDesktop = parseReleaseVersion(input.minDesktop);
  const minServer = parseReleaseVersion(input.minServer);
  if (desktop && minDesktop && compareParsed(desktop, minDesktop) < 0) {
    return { kind: "update", text: desktopUpdateText(input.minDesktop, input.desktop) };
  }
  if (!server || !minServer || compareParsed(server, minServer) < 0) {
    return { kind: "update", text: serverUpdateText(input.minServer, input.server) };
  }
  if (!desktop || !minDesktop) {
    return { kind: "update", text: desktopUpdateText(input.minDesktop, input.desktop) };
  }
  return { kind: "ok" };
}
