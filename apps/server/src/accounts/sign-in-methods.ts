import type { EventFrame, Params, Result } from "@chaeyn/maru-protocol";
import type { SpawnPty } from "@chaeyn/maru-runner";
import { refreshOwnAgents, type DetectHost } from "../agents/detect.js";
import { newestSeq } from "../db/database.js";
import { readDevice, readPrimary } from "../devices/devices.js";
import { MethodError } from "../protocol/errors.js";
import { loadNodePty } from "../terminal/attach.js";
import { cancelSignInAccount, signInAccount, signInAccountCode } from "./accounts.js";
import { cancelCodexLogin, signInCodexWithKey, startCodexLogin, waitCodexLogin } from "./codex-login.js";
import { signInProgress, type SignInEvent, type SignInOutcome, type SignInProgress } from "./sign-in.js";

export interface SignInServices extends DetectHost {
  readonly hub: { flush(): void; pass(frame: EventFrame): void };
  readonly loadPty?: () => Promise<SpawnPty>;
}

function progressFor(services: SignInServices, account: string, engine: SignInEvent["engine"]): SignInProgress {
  return signInProgress(account, engine, (data) => {
    services.hub.pass({ event: "account.signIn", seq: newestSeq(services.db), data });
  });
}

function agentsChanged(services: SignInServices): () => Promise<void> {
  return () => refreshOwnAgents(services).then(() => undefined);
}

function requireCodexDevice(services: SignInServices, id: string): void {
  if (readPrimary(services.db) === id) return;
  const device = readDevice(services.db, id);
  if (device === null) throw new MethodError("not_found", `no device ${id}`);
  throw new MethodError("unavailable", `Codex signs in through Maru Server on the primary only; run codex login on ${device.name}`);
}

async function noteCodexOutcome<T extends SignInOutcome | { readonly outcome: "pending" }>(services: SignInServices, outcome: T): Promise<T> {
  if (outcome.outcome !== "ok") return outcome;
  await refreshOwnAgents(services).catch(() => undefined);
  return outcome;
}

export async function signIn(services: SignInServices, params: Params<"account.signIn">): Promise<Result<"account.signIn">> {
  if (params.engine !== "codex") return signInAccount(services.db, params.id, services.runEnv, progressFor(services, params.id, "claude"));
  requireCodexDevice(services, params.id);
  return startCodexLogin(
    {
      runEnv: services.runEnv,
      loadPty: services.loadPty ?? loadNodePty,
      progress: progressFor(services, params.id, "codex"),
      signedIn: agentsChanged(services),
    },
    params.id,
  );
}

export function signInCode(services: SignInServices, params: Params<"account.signIn.code">): Promise<Result<"account.signIn.code">> {
  if (params.engine === "codex") {
    throw new MethodError("invalid_params", "the Codex device sign-in takes no code; wait for it with account.signIn.wait");
  }
  return signInAccountCode(services.db, params.id, params.code, () => services.now().toISOString());
}

export async function signInWait(services: SignInServices, params: Params<"account.signIn.wait">): Promise<Result<"account.signIn.wait">> {
  if (params.engine !== "codex") {
    throw new MethodError("invalid_params", "a Claude Code sign-in finishes with account.signIn.code");
  }
  requireCodexDevice(services, params.id);
  return noteCodexOutcome(services, await waitCodexLogin(params.id));
}

export async function signInWithKey(services: SignInServices, params: Params<"account.signIn.key">): Promise<Result<"account.signIn.key">> {
  if (params.engine !== "codex") throw new MethodError("invalid_params", "only Codex signs in with an API key");
  requireCodexDevice(services, params.id);
  return noteCodexOutcome(
    services,
    await signInCodexWithKey(services.runEnv, params.id, params.apiKey, progressFor(services, params.id, "codex"), agentsChanged(services)),
  );
}

export function signInCancel(services: SignInServices, params: Params<"account.signIn.cancel">): Record<string, never> {
  if (params.engine !== "codex") return cancelSignInAccount(services.db, params.id);
  requireCodexDevice(services, params.id);
  cancelCodexLogin(params.id);
  return {};
}
