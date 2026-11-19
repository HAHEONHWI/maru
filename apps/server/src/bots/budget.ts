/**
 * Spec 0020 per-turn budget. Lengths are JavaScript string lengths of the
 * raw section texts. Headings, the note, and the skills catalog are not
 * part of the 20,000.
 *
 * Cut order when the total is over the budget. A soft cap does not cut
 * while the total still fits. Oldest decisions lines go first, then the
 * whole brief, then facts (soft cap, then the end), then profile (soft
 * cap, then the end), then the maru commands, then instructions.
 */

export const TURN_BUDGET_CHARS = 20_000;
export const PROFILE_SOFT_CAP = 4_000;
export const FACTS_SOFT_CAP = 12_000;

export interface BudgetParts {
  readonly instructions: string;
  readonly profile: string;
  readonly facts: string;
  readonly brief: string;
  readonly decisions: string;
  readonly commands: string;
}

export interface FittedBudget {
  readonly instructions: string;
  readonly profile: string;
  readonly facts: string;
  readonly brief: string;
  readonly decisions: string;
  readonly commands: string;
  readonly note: string;
}

type TrimKey = "facts" | "profile" | "commands" | "instructions";

export function fitBudget(parts: BudgetParts): FittedBudget {
  const kept = {
    instructions: parts.instructions,
    profile: parts.profile,
    facts: parts.facts,
    brief: parts.brief,
    decisions: parts.decisions,
    commands: parts.commands,
  };
  const notes: string[] = [];

  if (total() > TURN_BUDGET_CHARS && kept.decisions.length > 0) {
    const lines = kept.decisions.split("\n");
    let dropped = 0;
    while (total() > TURN_BUDGET_CHARS && lines.length > 0) {
      const before = kept.decisions.length;
      lines.shift();
      dropped += 1;
      kept.decisions = lines.join("\n");
      if (kept.decisions.length === before) break;
    }
    const noun = dropped === 1 ? "line" : "lines";
    notes.push(`decisions: dropped ${String(dropped)} oldest ${noun}`);
  }

  if (total() > TURN_BUDGET_CHARS && kept.brief.length > 0) {
    kept.brief = "";
    notes.push("brief: removed");
  }

  trim("facts", FACTS_SOFT_CAP);
  trim("profile", PROFILE_SOFT_CAP);
  trim("commands", null);
  trim("instructions", null);

  if (notes.length > 0) return { ...kept, note: `[cut] ${notes.join("; ")}` };

  const warnings: string[] = [];
  if (kept.profile.length > PROFILE_SOFT_CAP) {
    warnings.push(
      `profile is ${String(kept.profile.length)} characters, over the ${String(PROFILE_SOFT_CAP)} character soft cap`,
    );
  }
  if (kept.facts.length > FACTS_SOFT_CAP) {
    warnings.push(
      `facts is ${String(kept.facts.length)} characters, over the ${String(FACTS_SOFT_CAP)} character soft cap`,
    );
  }
  if (total() * 5 >= TURN_BUDGET_CHARS * 4) {
    const percent = Math.round((total() * 100) / TURN_BUDGET_CHARS);
    warnings.push(`memory is at ${String(percent)}% of the ${String(TURN_BUDGET_CHARS)} character budget`);
  }
  return { ...kept, note: warnings.length === 0 ? "" : `[budget] ${warnings.join("; ")}` };

  function total(): number {
    return (
      kept.instructions.length +
      kept.profile.length +
      kept.facts.length +
      kept.brief.length +
      kept.decisions.length +
      kept.commands.length
    );
  }

  function trim(key: TrimKey, cap: number | null): void {
    if (total() <= TURN_BUDGET_CHARS || kept[key].length === 0) return;
    const original = kept[key].length;
    let target = original;
    if (cap !== null && original > cap) target = cap;
    const excess = total() - TURN_BUDGET_CHARS;
    const removed = original - target;
    if (excess > removed) target = Math.max(0, target - (excess - removed));
    kept[key] = kept[key].slice(0, target);
    notes.push(`${key}: kept ${String(kept[key].length)} of ${String(original)} characters`);
  }
}

/** A file read stopped at the byte cap, so the true length is unknown. */
export function noteWithUnread(note: string, unread: readonly { readonly kind: string; readonly kept: number }[]): string {
  if (unread.length === 0) return note;
  let next = note;
  const extras: string[] = [];
  for (const item of unread) {
    const pattern = new RegExp(`${item.kind}: kept (\\d+) of (\\d+) characters`);
    if (pattern.test(next)) {
      next = next.replace(pattern, `${item.kind}: kept $1 of more than $2 characters`);
    } else {
      extras.push(`${item.kind}: kept ${String(item.kept)} of more than ${String(item.kept)} characters`);
    }
  }
  if (extras.length === 0) return next;
  const clause = extras.join("; ");
  if (next.startsWith("[cut] ")) return `${next}; ${clause}`;
  return `[cut] ${clause}`;
}
