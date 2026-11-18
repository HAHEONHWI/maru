/** Live facts `GET /status` returns. No secrets. */
export interface DaemonStatus {
  readonly pid: number;
  readonly dataDir: string;
  readonly host: string;
  readonly port: number;
  readonly socketPath: string;
  readonly protocol: number;
  readonly schemaVersion: number;
  readonly startedAt: string;
}
