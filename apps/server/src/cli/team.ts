import { randomUUID } from "node:crypto";
import type { Conversation } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

export type TeamArgs =
  | {
      readonly action: "add";
      readonly id: string;
      readonly title: string;
      readonly coordinator: string;
      readonly members: readonly string[];
    }
  | {
      readonly action: "set";
      readonly id: string;
      readonly title?: string;
      readonly coordinator?: string;
      readonly members?: readonly string[];
    }
  | { readonly action: "rm"; readonly id: string }
  | { readonly action: "reroute"; readonly post: string; readonly bot: string };

export const TEAM_USAGE = `  team add <id> --title <title> --coordinator <bot> --member <bot> [--member <bot> ...]
                                       add a team
  team set <id> [--title <title>] [--coordinator <bot>] [--member <bot> ...]
                                       change a team
  team rm <id>                         delete a team
  team reroute <post> <bot>            let another member answer a team post
`;

const ADD_USAGE = "usage: maru team add <id> --title <title> --coordinator <bot> --member <bot>";
const SET_USAGE = "usage: maru team set <id> [--title <title>] [--coordinator <bot>] [--member <bot>]";
const RM_USAGE = "usage: maru team rm <id>";
const REROUTE_USAGE = "usage: maru team reroute <post> <bot>";

export function parseTeamArgs(argv: readonly string[]): TeamArgs {
  const [action, ...rest] = argv;
  if (action === "add") return parseAdd(rest);
  if (action === "set") return parseSet(rest);
  if (action === "rm") return parseRm(rest);
  if (action === "reroute") return parseReroute(rest);
  throw new UsageError("usage: maru team add | set | rm | reroute");
}

export async function runTeam(args: TeamArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  if (args.action === "add") {
    const conversation = await callMethod(
      socketPath,
      "team.create",
      {
        id: args.id,
        title: args.title,
        coordinator: args.coordinator,
        members: dedupe([args.coordinator, ...args.members]),
      },
      undefined,
      env,
    );
    return formatTeam(conversation);
  }
  if (args.action === "set") {
    const conversation = await callMethod(
      socketPath,
      "team.update",
      {
        id: args.id,
        key: randomUUID(),
        ...(args.title === undefined ? {} : { title: args.title }),
        ...(args.coordinator === undefined ? {} : { coordinator: args.coordinator }),
        ...(args.members === undefined ? {} : { members: args.members }),
      },
      undefined,
      env,
    );
    return formatTeam(conversation);
  }
  if (args.action === "reroute") {
    const route = await callMethod(socketPath, "team.reroute", { post: args.post, bot: args.bot, key: randomUUID() }, undefined, env);
    return route.roles.map((item) => `${item.bot}  ${item.role}\n`).join("");
  }
  await callMethod(socketPath, "team.delete", { id: args.id, key: randomUUID() }, undefined, env);
  return `removed ${args.id}\n`;
}

function parseAdd(argv: readonly string[]): TeamArgs {
  const flags = readFlags(argv, ADD_USAGE);
  if (flags.id === undefined || flags.extra.length > 0 || flags.title === undefined || flags.coordinator === undefined) {
    throw new UsageError(ADD_USAGE);
  }
  if (flags.member === undefined || flags.member.length === 0) throw new UsageError(ADD_USAGE);
  return { action: "add", id: flags.id, title: flags.title, coordinator: flags.coordinator, members: flags.member };
}

function parseSet(argv: readonly string[]): TeamArgs {
  const flags = readFlags(argv, SET_USAGE);
  if (flags.id === undefined || flags.extra.length > 0) throw new UsageError(SET_USAGE);
  const members =
    flags.member === undefined
      ? undefined
      : flags.coordinator === undefined
        ? dedupe(flags.member)
        : dedupe([flags.coordinator, ...flags.member]);
  return {
    action: "set",
    id: flags.id,
    ...(flags.title === undefined ? {} : { title: flags.title }),
    ...(flags.coordinator === undefined ? {} : { coordinator: flags.coordinator }),
    ...(members === undefined ? {} : { members }),
  };
}

function parseRm(argv: readonly string[]): TeamArgs {
  const [id, ...extra] = argv;
  if (id === undefined || id.startsWith("-") || extra.length > 0) throw new UsageError(RM_USAGE);
  return { action: "rm", id };
}

function parseReroute(argv: readonly string[]): TeamArgs {
  const [post, bot, ...extra] = argv;
  if (post === undefined || bot === undefined || post.startsWith("-") || bot.startsWith("-") || extra.length > 0) {
    throw new UsageError(REROUTE_USAGE);
  }
  return { action: "reroute", post, bot };
}

interface Flags {
  readonly id?: string;
  readonly title?: string;
  readonly coordinator?: string;
  readonly member?: readonly string[];
  readonly extra: readonly string[];
}

function readFlags(argv: readonly string[], usage: string): Flags {
  let id: string | undefined;
  let title: string | undefined;
  let coordinator: string | undefined;
  const member: string[] = [];
  let sawMember = false;
  const extra: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--title" || token === "--coordinator" || token === "--member") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) throw new UsageError(usage);
      index += 1;
      if (token === "--title") {
        if (title !== undefined) throw new UsageError(usage);
        title = value;
      } else if (token === "--coordinator") {
        if (coordinator !== undefined) throw new UsageError(usage);
        coordinator = value;
      } else {
        sawMember = true;
        member.push(value);
      }
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    if (id === undefined) id = token;
    else extra.push(token);
  }
  return {
    ...(id === undefined ? {} : { id }),
    ...(title === undefined ? {} : { title }),
    ...(coordinator === undefined ? {} : { coordinator }),
    ...(sawMember ? { member } : {}),
    extra,
  };
}

function dedupe(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  return unique;
}

function formatTeam(conversation: Conversation): string {
  const lines = [`${conversation.id}  ${conversation.title ?? ""}\n`];
  for (const member of conversation.members ?? []) lines.push(`${member.bot}  ${member.role}\n`);
  return lines.join("");
}
