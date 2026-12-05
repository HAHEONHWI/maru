export type MacReply = {
  readonly ok: boolean;
  readonly text: string;
  readonly imageBase64?: string;
  readonly scale?: number;
  readonly revision?: number;
};

const FAILED = "cua-driver failed";
const REASON_MAX = 600;
const IMAGE_KEYS = ["screenshot_png_b64", "screenshot_base64", "image_base64", "imageBase64", "png_base64", "screenshot"] as const;

export function parseCuaReply(name: string, stdout: string, code: number, stderr = ""): MacReply {
  const row = objectOf(parseJson(stdout.trim()));
  if (row === null) return plain(stdout, code, stderr);
  const data = objectOf(row["data"]) ?? row;
  const image = imageOf(data) ?? imageOf(row) ?? contentImage(row);
  const scale = scaleOf(data) ?? scaleOf(row);
  if (name === "screenshot") return screenshotReply(row, code, image, scale, stderr, stdout.length);
  const tree = treeOf(data) ?? treeOf(row);
  const ok = !refused(row) && code === 0;
  if (tree !== null && ok) {
    const revision = revisionOf(data) ?? revisionOf(row);
    return {
      ok,
      text: tree,
      ...(image === undefined ? {} : { imageBase64: image }),
      ...(scale === undefined ? {} : { scale }),
      ...(revision === undefined ? {} : { revision }),
    };
  }
  return { ok, text: ok ? "ok" : errorText(row, stderr) };
}

export function cuaFailure(stdout: string, code: number, stderr = ""): string | null {
  const row = objectOf(parseJson(stdout.trim()));
  if (row === null) return code === 0 ? null : clip(stdout) ?? clip(stderr) ?? FAILED;
  return refused(row) || code !== 0 ? errorText(row, stderr) : null;
}

export function refusalCode(stdout: string): string | null {
  const row = objectOf(parseJson(stdout.trim()));
  if (row === null) return null;
  for (const place of [objectOf(row["refusal"]), objectOf(row["error"]), objectOf(row["data"]), row]) {
    const code = place === null ? null : textOf(place["code"]);
    if (code !== null) return code;
  }
  return null;
}

export function parseAsideReply(stdout: string): MacReply {
  const line = stdout
    .split("\n")
    .map((entry) => entry.trim())
    .reverse()
    .find((entry) => entry.startsWith("{") && entry.includes('"history"'));
  const row = line === undefined ? null : objectOf(parseJson(line));
  if (row === null || row["history"] !== "incognito") {
    return { ok: false, text: "Aside did not confirm an incognito window." };
  }
  const image = typeof row["imageBase64"] === "string" && row["imageBase64"].length > 0 ? row["imageBase64"] : undefined;
  const scale = typeof row["scale"] === "number" && Number.isFinite(row["scale"]) ? row["scale"] : undefined;
  const tree = typeof row["tree"] === "string" ? row["tree"] : "";
  const text = image === undefined ? (tree.length > 0 ? tree : "incognito") : "captured";
  return {
    ok: row["ok"] !== false,
    text,
    ...(image === undefined ? {} : { imageBase64: image }),
    ...(scale === undefined ? {} : { scale }),
  };
}

export function mcpText(result: unknown): string {
  if (typeof result === "string") return result;
  const row = objectOf(result);
  if (row === null) return "";
  const content = row["content"];
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        const item = objectOf(block);
        if (item === null || item["type"] !== "text" || typeof item["text"] !== "string") return "";
        return item["text"];
      })
      .filter((part) => part.length > 0)
      .join("\n");
  }
  if (row["history"] !== undefined) return jsonLine(row);
  return "";
}

export function mcpImage(result: unknown): string | undefined {
  const row = objectOf(result);
  const content = row === null ? undefined : row["content"];
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    const item = objectOf(block);
    if (item !== null && item["type"] === "image" && typeof item["data"] === "string" && item["data"].length > 0) {
      return item["data"];
    }
  }
  return undefined;
}

function screenshotReply(
  row: Record<string, unknown>,
  code: number,
  image: string | undefined,
  scale: number | undefined,
  stderr: string,
  size: number,
): MacReply {
  const ok = !refused(row) && code === 0 && image !== undefined;
  return {
    ok,
    text: ok ? "captured" : screenshotFailure(row, code, stderr, size),
    scale: scale ?? 1,
    ...(image === undefined ? {} : { imageBase64: image }),
  };
}

function screenshotFailure(row: Record<string, unknown>, code: number, stderr: string, size: number): string {
  const reason = errorText(row, stderr);
  if (reason !== FAILED || refused(row) || code !== 0) return reason;
  const fields = Object.keys(row)
    .filter((key) => /^[a-z][a-z0-9_]{0,40}$/.test(key))
    .slice(0, 16)
    .join(", ");
  return `cua-driver answered without a screenshot (${String(size)} bytes; fields: ${fields}).`;
}

