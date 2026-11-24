import { sourceLink } from "../links.js";
import { asString, notionId, recordOf, type NotionBlock } from "./client.js";
import { readFileLink, type HostedFileLink } from "./files.js";
import type { TextPiece } from "./split.js";

export interface RenderContext {
  readonly titles: ReadonlyMap<string, string>;
  children(id: string): Promise<readonly NotionBlock[]>;
  loadHosted(block: NotionBlock, file: HostedFileLink): Promise<HostedLoad>;
  readonly visiting: Set<string>;
}

export type HostedLoad =
  | { readonly kind: "file"; readonly id: string; readonly name: string }
  | { readonly kind: "failed"; readonly name: string; readonly reason: string };

export interface RenderBag {
  readonly attachments: { name: string }[];
  readonly externalFiles: { url: string }[];
  readonly failures: { name: string; reason: string }[];
  readonly childPageIds: string[];
  readonly skipped: Map<string, number>;
  claim(blockId: string): void;
}

const LIST_TYPES = new Set(["bulleted_list_item", "numbered_list_item", "to_do"]);
const MEDIA_TYPES = new Set(["image", "file", "pdf", "video", "audio"]);
const LINK_TYPES = new Set(["bookmark", "embed", "link_preview"]);

/** Convert one page's blocks to Markdown (spec 0040 §7.3). */
export async function renderBlocks(
  blocks: readonly NotionBlock[],
  ctx: RenderContext,
  bag: RenderBag,
): Promise<TextPiece> {
  const pieces: TextPiece[] = [];
  for (let index = 0; index < blocks.length; ) {
    const block = blocks[index];
    if (block === undefined) break;
    if (LIST_TYPES.has(block.type)) {
      const type = block.type;
      const group: NotionBlock[] = [];
      while (index < blocks.length) {
        const item = blocks[index];
        if (item === undefined || item.type !== type) break;
        group.push(item);
        index += 1;
      }
      pieces.push(await renderList(group, ctx, bag));
      continue;
    }
    pieces.push(await renderOne(block, ctx, bag));
    index += 1;
  }
  return joinPieces(pieces);
}

async function renderOne(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  bag.claim(block.id);
  if (block.type === "paragraph" || block.type === "quote") return renderText(block, ctx, bag);
  if (block.type === "heading_1" || block.type === "heading_2" || block.type === "heading_3") {
    return block.data.is_toggleable === true ? renderToggle(block, ctx, bag) : renderText(block, ctx, bag);
  }
  if (block.type === "divider") return { markdown: "---", words: "" };
  if (block.type === "code") return codePiece(block);
  if (block.type === "equation") return equationPiece(block);
  if (block.type === "toggle") return renderToggle(block, ctx, bag);
  if (block.type === "callout") return renderCallout(block, ctx, bag);
  if (block.type === "table") return renderTable(block, ctx, bag);
  if (MEDIA_TYPES.has(block.type)) return renderMedia(block, ctx, bag);
  if (LINK_TYPES.has(block.type)) return renderUrl(block, ctx, bag);
  if (block.type === "child_page" || block.type === "child_database") return renderChild(block, bag);
  if (block.type === "link_to_page") return renderLinkToPage(block, ctx);
  if (block.type === "column_list") return renderColumns(block, ctx, bag);
  if (block.type === "synced_block") return renderSynced(block, ctx, bag);
  skip(bag, block.type);
  return blank();
}

async function renderText(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const rich = renderRich(block.data.rich_text, ctx);
  const line =
    block.type === "heading_1"
      ? `# ${oneLine(rich.markdown)}`
      : block.type === "heading_2"
        ? `## ${oneLine(rich.markdown)}`
        : block.type === "heading_3"
          ? `### ${oneLine(rich.markdown)}`
          : block.type === "quote"
            ? quote(rich.markdown)
            : rich.markdown;
  return joinPieces([{ markdown: line, words: rich.words }, await childrenOf(block, ctx, bag, true)]);
}

async function renderList(group: readonly NotionBlock[], ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const items: TextPiece[] = [];
  for (let index = 0; index < group.length; index += 1) {
    const block = group[index];
    if (block === undefined) continue;
    bag.claim(block.id);
    const rich = renderRich(block.data.rich_text, ctx);
    const kids = await childrenOf(block, ctx, bag, true);
    const marker = listMarker(block, index);
    const line = `${marker}${oneLine(rich.markdown)}`;
    const markdown = kids.markdown.length === 0 ? line : `${line}\n${indent(kids.markdown)}`;
    items.push({ markdown, words: joinWords(rich.words, kids.words) });
  }
  return { markdown: items.map((item) => item.markdown).join("\n"), words: joinWords(...items.map((item) => item.words)) };
}

