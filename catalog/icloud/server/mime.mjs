const TEXT_CAP = 80_000;

export function parseRfc822(raw) {
  const text = typeof raw === "string" ? raw : Buffer.from(raw).toString("latin1");
  const splitAt = text.indexOf("\r\n\r\n");
  const head = splitAt < 0 ? text : text.slice(0, splitAt);
  const body = splitAt < 0 ? "" : text.slice(splitAt + 4);
  const headers = parseHeaders(head);
  const walked = splitAt < 0 || body.length === 0
    ? { text: "", attachments: [] }
    : walk(
        headers.get("content-type") ?? "text/plain",
        headers.get("content-transfer-encoding") ?? "7bit",
        headers.get("content-disposition") ?? "",
        body,
      );
  return {
    date: decodeHeader(headers.get("date") ?? ""),
    from: decodeHeader(headers.get("from") ?? ""),
    subject: decodeHeader(headers.get("subject") ?? ""),
    text: cap(walked.text),
    attachments: walked.attachments,
  };
}

function walk(contentType, encoding, disposition, body) {
  const type = mediaType(contentType);
  if (type.startsWith("multipart/")) {
    const boundary = param(contentType, "boundary");
    if (boundary.length === 0) return { text: "", attachments: [] };
    const pieces = splitMultipart(body, boundary).map(parsePart);
    if (type === "multipart/alternative") {
      const plain = pieces.find((piece) => piece.kind === "plain");
      const html = pieces.find((piece) => piece.kind === "html");
      const chosen = plain ?? html;
      return {
        text: chosen?.text ?? "",
        attachments: pieces.flatMap((piece) => piece.attachments),
      };
    }
    return {
      text: pieces.map((piece) => piece.text).filter((part) => part.length > 0).join("\n\n"),
      attachments: pieces.flatMap((piece) => piece.attachments),
    };
  }
  const decoded = decodeTransfer(body, encoding, param(contentType, "charset") || "utf-8");
  if (type === "text/plain") return { text: decoded.trim(), attachments: [], kind: "plain" };
  if (type === "text/html") return { text: stripHtml(decoded), attachments: [], kind: "html" };
  const name = filenameOf(disposition, contentType);
  return { text: "", attachments: name === null ? [] : [name], kind: "file" };
}

function parsePart(raw) {
  const splitAt = raw.indexOf("\r\n\r\n");
  const head = splitAt < 0 ? raw : raw.slice(0, splitAt);
  const body = splitAt < 0 ? "" : raw.slice(splitAt + 4);
  const headers = parseHeaders(head);
  return walk(
    headers.get("content-type") ?? "text/plain",
    headers.get("content-transfer-encoding") ?? "7bit",
    headers.get("content-disposition") ?? "",
    body,
  );
}

function splitMultipart(body, boundary) {
  const marker = `--${boundary}`;
  const parts = [];
  let cursor = body.indexOf(marker);
  while (cursor >= 0) {
    if (body.startsWith(`${marker}--`, cursor)) break;
    const lineEnd = body.indexOf("\r\n", cursor);
    if (lineEnd < 0) break;
    const contentStart = lineEnd + 2;
    const next = body.indexOf(`\r\n${marker}`, contentStart);
    parts.push(body.slice(contentStart, next < 0 ? body.length : next));
    if (next < 0) break;
    cursor = next + 2;
  }
  return parts;
}

function parseHeaders(head) {
  const unfolded = head.replace(/\r\n[ \t]+/g, " ");
  const headers = new Map();
  for (const line of unfolded.split("\r\n")) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    const name = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();
    if (!headers.has(name)) headers.set(name, value);
  }
  return headers;
}

function mediaType(contentType) {
  return contentType.split(";")[0]?.trim().toLowerCase() ?? "text/plain";
}

function param(header, name) {
  const pattern = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i");
  const match = pattern.exec(header);
  if (match === null) return "";
  return (match[1] ?? match[2] ?? "").trim();
}

function filenameOf(disposition, contentType) {
  const starred = /filename\*\s*=\s*([^']*)''([^;\s]+)/i.exec(disposition)
    ?? /filename\*\s*=\s*([^']*)''([^;\s]+)/i.exec(contentType);
  if (starred !== null) {
    try {
      return decodeURIComponent(starred[2] ?? "");
    } catch {
      return starred[2] ?? "";
    }
  }
  const quoted = /filename\s*=\s*"([^"]*)"/i.exec(disposition)
    ?? /name\s*=\s*"([^"]*)"/i.exec(contentType)
    ?? /filename\s*=\s*([^;\s]+)/i.exec(disposition)
    ?? /name\s*=\s*([^;\s]+)/i.exec(contentType);
  if (quoted === null) return null;
  const value = (quoted[1] ?? "").replace(/^"(.*)"$/, "$1");
  const decoded = decodeHeader(value).trim();
  return decoded.length === 0 ? null : decoded;
}

