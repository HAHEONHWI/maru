export type JoinState = "connecting" | "connected" | "offline" | "revoked" | "unauthorized" | "version-mismatch" | "moved";

export const JOIN_STATES: readonly JoinState[] = ["connecting", "connected", "offline", "revoked", "unauthorized", "version-mismatch", "moved"];

export interface JoinStatus {
  readonly primary: string;
  readonly device: string;
  readonly state: JoinState;
  readonly lastSeq: number | null;
  /** The name of the new main device, when the old one answered `moved`. The device follows only after `maru primary follow`. */
  readonly movedTo?: string;
}

export interface DaemonStatus {
  readonly pid: number;
  readonly dataDir: string;
  readonly host: string;
  readonly port: number;
  readonly socketPath: string;
  readonly protocol: number;
  readonly schemaVersion: number;
  readonly startedAt: string;
  readonly join?: JoinStatus;
}