function listMarker(block: NotionBlock, index: number): string {
  if (block.type === "numbered_list_item") return `${String(index + 1)}. `;
  if (block.type === "to_do") return block.data.checked === true ? "- [x] " : "- [ ] ";
  return "- ";
}

async function renderToggle(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const rich = renderRich(block.data.rich_text, ctx);
  const kids = await childrenOf(block, ctx, bag, true);
  const summary = oneLine(rich.markdown);
  const inner = kids.markdown.length === 0 ? "" : `\n\n${kids.markdown}\n`;
  return {
    markdown: `<details><summary>${summary}</summary>${inner}\n</details>`,
    words: joinWords(rich.words, kids.words),
  };
}

async function renderCallout(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const rich = renderRich(block.data.rich_text, ctx);
  const icon = emojiIcon(block.data.icon);
  const kids = await childrenOf(block, ctx, bag, true);
  const head = [icon, oneLine(rich.markdown)].filter((part) => part.length > 0).join(" ");
  const lines = [`> [!info]${head.length === 0 ? "" : ` ${head}`}`];
  if (kids.markdown.length > 0) lines.push(quote(kids.markdown));
  return { markdown: lines.join("\n"), words: joinWords(icon, rich.words, kids.words) };
}

async function renderTable(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const rows = block.hasChildren ? await ctx.children(block.id) : [];
  const rendered: Rich[][] = [];
  let width = numberOf(block.data.table_width);
  for (const row of rows) {
    bag.claim(row.id);
    if (row.type !== "table_row") {
      skip(bag, row.type);
      continue;
    }
    const cells = Array.isArray(row.data.cells) ? row.data.cells : [];
    const line = cells.map((cell) => renderRich(cell, ctx));
    if (line.length > width) width = line.length;
    rendered.push(line);
  }
  if (width === 0) return blank();
  const header = block.data.has_column_header === true;
  const lines: string[] = [];
  const words: string[] = [];
  const push = (cells: readonly Rich[]): void => {
    const padded: Rich[] = [];
    for (let index = 0; index < width; index += 1) padded.push(cells[index] ?? { markdown: "", words: "" });
    for (const cell of padded) if (cell.words.trim().length > 0) words.push(cell.words.trim());
    lines.push(`| ${padded.map((cell) => cell.markdown.replace(/\n/g, "<br>")).join(" | ")} |`);
  };
  if (header && rendered[0] !== undefined) push(rendered[0]);
  else lines.push(`| ${emptyCells(width)} |`);
  lines.push(`| ${separator(width)} |`);
  for (const row of header ? rendered.slice(1) : rendered) push(row);
  return { markdown: lines.join("\n"), words: words.join(" ") };
}

async function renderMedia(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const link = readFileLink(block);
  if (link === null) {
    skip(bag, block.type);
    return blank();
  }
  const caption = renderRich(link.caption, ctx);
  const label = safeLabel(caption.words);
  if (link.kind === "external") {
    bag.externalFiles.push({ url: link.url });
    const href = safeUrl(link.url);
    const markdown = href === null ? label : `${bang(block.type)}[${label}](${href})`;
    return { markdown, words: label };
  }
  const loaded = await ctx.loadHosted(block, link);
  if (loaded.kind === "failed") {
    bag.failures.push({ name: loaded.name, reason: loaded.reason });
    return { markdown: label, words: label };
  }
  bag.attachments.push({ name: loaded.name });
  return { markdown: `${bang(block.type)}[${label}](maru://media/${loaded.id})`, words: label };
}

function renderUrl(block: NotionBlock, ctx: RenderContext, bag: RenderBag): TextPiece {
  const rich = renderRich(block.data.caption, ctx);
  const label = safeLabel(rich.words);
  const href = safeUrl(asString(block.data.url));
  if (href === null) {
    skip(bag, block.type);
    return { markdown: label, words: label };
  }
  return { markdown: `[${label}](${href})`, words: label };
}

