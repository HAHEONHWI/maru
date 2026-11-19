export type JoinState = "connecting" | "connected" | "offline" | "revoked" | "unauthorized" | "version-mismatch";

export const JOIN_STATES: readonly JoinState[] = ["connecting", "connected", "offline", "revoked", "unauthorized", "version-mismatch"];

export interface JoinStatus {
  readonly primary: string;
  readonly device: string;
  readonly state: JoinState;
  readonly lastSeq: number | null;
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
