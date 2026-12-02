import {
  handoffDefault,
  parse,
  ROUTE_PART_STATES,
  type HandoffDefault,
  type HandoffRoute,
  type RoutePart,
  type RoutePartState,
} from "@chaeyn/maru-protocol";

export const SELF = "self";

export interface StoredPart {
  readonly target: string;
  readonly name: string;
  readonly text: string;
  readonly topic: string;
  readonly reason: string;
  readonly state: RoutePartState;
  readonly conversation?: string;
  readonly replied?: boolean;
}

export interface StoredRoute {
  readonly mode: HandoffDefault;
  readonly card: string;
  readonly hidden: boolean;
  readonly parts: readonly StoredPart[];
}

export function storedRoute(value: unknown): StoredRoute | null {
  const record = asRecord(value);
  if (record === null) return null;
  const mode = parse(handoffDefault, record["mode"]);
  const card = record["card"];
  const parts = Array.isArray(record["parts"]) ? record["parts"].map(storedPart) : [];
  if (!mode.ok || typeof card !== "string" || parts.length === 0 || parts.some((part) => part === null)) return null;
  const valid = parts.filter((part): part is StoredPart => part !== null);
  return { mode: mode.value, card, hidden: isHidden(valid), parts: valid };
}

export function withParts(route: StoredRoute, parts: readonly StoredPart[]): StoredRoute {
  return { ...route, hidden: isHidden(parts), parts };
}

export function routedText(original: string, route: StoredRoute): string {
  if (!route.hidden) return original;
  return route.parts.map(partText).join("\n");
}

export function publicRoute(messageId: string, route: StoredRoute): HandoffRoute {
  const parts: RoutePart[] = route.parts
    .filter((part) => part.target !== SELF)
    .map((part) => ({
      bot: part.target,
      name: part.name,
      topic: part.topic,
      reason: part.reason,
      state: part.state,
      ...(part.conversation === undefined ? {} : { conversation: part.conversation }),
      ...(part.replied === true ? { replied: true } : {}),
    }));
  return { message: messageId, mode: route.mode, parts };
}

export function cardText(route: StoredRoute): string {
  return route.parts
    .filter((part) => part.target !== SELF)
    .map((part) => {
      const reason = part.reason.length === 0 ? "" : `: ${part.reason}`;
      switch (part.state) {
        case "offered":
          return `This fits ${part.name} better${reason}`;
        case "handed":
          return `Handed to ${part.name}${reason}`;
        case "kept":
          return `Kept here instead of ${part.name}`;
        case "undone":
          return `Withdrawn from ${part.name}`;
        default: {
          const unreachable: never = part.state;
          return unreachable;
        }
      }
    })
    .join("\n");
}

function partText(part: StoredPart): string {
  if (part.target === SELF || part.state === "kept" || part.state === "undone") return part.text;
  if (part.state === "handed") return `Handed ${part.topic} to ${part.name}.`;
  return `(${part.topic}: waiting for the person to choose whether ${part.name} takes it.)`;
}

function isHidden(parts: readonly StoredPart[]): boolean {
  return parts.some((part) => part.target !== SELF && (part.state === "handed" || part.state === "offered"));
}

function storedPart(value: unknown): StoredPart | null {
  const record = asRecord(value);
  if (record === null) return null;
  const { target, name, text, topic, reason, state, conversation, replied } = record;
  if (
    typeof target !== "string" ||
    typeof name !== "string" ||
    typeof text !== "string" ||
    typeof topic !== "string" ||
    typeof reason !== "string" ||
    typeof state !== "string" ||
    !(ROUTE_PART_STATES as readonly string[]).includes(state)
  ) {
    return null;
  }
  return {
    target,
    name,
    text,
    topic,
    reason,
    state: state as RoutePartState,
    ...(typeof conversation === "string" ? { conversation } : {}),
    ...(replied === true ? { replied: true } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