function renderChild(block: NotionBlock, bag: RenderBag): TextPiece {
  if (block.type === "child_page" || block.type === "child_database") bag.childPageIds.push(block.id);
  const title = asString(block.data.title).trim();
  const label = safeLabel(title.length === 0 ? "Untitled" : title);
  return { markdown: sourceLink(escapePlain(label), block.id), words: label };
}

function renderLinkToPage(block: NotionBlock, ctx: RenderContext): TextPiece {
  const pageId = asString(block.data.page_id);
  const databaseId = asString(block.data.database_id);
  const raw = pageId.length > 0 ? pageId : databaseId;
  const id = dashedId(raw);
  const named = ctx.titles.get(id) ?? id;
  const label = safeLabel(named.length === 0 ? id : named);
  return { markdown: sourceLink(escapePlain(label), id), words: label };
}

async function renderColumns(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const columns = block.hasChildren ? await ctx.children(block.id) : [];
  const pieces: TextPiece[] = [];
  for (const column of columns) {
    bag.claim(column.id);
    if (column.type !== "column") {
      skip(bag, column.type);
      continue;
    }
    pieces.push(await childrenOf(column, ctx, bag, true));
  }
  return joinPieces(pieces);
}

async function renderSynced(block: NotionBlock, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  const from = recordOf(block.data.synced_from);
  const source = from === null ? "" : asString(from.block_id);
  if (source.length > 0) {
    return childrenById(dashedId(source), ctx, quiet(bag));
  }
  return childrenOf(block, ctx, bag, true);
}

async function childrenOf(block: NotionBlock, ctx: RenderContext, bag: RenderBag, claim: boolean): Promise<TextPiece> {
  if (!block.hasChildren) return blank();
  return childrenById(block.id, ctx, claim ? bag : quiet(bag));
}

async function childrenById(id: string, ctx: RenderContext, bag: RenderBag): Promise<TextPiece> {
  if (ctx.visiting.has(id)) return blank();
  ctx.visiting.add(id);
  try {
    return await renderBlocks(await ctx.children(id), ctx, bag);
  } finally {
    ctx.visiting.delete(id);
  }
}

function codePiece(block: NotionBlock): TextPiece {
  const content = richPlain(block.data.rich_text);
  const language = safeLanguage(asString(block.data.language));
  return { markdown: fence(language, content), words: content };
}

function equationPiece(block: NotionBlock): TextPiece {
  const expression = asString(block.data.expression);
  if (expression.includes("$$")) return { markdown: escapePlain(expression), words: expression };
  return { markdown: `$$${expression}$$`, words: expression };
}

interface Rich {
  readonly markdown: string;
  readonly words: string;
}

function renderRich(value: unknown, ctx: RenderContext): Rich {
  if (!Array.isArray(value)) return { markdown: "", words: "" };
  const parts = value.map((item) => renderRichItem(item, ctx));
  return { markdown: parts.map((part) => part.markdown).join(""), words: parts.map((part) => part.words).join("") };
}

function renderRichItem(value: unknown, ctx: RenderContext): Rich {
  const record = recordOf(value);
  if (record === null) return { markdown: "", words: "" };
  const plain = asString(record.plain_text);
  if (record.type === "equation") return inlineEquation(record, plain);
  if (record.type === "mention") return renderMention(record, plain, ctx);
  const annotations = recordOf(record.annotations) ?? {};
  const code = annotations.code === true && !plain.includes("`");
  let markdown = code ? `\`${plain}\`` : escapePlain(plain);
  if (annotations.bold === true) markdown = `**${markdown}**`;
  if (annotations.italic === true) markdown = `*${markdown}*`;
  if (annotations.strikethrough === true) markdown = `~~${markdown}~~`;
  const href = linkHref(record);
  if (href !== null) markdown = `[${markdown}](${href})`;
  return { markdown, words: plain };
}

function inlineEquation(record: Record<string, unknown>, plain: string): Rich {
  const expression = asString(recordOf(record.equation)?.expression);
  const words = expression.length > 0 ? expression : plain;
  if (words.includes("$") || words.includes("\n")) return { markdown: escapePlain(words), words };
  return { markdown: `$${words}$`, words };
}

