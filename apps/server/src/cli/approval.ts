import { randomUUID } from "node:crypto";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

const DECISIONS = ["allow-once", "deny", "send", "discard"] as const;

type Decision = (typeof DECISIONS)[number];

export type ApprovalArgs = { readonly action: "ls" } | { readonly action: "resolve"; readonly id: string; readonly decision: Decision };

export const APPROVAL_USAGE = `  approval ls                          list approvals
  approval resolve <id> allow-once|deny|send|discard
                                       answer one approval
`;

export function parseApprovalArgs(argv: readonly string[]): ApprovalArgs {
  const [action, ...rest] = argv;
  if (action === "ls") {
    if (rest.length > 0) throw new UsageError("approval ls takes no arguments");
    return { action };
  }
  if (action !== "resolve") throw new UsageError("usage: maru approval ls | resolve");
  const [id, decision, ...extra] = rest;
  if (id === undefined || id.startsWith("-") || extra.length > 0 || !isDecision(decision)) {
    throw new UsageError("usage: maru approval resolve <id> allow-once|deny|send|discard");
  }
  return { action, id, decision };
}

export async function runApproval(args: ApprovalArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  if (args.action === "ls") {
    const { approvals } = await callMethod(socketPath, "approval.list", {}, undefined, env);
    if (approvals.length === 0) return "no approvals\n";
    return approvals.map((approval) => `${approval.id}  ${approval.state}  ${approval.tool}  ${approval.summary}\n`).join("");
  }
  const approval = await callMethod(
    socketPath,
    "approval.resolve",
    { id: args.id, decision: args.decision, key: randomUUID() },
    undefined,
    env,
  );
  return `${approval.id}  ${approval.state}\n`;
}

function isDecision(value: string | undefined): value is Decision {
  return DECISIONS.some((decision) => decision === value);
}
