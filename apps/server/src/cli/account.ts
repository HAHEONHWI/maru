import { randomUUID } from "node:crypto";
import type { Account } from "@chaeyn/maru-protocol";
import { HTTP_PROVIDERS } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { passphraseFromText, promptPassphrase, readStdin } from "../secrets/passphrase.js";
import { callMethod } from "./client.js";
import type { CliResult, RunOptions } from "./run.js";

export type AccountArgs =
  | { readonly action: "ls" }
  | { readonly action: "rm"; readonly id: string }
  | { readonly action: "test"; readonly id: string }
  | {
      readonly action: "add";
      readonly id: string;
      readonly provider: (typeof HTTP_PROVIDERS)[number];
      readonly label: string;
      readonly baseUrl?: string;
    };

export const ACCOUNT_USAGE = `  account ls                           list accounts
  account add <id> --provider <name> --label <label> [--base-url <url>]
                                       read an API key and store it
  account rm <id>                      remove an account and its key
  account test <id>                    check that the key is accepted
`;

const TEST_TIMEOUT_MS = 30_000;

export function parseAccountArgs(argv: readonly string[]): AccountArgs {
  const [action, ...rest] = argv;
  if (action === "ls") {
    if (rest.length > 0) throw new UsageError("account ls takes no arguments");
    return { action };
  }
  if (action === "rm") return { action, id: oneId(rest, "usage: maru account rm <id>") };
  if (action === "test") return { action, id: oneId(rest, "usage: maru account test <id>") };
  if (action === "add") return parseAdd(rest);
  throw new UsageError("usage: maru account ls | add | rm | test");
}

export async function runAccount(args: AccountArgs, socketPath: string, options: RunOptions): Promise<CliResult> {
  switch (args.action) {
    case "ls": {
      const { accounts } = await callMethod(socketPath, "account.list", {}, undefined, options.env);
      return { exitCode: 0, stdout: formatAccounts(accounts), stderr: "" };
    }
    case "add": {
      const apiKey = await readApiKey(options);
      const added = await callMethod(socketPath, "account.add", {
        kind: "api-key",
        id: args.id,
        label: args.label,
        provider: args.provider,
        apiKey,
        ...(args.baseUrl === undefined ? {} : { baseUrl: args.baseUrl }),
      }, undefined, options.env);
      return { exitCode: 0, stdout: `added ${added.id} (${added.kind === "api-key" ? added.provider : added.engine})\n`, stderr: "" };
    }
    case "rm":
      await callMethod(socketPath, "account.remove", { id: args.id, key: randomUUID() }, undefined, options.env);
      return { exitCode: 0, stdout: `removed ${args.id}\n`, stderr: "" };
    case "test": {
      const result = await callMethod(socketPath, "account.test", { id: args.id }, TEST_TIMEOUT_MS, options.env);
      if (result.outcome === "failed") return { exitCode: 1, stdout: `failed: ${result.error}\n`, stderr: "" };
      return { exitCode: 0, stdout: "ok\n", stderr: "" };
    }
  }
}

function parseAdd(argv: readonly string[]): AccountArgs {
  let id: string | undefined;
  let provider: string | undefined;
  let label: string | undefined;
  let baseUrl: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--key" || token.startsWith("--key=")) {
      throw new UsageError("the API key is read from the terminal, not from an argument");
    }
    if (token === "--provider" || token.startsWith("--provider=")) {
      const read = readOption(argv, index, "--provider");
      provider = read.value;
      index = read.index;
      continue;
    }
    if (token === "--label" || token.startsWith("--label=")) {
      const read = readOption(argv, index, "--label");
      label = read.value;
      index = read.index;
      continue;
    }
    if (token === "--base-url" || token.startsWith("--base-url=")) {
      const read = readOption(argv, index, "--base-url");
      baseUrl = read.value;
      index = read.index;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    if (id !== undefined) throw new UsageError("usage: maru account add <id> --provider <name> --label <label>");
    id = token;
  }
  if (id === undefined || provider === undefined || label === undefined) {
    throw new UsageError("usage: maru account add <id> --provider <name> --label <label> [--base-url <url>]");
  }
  const known = HTTP_PROVIDERS.find((item) => item === provider);
  if (known === undefined) throw new UsageError(`unknown provider ${provider}`);
  const parsed: AccountArgs = { action: "add", id, provider: known, label };
  if (baseUrl !== undefined) return { ...parsed, baseUrl };
  return parsed;
}

function oneId(argv: readonly string[], usage: string): string {
  const [id, ...extra] = argv;
  if (id === undefined || id.startsWith("-") || extra.length > 0) throw new UsageError(usage);
  return id;
}

function readOption(argv: readonly string[], index: number, flag: string): { readonly value: string; readonly index: number } {
  const token = argv[index];
  if (token === undefined) throw new UsageError(`missing value for ${flag}`);
  const prefix = `${flag}=`;
  if (token.startsWith(prefix)) {
    const value = token.slice(prefix.length);
    if (value.length === 0) throw new UsageError(`missing value for ${flag}`);
    return { value, index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) throw new UsageError(`missing value for ${flag}`);
  return { value: next, index: index + 1 };
}

async function readApiKey(options: RunOptions): Promise<string> {
  const text = options.stdinText !== undefined
    ? passphraseFromText(options.stdinText)
    : process.stdin.isTTY
      ? await promptPassphrase("API key: ")
      : passphraseFromText(await readStdin());
  if (text.length < 1 || text.length > 4096) {
    throw new UsageError("an API key is one line of 1 to 4096 characters");
  }
  return text;
}

function formatAccounts(accounts: readonly Account[]): string {
  if (accounts.length === 0) return "no accounts\n";
  return accounts
    .map((account) => {
      const kind = account.kind === "api-key" ? `${account.provider}${account.baseUrl === null ? "" : `  ${account.baseUrl}`}` : account.engine;
      const problem = account.error === null ? "" : `  ${account.error}`;
      return `${account.id}  ${account.kind}  ${kind}  ${account.label}  ${account.status}${problem}\n`;
    })
    .join("");
}