function renderMention(record: Record<string, unknown>, plain: string, ctx: RenderContext): Rich {
  const mention = recordOf(record.mention);
  const type = mention === null ? "" : asString(mention.type);
  if (type === "page" || type === "database") {
    const raw = type === "page" ? recordOf(mention?.page)?.id : recordOf(mention?.database)?.id;
    let id = asString(raw);
    try {
      id = notionId(id);
    } catch {
      id = asString(raw);
    }
    const visible = plain.trim().length > 0 ? plain : (ctx.titles.get(id) ?? id);
    const label = safeLabel(visible);
    return { markdown: sourceLink(escapePlain(label), id), words: label };
  }
  return { markdown: escapePlain(plain), words: plain };
}

function linkHref(record: Record<string, unknown>): string | null {
  const href = asString(record.href);
  if (href.length > 0) return safeUrl(href);
  const text = recordOf(record.text);
  return safeUrl(asString(recordOf(text?.link)?.url));
}

function richPlain(value: unknown): string {
  return renderRich(value, bareContext()).words;
}

function bareContext(): RenderContext {
  return {
    titles: new Map(),
    children: () => Promise.resolve([]),
    loadHosted: () => Promise.resolve({ kind: "failed", name: "file", reason: "missing" }),
    visiting: new Set(),
  };
}

function emojiIcon(value: unknown): string {
  const icon = recordOf(value);
  if (icon === null || icon.type !== "emoji") return "";
  return asString(icon.emoji);
}

function fence(language: string, content: string): string {
  let size = 3;
  const runs = content.match(/`{3,}/g);
  if (runs !== null) {
    for (const run of runs) if (run.length >= size) size = run.length + 1;
  }
  const ticks = "`".repeat(size);
  const header = language.length === 0 ? ticks : `${ticks}${language}`;
  const body = content.endsWith("\n") ? content : `${content}\n`;
  return `${header}\n${body}${ticks}`;
}

function safeLanguage(value: string): string {
  if (value.length === 0 || value.length > 32) return "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const ok = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (!ok && char !== "_" && char !== "+" && char !== "-" && char !== "#" && char !== ".") return "";
  }
  return value;
}

function quote(markdown: string): string {
  if (markdown.length === 0) return "";
  return markdown
    .split("\n")
    .map((line) => (line.length === 0 ? ">" : `> ${line}`))
    .join("\n");
}

function indent(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => (line.length === 0 ? "" : `  ${line}`))
    .join("\n");
}

function oneLine(value: string): string {
  return value.replace(/\n+/g, " ").trim();
}

function joinPieces(pieces: readonly TextPiece[]): TextPiece {
  const present = pieces.filter((piece) => piece.markdown.length > 0 || piece.words.length > 0);
  return {
    markdown: present.map((piece) => piece.markdown).filter((part) => part.length > 0).join("\n\n"),
    words: joinWords(...present.map((piece) => piece.words)),
  };
}

function joinWords(...parts: string[]): string {
  return parts.map((part) => part.trim()).filter((part) => part.length > 0).join(" ");
}

function blank(): TextPiece {
  return { markdown: "", words: "" };
}

function skip(bag: RenderBag, type: string): void {
  const name = type.length === 0 ? "unsupported" : type.slice(0, 160);
  bag.skipped.set(name, (bag.skipped.get(name) ?? 0) + 1);
}

function quiet(bag: RenderBag): RenderBag {
  return { ...bag, claim: () => undefined };
}

function bang(type: string): string {
  return type === "image" ? "!" : "";
}

function emptyCells(width: number): string {
  const cells: string[] = [];
  for (let index = 0; index < width; index += 1) cells.push("");
  return cells.join(" | ");
}

function separator(width: number): string {
  const cells: string[] = [];
  for (let index = 0; index < width; index += 1) cells.push("---");
  return cells.join(" | ");
}

function dashedId(value: string): string {
  try {
    return notionId(value);
  } catch {
    return value;
  }
}

function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

export function escapePlain(value: string): string {
  let out = "";
  for (const char of value) {
    if ("\\`*_[]~|".includes(char)) out += `\\${char}`;
    else out += char;
  }
  return out;
}

export function safeLabel(value: string): string {
  let out = "";
  for (const char of value) if (char !== "[" && char !== "]") out += char;
  return out;
}

function safeUrl(url: string): string | null {
  if (url.length === 0) return null;
  for (const char of url) {
    if (char === " " || char === "\n" || char === "\r" || char === "\t" || char === "(" || char === ")") return null;
  }
  return url;
}
