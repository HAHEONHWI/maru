import {
  JOB_KINDS,
  JOB_RECORD_VERSION,
  JOB_STATUSES,
  type JobKind,
  type JobLinks,
  type JobRecord,
  type JobStatus,
  type JobWhere,
} from "./schema.js";

export type JobValidationError = {
  readonly path: string;
  readonly message: string;
};

export type JobParseResult =
  | { readonly ok: true; readonly record: JobRecord }
  | { readonly ok: false; readonly errors: readonly JobValidationError[] };

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function push(errors: JobValidationError[], path: string, message: string): void {
  errors.push({ path, message });
}

function parseKind(value: unknown, errors: JobValidationError[]): JobKind | null {
  if (typeof value !== "string" || !(JOB_KINDS as readonly string[]).includes(value)) {
    push(errors, "kind", `must be one of ${JOB_KINDS.join(", ")}`);
    return null;
  }
  return value as JobKind;
}

function parseStatus(value: unknown, errors: JobValidationError[]): JobStatus | null {
  if (typeof value !== "string" || !(JOB_STATUSES as readonly string[]).includes(value)) {
    push(errors, "status", `must be one of ${JOB_STATUSES.join(", ")}`);
    return null;
  }
  return value as JobStatus;
}

function parseWhere(value: unknown, errors: JobValidationError[]): JobWhere | null {
  if (!isRecord(value)) {
    push(errors, "where", "must be an object");
    return null;
  }
  const kind = asString(value.kind);
  if (kind !== "gateway" && kind !== "node" && kind !== "cloud" && kind !== "unknown") {
    push(errors, "where.kind", "must be gateway, node, cloud, or unknown");
    return null;
  }
  const label = asString(value.label)?.trim() ?? "";
  if (label === "" || label.length > 200) {
    push(errors, "where.label", "must be a non-empty string up to 200 characters");
    return null;
  }
  return { kind, label };
}

function parseLinks(value: unknown, errors: JobValidationError[]): JobLinks | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    push(errors, "links", "must be an object");
    return undefined;
  }
  const links: {
    url?: string;
    prUrl?: string;
    logPath?: string;
  } = {};
  for (const key of ["url", "prUrl", "logPath"] as const) {
    if (value[key] === undefined) continue;
    const text = asString(value[key])?.trim() ?? "";
    if (text === "" || text.length > 2000) {
      push(errors, `links.${key}`, "must be a non-empty string up to 2000 characters");
      continue;
    }
    if ((key === "url" || key === "prUrl") && !/^https?:\/\//i.test(text)) {
      push(errors, `links.${key}`, "must be an http(s) URL");
      continue;
    }
    links[key] = text;
  }
  return Object.keys(links).length > 0 ? links : undefined;
}

/** Reject values that look like secrets so writers cannot sneak them into records. */
export function looksLikeSecret(text: string): boolean {
  if (/Bearer\s+[A-Za-z0-9._-]+/i.test(text)) return true;
  if (/ghp_[A-Za-z0-9]{20,}/.test(text)) return true;
  if (/github_pat_[A-Za-z0-9_]{20,}/.test(text)) return true;
  if (/xox[baprs]-[A-Za-z0-9-]{10,}/i.test(text)) return true;
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) return true;
  if (/(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/i.test(text)) return true;
  return false;
}

function rejectSecrets(path: string, text: string | undefined, errors: JobValidationError[]): void {
  if (text && looksLikeSecret(text)) {
    push(errors, path, "must not contain secrets or credentials");
  }
}

export function parseJobRecord(raw: unknown): JobParseResult {
  const errors: JobValidationError[] = [];
  if (!isRecord(raw)) {
    return { ok: false, errors: [{ path: "", message: "job record must be a JSON object" }] };
  }

  if (raw.version !== JOB_RECORD_VERSION) {
    push(errors, "version", `must be ${String(JOB_RECORD_VERSION)}`);
  }

  const id = asString(raw.id)?.trim() ?? "";
  if (!ID_RE.test(id)) {
    push(errors, "id", "must match [A-Za-z0-9][A-Za-z0-9._-]{0,127}");
  }

  const title = asString(raw.title)?.trim() ?? "";
  if (title === "" || title.length > 200) {
    push(errors, "title", "must be a non-empty string up to 200 characters");
  }
  rejectSecrets("title", title, errors);

  const kind = parseKind(raw.kind, errors);
  const status = parseStatus(raw.status, errors);
  const where = parseWhere(raw.where, errors);

  const startedAt = asString(raw.startedAt)?.trim() ?? "";
  const updatedAt = asString(raw.updatedAt)?.trim() ?? "";
  if (!ISO_RE.test(startedAt)) push(errors, "startedAt", "must be an ISO 8601 timestamp");
  if (!ISO_RE.test(updatedAt)) push(errors, "updatedAt", "must be an ISO 8601 timestamp");

  let progress: string | undefined;
  if (raw.progress !== undefined) {
    const text = asString(raw.progress)?.trim() ?? "";
    if (text === "" || text.length > 500) {
      push(errors, "progress", "must be a non-empty string up to 500 characters");
    } else {
      rejectSecrets("progress", text, errors);
      progress = text;
    }
  }

  const links = parseLinks(raw.links, errors);

  let parentSessionKey: string | undefined;
  if (raw.parentSessionKey !== undefined) {
    const key = asString(raw.parentSessionKey)?.trim() ?? "";
    if (key === "" || key.length > 300) {
      push(errors, "parentSessionKey", "must be a non-empty session key");
    } else parentSessionKey = key;
  }

  let agentId: string | undefined;
  if (raw.agentId !== undefined) {
    const value = asString(raw.agentId)?.trim() ?? "";
    if (value === "" || value.length > 128) {
      push(errors, "agentId", "must be a non-empty agent id");
    } else agentId = value;
  }

  let stoppable: boolean | undefined;
  if (raw.stoppable !== undefined) {
    if (typeof raw.stoppable !== "boolean") push(errors, "stoppable", "must be a boolean");
    else stoppable = raw.stoppable;
  }

  let nativeRef: string | undefined;
  if (raw.nativeRef !== undefined) {
    const value = asString(raw.nativeRef)?.trim() ?? "";
    if (value === "" || value.length > 300) {
      push(errors, "nativeRef", "must be a non-empty string");
    } else nativeRef = value;
  }

  if (errors.length > 0 || !kind || !status || !where) {
    return { ok: false, errors };
  }

  const record: JobRecord = {
    version: JOB_RECORD_VERSION,
    id,
    title,
    kind,
    where,
    status,
    startedAt,
    updatedAt,
    ...(progress !== undefined ? { progress } : {}),
    ...(links !== undefined ? { links } : {}),
    ...(parentSessionKey !== undefined ? { parentSessionKey } : {}),
    ...(agentId !== undefined ? { agentId } : {}),
    ...(stoppable !== undefined ? { stoppable } : {}),
    ...(nativeRef !== undefined ? { nativeRef } : {}),
  };
  return { ok: true, record };
}

export function parseJobRecordJson(text: string): JobParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, errors: [{ path: "", message: "invalid JSON" }] };
  }
  return parseJobRecord(raw);
}

export function serializeJobRecord(record: JobRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}
