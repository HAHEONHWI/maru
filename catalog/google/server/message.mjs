export const BODY_LIMIT = 20_000;

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  hellip: "…",
  middot: "·",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  trade: "™",
  laquo: "«",
  raquo: "»",
  times: "×",
  euro: "€",
  zwj: "",
  zwnj: "",
  shy: "",
};

const BLOCK = /<\s*\/?\s*(?:p|div|br|table|ul|ol|h[1-6]|blockquote|pre|hr|section|article|header|footer|center|dl|dt|dd)\b[^>]*>/gi;

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (found, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return found;
      try {
        return String.fromCodePoint(code);
      } catch {
        return found;
      }
    }
    const named = ENTITIES[name.toLowerCase()];
    return named === undefined ? found : named;
  });
}

export function collapseText(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v\u00a0\u200b ]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function htmlToText(html) {
  const text = String(html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\s*(head|style|script|title|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(?:head|style|script)\b[^>]*\/?>/gi, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/<\s*li\b[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*t[dh]\s*>/gi, " ")
    .replace(/<\s*\/\s*tr\s*>/gi, "\n")
    .replace(BLOCK, "\n")
    .replace(/<[^>]*>/g, "");
  return collapseText(decodeEntities(text));
}

export function base64UrlBytes(data) {
  const clean = String(data).replace(/[\s=]+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function decodeBytes(bytes, charset) {
  const label = String(charset ?? "").trim().toLowerCase() || "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function charsetOf(contentType) {
  const match = /charset\s*=\s*"?([^";\s]+)"?/i.exec(String(contentType ?? ""));
  return match?.[1];
}

export function cutBody(body, offset = 0, limit = BODY_LIMIT) {
  const start = Math.max(0, Math.min(offset, body.length));
  const piece = body.slice(start, start + limit);
  const end = start + piece.length;
  const remaining = body.length - end;
  return {
    body: piece,
    ...(start > 0 ? { bodyOffset: start } : {}),
    ...(remaining > 0
      ? {
          bodyCut: `The body was cut after ${String(end)} of ${String(body.length)} characters; ${String(remaining)} characters remain. Call again with offset ${String(end)} to read on.`,
        }
      : {}),
  };
}

function header(headers, name) {
  const found = headers.find((item) => String(item?.name ?? "").toLowerCase() === name);
  return typeof found?.value === "string" ? found.value : undefined;
}

function walk(part, found) {
  if (part === null || typeof part !== "object") return;
  const headers = Array.isArray(part.headers) ? part.headers : [];
  const type = String(part.mimeType ?? header(headers, "content-type") ?? "").toLowerCase();
  const filename = typeof part.filename === "string" ? part.filename : "";
  const size = typeof part.body?.size === "number" ? part.body.size : 0;
  if (filename.length > 0 || (typeof part.body?.attachmentId === "string" && !type.startsWith("multipart/"))) {
    const attachmentId = typeof part.body?.attachmentId === "string" ? part.body.attachmentId : undefined;
    found.attachments.push({
      name: filename || "(no name)",
      size,
      type: type || "application/octet-stream",
      ...(attachmentId === undefined ? {} : { attachmentId }),
    });
    return;
  }
  if (Array.isArray(part.parts) && part.parts.length > 0) {
    for (const child of part.parts) walk(child, found);
    return;
  }
  if (typeof part.body?.data !== "string") return;
  const charset = charsetOf(header(headers, "content-type"));
  let text;
  try {
    text = decodeBytes(base64UrlBytes(part.body.data), charset);
  } catch {
    return;
  }
  if (type.startsWith("text/html")) found.html.push(text);
  else if (type.startsWith("text/plain") || type === "") found.plain.push(text);
}

export function messageBodyText(payload) {
  const found = { plain: [], html: [], attachments: [] };
  walk(payload, found);
  const plain = collapseText(found.plain.join("\n\n"));
  const body = plain.length > 0 ? plain : htmlToText(found.html.join("\n"));
  return { body, attachments: found.attachments };
}

export function readableMessage(message, { offset = 0, limit = BODY_LIMIT } = {}) {
  const payload = message?.payload ?? {};
  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const { body, attachments } = messageBodyText(payload);
  const fields = {};
  for (const name of ["subject", "from", "to", "cc", "date"]) {
    const value = header(headers, name);
    if (value !== undefined) fields[name] = value;
  }
  return {
    ...(typeof message?.id === "string" ? { id: message.id } : {}),
    ...(typeof message?.threadId === "string" ? { threadId: message.threadId } : {}),
    ...fields,
    ...cutBody(body, offset, limit),
    attachments,
  };
}
