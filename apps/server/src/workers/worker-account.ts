import type { DatabaseSync } from "node:sqlite";
import type { Account, Worker } from "@chaeyn/maru-protocol";
import { readAccount } from "../accounts/accounts.js";
import { claudeAccountEnv } from "../accounts/claude-homes.js";
import { workerEngineName } from "../engines/followers.js";
import { MethodError } from "../protocol/errors.js";

export type ClaudeAccount = Extract<Account, { kind: "subscription" }> & { readonly engine: "claude" };

export const ACCOUNT_ON_PRIMARY = "A Worker with an account runs on the primary for now, where the account folders are.";

export function workerAccountEnv(worker: Pick<Worker, "account">): Readonly<Record<string, string>> {
  return worker.account === undefined ? {} : claudeAccountEnv(worker.account);
}

export function claudeAccountFor(db: DatabaseSync, engine: string | null | undefined, id: string): ClaudeAccount {
  if (workerEngineName(engine ?? null) !== "claude") {
    throw new MethodError("invalid_params", "an account goes only to a Claude Code Worker");
  }
  const account = readAccount(db, id);
  if (account === null) throw new MethodError("not_found", `no account ${id}`);
  if (account.kind !== "subscription" || account.engine !== "claude") {
    throw new MethodError("invalid_params", `${account.label} is not a Claude subscription`);
  }
  return { ...account, engine: "claude" };
}
