export type MacReply = {
  readonly ok: boolean;
  readonly text: string;
  readonly imageBase64?: string;
  readonly scale?: number;
};

const IMAGE_KEYS = ["screenshot_base64", "image_base64", "imageBase64", "png_base64", "screenshot"] as const;

/** Tree text for the bot. Screenshot bytes stay on `imageBase64` and never join `text`. */
export function parseCuaReply(name: string, stdout: string, code: number): MacReply {
  const row = objectOf(parseJson(stdout.trim()));
  if (row === null) return plain(stdout, code);
  const data = objectOf(row["data"]) ?? row;
  const image = imageOf(data) ?? imageOf(row);
  const scale = scaleOf(data) ?? scaleOf(row);
  if (name === "screenshot") return screenshotReply(row, code, image, scale);
  const tree = treeOf(data) ?? treeOf(row);
  const ok = row["ok"] !== false && row["effect"] !== "refused" && code === 0;
  if (tree !== null) {
    return {
      ok,
      text: tree,
      ...(image === undefined ? {} : { imageBase64: image }),
      ...(scale === undefined ? {} : { scale }),
    };
  }
  return { ok, text: ok ? "ok" : errorText(row) };
}

/**
 * Keeps the JSON line that confirms an incognito window.
 * Other stdout, including page text, is dropped.
 */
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

/** Text blocks from an MCP result. An object that already carries `history` is kept as JSON. */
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
): MacReply {
  const ok = row["ok"] !== false && row["effect"] !== "refused" && code === 0 && image !== undefined;
  return {
    ok,
    text: ok ? "captured" : errorText(row),
    scale: scale ?? 1,
    ...(image === undefined ? {} : { imageBase64: image }),
  };
}

function treeOf(row: Record<string, unknown> | null): string | null {
  if (row === null) return null;
  for (const key of ["tree_markdown", "tree", "markdown"]) {
    const value = row[key];
    if (typeof value === "string") return value;
    if (key === "tree" && value !== undefined && typeof value === "object") return jsonLine(value);
  }
  return elementsText(row["elements"] ?? row["nodes"]);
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

function plain(stdout: string, code: number): MacReply {
  if (code !== 0) return { ok: false, text: "cua-driver failed" };
  const text = stdout.trim();
  if (text.length === 0 || text.length > 4_000 || looksLikeBase64(text)) {
    return { ok: false, text: "cua-driver returned no result" };
  }
  return { ok: true, text };
}

function looksLikeBase64(text: string): boolean {
  return text.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(text);
}

function errorText(row: Record<string, unknown>): string {
  const data = objectOf(row["data"]);
  const message = typeof data?.["message"] === "string" ? data["message"] : typeof row["message"] === "string" ? row["message"] : "";
  if (message.length > 0 && message.length <= 200 && !message.includes("\n")) return message;
  return "cua-driver failed";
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
