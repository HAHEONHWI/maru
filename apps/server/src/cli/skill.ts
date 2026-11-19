import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

export type SkillArgs = { readonly action: "ls" };

export const SKILL_USAGE = `  skill ls                             list skills
`;

export function parseSkillArgs(argv: readonly string[]): SkillArgs {
  const [action, ...rest] = argv;
  if (action !== "ls") throw new UsageError("usage: maru skill ls");
  if (rest.length > 0) throw new UsageError("skill ls takes no arguments");
  return { action };
}

export async function runSkill(socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const { skills } = await callMethod(socketPath, "skill.list", {}, undefined, env);
  if (skills.length === 0) return "no skills\n";
  return skills.map((skill) => `${skill.name}  ${skill.description}\n`).join("");
}
