export type MacReply = {
  readonly ok: boolean;
  readonly text: string;
  readonly imageBase64?: string;
  readonly scale?: number;
};

/** Tree text for the bot. Screenshot bytes stay on `imageBase64` and never join `text`. */
export function parseAgentReply(name: string, stdout: string, code: number): MacReply {
  const row = objectOf(parseJson(stdout));
  if (row === null) return { ok: false, text: code === 0 ? "agent-desktop returned no result" : "agent-desktop failed" };
  const data = objectOf(row["data"]);
  if (name === "screenshot") return screenshotReply(row, data, code);
  const tree = treeText(data);
  const ok = row["ok"] !== false && code === 0;
  if (tree !== null) return { ok, text: tree };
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

function screenshotReply(row: Record<string, unknown>, data: Record<string, unknown> | null, code: number): MacReply {
  const image = typeof data?.["data"] === "string" && data["data"].length > 0 ? data["data"] : undefined;
  const scaleRaw = data?.["scale_factor"] ?? data?.["scale"];
  const scale = typeof scaleRaw === "number" && Number.isFinite(scaleRaw) ? scaleRaw : 1;
  const ok = row["ok"] !== false && code === 0 && image !== undefined;
  return {
    ok,
    text: ok ? "captured" : errorText(row),
    scale,
    ...(image === undefined ? {} : { imageBase64: image }),
  };
}

function treeText(data: Record<string, unknown> | null): string | null {
  if (data === null || !Object.prototype.hasOwnProperty.call(data, "tree")) return null;
  const tree = data["tree"];
  if (typeof tree === "string") return tree;
  try {
    return JSON.stringify(tree);
  } catch {
    return null;
  }
}

function errorText(row: Record<string, unknown>): string {
  const data = objectOf(row["data"]);
  const message = typeof data?.["message"] === "string" ? data["message"] : typeof row["message"] === "string" ? row["message"] : "";
  if (message.length > 0 && message.length <= 200 && !message.includes("\n")) return message;
  return "agent-desktop failed";
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