function contentImage(row: Record<string, unknown>): string | undefined {
  const content = objectOf(row["result"])?.["content"] ?? row["content"];
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    const item = objectOf(block);
    if (item !== null && item["type"] === "image" && typeof item["data"] === "string" && item["data"].length > 80) return item["data"];
  }
  return undefined;
}

function treeOf(row: Record<string, unknown> | null): string | null {
  if (row === null) return null;
  for (const key of ["tree_markdown", "tree", "markdown"]) {
    const value = row[key];
    if (typeof value === "string") return withTokens(value, textOf(row["snapshot_id"]));
    if (key === "tree" && value !== undefined && typeof value === "object") return jsonLine(value);
  }
  return elementsText(row["elements"] ?? row["nodes"]);
}

function withTokens(tree: string, snapshot: string | null): string {
  if (snapshot === null) return tree;
  return tree.replace(/^(\s*-\s*)\[(\d+)\]/gm, (_row, lead: string, index: string) => `${lead}[${snapshot}:${index}]`);
}

function revisionOf(row: Record<string, unknown>): number | undefined {
  const value = row["ui_tree_revision"];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function refused(row: Record<string, unknown>): boolean {
  return (
    row["ok"] === false ||
    row["effect"] === "refused" ||
    row["status"] === "refused" ||
    row["isError"] === true ||
    (textOf(row["code"]) !== null && (textOf(row["hint"]) !== null || textOf(row["suggestion"]) !== null))
  );
}

function elementsText(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const lines = value.map(elementLine).filter((line) => line.length > 0);
  return lines.length === 0 ? null : lines.join("\n");
}

function elementLine(value: unknown): string {
  const row = objectOf(value);
  if (row === null) return "";
  const token = textOf(row["element_token"]) ?? textOf(row["token"]) ?? "";
  const role = textOf(row["role"]) ?? "";
  const label = textOf(row["label"]) ?? textOf(row["name"]) ?? textOf(row["title"]) ?? "";
  return [token, role, label].filter((part) => part.length > 0).join(" ");
}

function imageOf(row: Record<string, unknown> | null): string | undefined {
  if (row === null) return undefined;
  for (const key of IMAGE_KEYS) {
    const value = row[key];
    if (typeof value === "string" && value.length > 80) return value;
  }
  const data = row["data"];
  if (typeof data === "string" && data.length > 80 && /^[A-Za-z0-9+/=]+$/.test(data)) return data;
  return undefined;
}

function scaleOf(row: Record<string, unknown> | null): number | undefined {
  if (row === null) return undefined;
  const raw = row["scale_factor"] ?? row["scale"] ?? row["backing_scale"];
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return undefined;
}

function plain(stdout: string, code: number, stderr: string): MacReply {
  if (code !== 0) return { ok: false, text: clip(stdout) ?? clip(stderr) ?? FAILED };
  const text = stdout.trim();
  if (text.length === 0 || text.length > 4_000 || looksLikeBase64(text)) {
    return { ok: false, text: "cua-driver returned no result" };
  }
  return { ok: true, text };
}

function looksLikeBase64(text: string): boolean {
  return text.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(text);
}

function errorText(row: Record<string, unknown>, stderr: string): string {
  for (const place of [objectOf(row["refusal"]), objectOf(row["error"]), objectOf(row["screenshot_error"]), objectOf(row["data"]), row]) {
    if (place === null) continue;
    const message = textOf(place["message"]) ?? textOf(place["detail"]) ?? textOf(place["error"]) ?? textOf(place["reason"]) ?? textOf(place["hint"]);
    const code = textOf(place["code"]);
    if (message === null && code === null) continue;
    const suggestion = textOf(place["suggestion"]);
    const next = nextTool(place);
    const head = [
      message === null || code === null || message.includes(code) ? (message ?? code ?? "") : `${code}: ${message}`,
      suggestion === null || message?.includes(suggestion) === true ? "" : suggestion,
    ]
      .filter((part) => part.length > 0)
      .join(" ");
    const tail = next === null ? "" : ` Next: call ${next}.`;
    return `${clip(head, REASON_MAX - tail.length) ?? FAILED}${tail}`;
  }
  return clip(stderr) ?? FAILED;
}

function nextTool(place: Record<string, unknown>): string | null {
  const tool = textOf(objectOf(place["next_call"])?.["tool"]);
  return tool !== null && /^[a-z][a-z_]{0,40}$/.test(tool) ? `mac_${tool}` : null;
}

function clip(text: string, max = REASON_MAX): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || looksLikeBase64(trimmed)) return null;
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`;
}

function jsonLine(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
