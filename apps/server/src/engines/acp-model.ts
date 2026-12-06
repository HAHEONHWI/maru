import { EFFORT_LADDER, closestEffort } from "../models/rank.js";

const ACP_DEFAULT_EFFORT = "high";

export function acpEffortLevel(levels: readonly string[], effort: string | null | undefined): string | null {
  const wanted = effort !== null && effort !== undefined && EFFORT_LADDER.includes(effort) ? effort : ACP_DEFAULT_EFFORT;
  return closestEffort(levels.filter((level) => EFFORT_LADDER.includes(level)), wanted);
}

export function acpSessionModel(offered: readonly string[], wanted: string, effort: string | null | undefined): string | null {
  if (offered.includes(wanted)) return wanted;
  const prefix = `${wanted}-`;
  const levels = offered.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
  const level = acpEffortLevel(levels, effort);
  return level === null ? null : `${prefix}${level}`;
}