export function decodeHeader(value) {
  const unfolded = value.replace(/\r\n[ \t]+/g, " ");
  const pattern = /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g;
  let out = "";
  let last = 0;
  let previous = -1;
  for (const match of unfolded.matchAll(pattern)) {
    const start = match.index ?? 0;
    const gap = unfolded.slice(last, start);
    if (!(previous === last && /^\s*$/.test(gap))) out += gap;
    out += decodeWord(match[1] ?? "utf-8", match[2] ?? "B", match[3] ?? "");
    last = start + match[0].length;
    previous = last;
  }
  out += unfolded.slice(last);
  return out.trim();
}

function decodeWord(charset, encoding, data) {
  if (encoding.toUpperCase() === "B") return decodeCharset(Buffer.from(data, "base64"), charset);
  return decodeCharset(decodeQuotedPrintable(data.replace(/_/g, " ")), charset);
}

function decodeTransfer(body, encoding, charset) {
  const kind = encoding.trim().toLowerCase();
  if (kind === "base64") return decodeCharset(Buffer.from(body.replace(/\s+/g, ""), "base64"), charset);
  if (kind === "quoted-printable") return decodeCharset(decodeQuotedPrintable(body), charset);
  return decodeCharset(Buffer.from(body, "latin1"), charset);
}

function decodeQuotedPrintable(value) {
  const stripped = value.replace(/=\r\n/g, "").replace(/=\n/g, "");
  const bytes = [];
  for (let index = 0; index < stripped.length; index += 1) {
    if (stripped[index] === "=" && /^[0-9A-Fa-f]{2}$/.test(stripped.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(stripped.slice(index + 1, index + 3), 16));
      index += 2;
      continue;
    }
    bytes.push(stripped.charCodeAt(index) & 0xff);
  }
  return Buffer.from(bytes);
}

function decodeCharset(bytes, charset) {
  const name = charset.toLowerCase().replace(/[^a-z0-9-]/g, "");
  if (name === "iso-8859-1" || name === "latin1" || name === "windows-1252") return bytes.toString("latin1");
  return bytes.toString("utf8");
}

function stripHtml(html) {
  const without = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  const text = without.replace(/<[^>]+>/g, " ");
  return decodeEntities(text).replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function decodeEntities(value) {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => fromCode(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec) => fromCode(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function fromCode(code) {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return "";
  return String.fromCodePoint(code);
}

function cap(text) {
  return text.length > TEXT_CAP ? text.slice(0, TEXT_CAP) : text;
}

export function headerValues(raw, names) {
  const text = typeof raw === "string" ? raw : Buffer.from(raw).toString("latin1");
  const splitAt = text.indexOf("\r\n\r\n");
  const headers = parseHeaders(splitAt < 0 ? text : text.slice(0, splitAt));
  const out = {};
  for (const name of names) out[name] = decodeHeader(headers.get(name.toLowerCase()) ?? "");
  return out;
}

export function encodeHeader(value) {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words = [];
  let current = "";
  for (const char of value) {
    if (Buffer.byteLength(current + char, "utf8") > 42) {
      words.push(current);
      current = "";
    }
    current += char;
  }
  words.push(current);
  return words.map((word) => `=?utf-8?B?${Buffer.from(word, "utf8").toString("base64")}?=`).join("\r\n ");
}

export function buildMessage(parts) {
  const lines = [
    `Date: ${new Date(parts.date).toUTCString()}`,
    `From: ${parts.from}`,
    `To: ${parts.to.join(", ")}`,
  ];
  if (parts.cc.length > 0) lines.push(`Cc: ${parts.cc.join(", ")}`);
  if (parts.bcc !== undefined && parts.bcc.length > 0) lines.push(`Bcc: ${parts.bcc.join(", ")}`);
  lines.push(`Subject: ${encodeHeader(parts.subject)}`);
  lines.push(`Message-ID: ${parts.messageId}`);
  if (parts.inReplyTo !== undefined && parts.inReplyTo.length > 0) lines.push(`In-Reply-To: ${parts.inReplyTo}`);
  if (parts.references !== undefined && parts.references.length > 0) lines.push(`References: ${parts.references}`);
  lines.push("MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64");
  const body = Buffer.from(parts.text.replace(/\r\n|\r|\n/g, "\r\n"), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  return `${lines.join("\r\n")}\r\n\r\n${body.endsWith("\r\n") ? body : `${body}\r\n`}`;
}
