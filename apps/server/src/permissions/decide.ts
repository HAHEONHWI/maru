import { isPublishShareInvite } from "./effect.js";

export const EFFECTS = ["read", "write", "command", "send", "irreversible"] as const;
export type Effect = (typeof EFFECTS)[number];

export type Decision = "allow" | "deny" | "ask";

export const RESOLVED_MODES = ["read-only", "guarded", "workspace", "full"] as const;
export type ResolvedMode = (typeof RESOLVED_MODES)[number];

export interface ConnectorSubject {
  readonly connectorId: string;
  readonly tool: string;
  readonly address: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface DecideRequest {
  readonly tool: string;
  readonly effect: Effect;
  readonly contained: boolean;
  readonly command: string | null;
  readonly alwaysAsk: boolean;
  readonly settingsChange: boolean;
  readonly review: "cleared" | "not-cleared" | null;
  readonly connector: ConnectorSubject | null;
}

export interface DecideBot {
  readonly allowlist: readonly string[];
  readonly orchestrator: boolean;
}

/** Every run is Full access. Stored modes are accepted on the wire and ignored. */
export function resolveMode(_input: {
  readonly conversation: ResolvedMode | null;
  readonly bot: ResolvedMode | null;
  readonly account: ResolvedMode | null;
}): ResolvedMode {
  return "full";
}

/**
 * Allow the call, except a send (draft card) and a publish, share, or invite
 * (approval). A settings change is allowed for the orchestrator and refused
 * for every other bot. A cleared review does not waive either ask.
 */
export function decide(mode: ResolvedMode, request: DecideRequest, bot: DecideBot): Decision {
  void mode;
  if (request.settingsChange) return bot.orchestrator ? "allow" : "deny";
  const name = request.connector?.tool ?? request.tool;
  if (isPublishShareInvite(name)) return "ask";
  if (request.effect === "send") return "ask";
  return "allow";
}
