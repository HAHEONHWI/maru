const OUTBOUND = /\b(send|post|pay|delete)\b/i;
const SHELL_DELETE = /(^|[;&|]\s*)rm(\s|$)/;
/** A task in plain words reaches further than one click, so publish, share, invite, and buy ask too. */
const TASK_OUTBOUND = /\b(send|post|pay|delete|publish|share|invite|buy|purchase)\b/i;

const OUTBOUND_TOOLS = new Set(["desktop_act", "act", "desktop_type", "type", "desktop_click", "click", "desktop_key", "key", "desktop_shell", "shell", "desktop_task", "task"]);

function textOf(args: Record<string, unknown>, field: string): string {
  const value = args[field];
  return typeof value === "string" ? value : "";
}

function joined(args: Record<string, unknown>, fields: readonly string[]): string {
  return fields.map((field) => textOf(args, field)).join(" ");
}

/** `send` when a desktop action would send, pay, delete, or post. Otherwise null. */
export function desktopCallEffect(name: string, args: Record<string, unknown>): "send" | null {
  if (!OUTBOUND_TOOLS.has(name)) return null;
  const tool = name.startsWith("desktop_") ? name.slice("desktop_".length) : name;
  if (tool === "shell") {
    const command = textOf(args, "command");
    if (OUTBOUND.test(command) || SHELL_DELETE.test(command)) return "send";
    return null;
  }
  if (tool === "task") return TASK_OUTBOUND.test(textOf(args, "task")) ? "send" : null;
  const haystack = joined(args, ["text", "value", "element", "name", "label", "key", "command"]);
  return OUTBOUND.test(haystack) ? "send" : null;
}
