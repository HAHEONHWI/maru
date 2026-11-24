import { describe, expect, it } from "vitest";
import { textMatches } from "../plaintext.js";
import { sourceLink } from "../links.js";
import { renderBlocks, type RenderBag, type RenderContext } from "./blocks.js";
import type { NotionBlock } from "./client.js";

const CHILD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const HASH = "ab".repeat(32);
const MEDIA = `maru://media/${HASH}`;

function text(value: string, annotations: Record<string, boolean> = {}): Record<string, unknown> {
  return { type: "text", plain_text: value, annotations };
}

function block(type: string, data: Record<string, unknown>, hasChildren = false, id = type): NotionBlock {
  return { id, type, hasChildren, data };
}

async function render(
  blocks: readonly NotionBlock[],
  children: ReadonlyMap<string, readonly NotionBlock[]> = new Map(),
): Promise<{ markdown: string; words: string; bag: RenderBag }> {
  const bag: RenderBag = {
    attachments: [],
    externalFiles: [],
    failures: [],
    childPageIds: [],
    skipped: new Map(),
    claim: () => undefined,
  };
  const ctx: RenderContext = {
    titles: new Map([[CHILD, "Child"]]),
    visiting: new Set(),
    children: (id) => Promise.resolve(children.get(id) ?? []),
    loadHosted: (_block, file) => Promise.resolve({ kind: "file", id: HASH, name: file.name }),
  };
  const piece = await renderBlocks(blocks, ctx, bag);
  return { markdown: piece.markdown, words: piece.words, bag };
}

function fileData(url: string, caption = ""): Record<string, unknown> {
  return {
    type: "file",
    file: { url, expiry_time: "2099-01-01T00:00:00.000Z" },
    caption: caption.length === 0 ? [] : [text(caption)],
  };
}

const rows: {
  name: string;
  blocks: NotionBlock[];
  children?: Map<string, NotionBlock[]>;
  markdown: string;
  words: string;
  skipped?: string[];
  attachment?: string;
  external?: string;
}[] = [
  { name: "paragraph", blocks: [block("paragraph", { rich_text: [text("Hello")] })], markdown: "Hello", words: "Hello" },
  { name: "heading 1", blocks: [block("heading_1", { rich_text: [text("Title")] })], markdown: "# Title", words: "Title" },
  { name: "heading 2", blocks: [block("heading_2", { rich_text: [text("Section")] })], markdown: "## Section", words: "Section" },
  { name: "heading 3", blocks: [block("heading_3", { rich_text: [text("Detail")] })], markdown: "### Detail", words: "Detail" },
  { name: "quote", blocks: [block("quote", { rich_text: [text("Quoted")] })], markdown: "> Quoted", words: "Quoted" },
  { name: "divider", blocks: [block("divider", {})], markdown: "---", words: "" },
  {
    name: "code",
    blocks: [block("code", { rich_text: [text("const n = 1;")], language: "ts" })],
    markdown: "```ts\nconst n = 1;\n```",
    words: "const n = 1;",
  },
  {
    name: "equation",
    blocks: [block("equation", { expression: "e=mc^2" })],
    markdown: "$$e=mc^2$$",
    words: "e=mc^2",
  },
  {
    name: "lists",
    blocks: [
      block("bulleted_list_item", { rich_text: [text("Parent")] }, true, "bullet"),
      block("numbered_list_item", { rich_text: [text("First")] }, false, "n1"),
      block("numbered_list_item", { rich_text: [text("Second")] }, false, "n2"),
      block("to_do", { rich_text: [text("Open")], checked: false }, false, "t1"),
      block("to_do", { rich_text: [text("Done")], checked: true }, false, "t2"),
    ],
    children: new Map([["bullet", [block("bulleted_list_item", { rich_text: [text("Nested")] }, false, "nested")]]]),
    markdown: "- Parent\n  - Nested\n\n1. First\n2. Second\n\n- [ ] Open\n- [x] Done",
    words: "Parent Nested First Second Open Done",
  },
  {
    name: "toggle",
    blocks: [block("toggle", { rich_text: [text("Toggle title")] }, true, "toggle")],
    children: new Map([["toggle", [block("paragraph", { rich_text: [text("Hidden")] })]]]),
    markdown: "<details><summary>Toggle title</summary>\n\nHidden\n\n</details>",
    words: "Toggle title Hidden",
  },
  {
    name: "toggle heading",
    blocks: [block("heading_2", { rich_text: [text("Toggle heading")], is_toggleable: true }, true, "toggle-heading")],
    children: new Map([["toggle-heading", [block("paragraph", { rich_text: [text("Inside")] })]]]),
    markdown: "<details><summary>Toggle heading</summary>\n\nInside\n\n</details>",
    words: "Toggle heading Inside",
  },
  {
    name: "callout",
    blocks: [block("callout", { rich_text: [text("Watch")], icon: { type: "emoji", emoji: "💡" } }, true, "callout")],
    children: new Map([["callout", [block("paragraph", { rich_text: [text("More")] })]]]),
    markdown: "> [!info] 💡 Watch\n> More",
    words: "💡 Watch More",
  },
  {
    name: "table",
    blocks: [block("table", { has_column_header: true, table_width: 2 }, true, "table")],
    children: new Map([
      [
        "table",
        [
          block("table_row", { cells: [[text("Name")], [text("Value")]] }, false, "r1"),
          block("table_row", { cells: [[text("A")], [text("line1\nline2")]] }, false, "r2"),
        ],
      ],
    ]),
    markdown: "| Name | Value |\n| --- | --- |\n| A | line1<br>line2 |",
    words: "Name Value A line1\nline2",
  },
  {
    name: "image",
    blocks: [block("image", fileData("https://files.example/diagram.png", "Diagram"))],
    markdown: `![Diagram](${MEDIA})`,
    words: "Diagram",
    attachment: "diagram.png",
  },
  {
    name: "file",
    blocks: [block("file", fileData("https://files.example/brief.txt"))],
    markdown: `[](${MEDIA})`,
    words: "",
    attachment: "brief.txt",
  },
  {
    name: "pdf",
    blocks: [block("pdf", fileData("https://files.example/paper.pdf"))],
    markdown: `[](${MEDIA})`,
    words: "",
    attachment: "paper.pdf",
  },
  {
    name: "video",
    blocks: [block("video", fileData("https://files.example/clip.mp4"))],
    markdown: `[](${MEDIA})`,
    words: "",
    attachment: "clip.mp4",
  },
  {
    name: "audio",
    blocks: [block("audio", fileData("https://files.example/sound.mp3"))],
    markdown: `[](${MEDIA})`,
    words: "",
    attachment: "sound.mp3",
  },
  {
    name: "bookmark",
    blocks: [block("bookmark", { url: "https://example.com/bookmark", caption: [text("Bookmark")] })],
    markdown: "[Bookmark](https://example.com/bookmark)",
    words: "Bookmark",
  },
  {
    name: "embed",
    blocks: [block("embed", { url: "https://example.com/embed", caption: [text("Embed")] })],
    markdown: "[Embed](https://example.com/embed)",
    words: "Embed",
  },
  {
    name: "link preview",
    blocks: [block("link_preview", { url: "https://example.com/preview", caption: [text("Preview")] })],
    markdown: "[Preview](https://example.com/preview)",
    words: "Preview",
  },
  {
    name: "child page",
    blocks: [block("child_page", { title: "Child" }, false, CHILD)],
    markdown: sourceLink("Child", CHILD),
    words: "Child",
  },
  {
    name: "child database",
    blocks: [block("child_database", { title: "Tasks" }, false, "cccccccc-cccc-4ccc-8ccc-cccccccccccc")],
    markdown: sourceLink("Tasks", "cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    words: "Tasks",
  },
  {
    name: "link to page",
    blocks: [block("link_to_page", { type: "page_id", page_id: CHILD })],
    markdown: sourceLink("Child", CHILD),
    words: "Child",
  },
  {
    name: "page mention",
    blocks: [
      block("paragraph", {
        rich_text: [{ type: "mention", plain_text: "Child", mention: { type: "page", page: { id: CHILD } } }],
      }),
    ],
    markdown: sourceLink("Child", CHILD),
    words: "Child",
  },
  {
    name: "date mention",
    blocks: [
      block("paragraph", {
        rich_text: [{ type: "mention", plain_text: "2026-01-02", mention: { type: "date", date: { start: "2026-01-02" } } }],
      }),
    ],
    markdown: "2026-01-02",
    words: "2026-01-02",
  },
  {
    name: "user mention",
    blocks: [
      block("paragraph", {
        rich_text: [{ type: "mention", plain_text: "Test Person", mention: { type: "user", user: {} } }],
      }),
    ],
    markdown: "Test Person",
    words: "Test Person",
  },
  {
    name: "column list",
    blocks: [block("column_list", {}, true, "columns")],
    children: new Map([
      ["columns", [block("column", {}, true, "left"), block("column", {}, true, "right")]],
      ["left", [block("paragraph", { rich_text: [text("Left")] })]],
      ["right", [block("paragraph", { rich_text: [text("Right")] })]],
    ]),
    markdown: "Left\n\nRight",
    words: "Left Right",
  },
  {
    name: "synced block",
    blocks: [
      block("synced_block", { synced_from: null }, true, "sync"),
      block("synced_block", { synced_from: { block_id: "sync" } }, false, "sync-ref"),
    ],
    children: new Map([["sync", [block("paragraph", { rich_text: [text("Copied line")] })]]]),
    markdown: "Copied line\n\nCopied line",
    words: "Copied line Copied line",
  },
  {
    name: "table of contents, breadcrumb, and unsupported",
    blocks: [block("table_of_contents", {}), block("breadcrumb", {}), block("unsupported", {})],
    markdown: "",
    words: "",
    skipped: ["table_of_contents", "breadcrumb", "unsupported"],
  },
  {
    name: "stray table row and column",
    blocks: [block("table_row", { cells: [[text("Lost")]] }), block("column", {})],
    markdown: "",
    words: "",
    skipped: ["table_row", "column"],
  },
  {
    name: "literal star",
    blocks: [block("paragraph", { rich_text: [text("a * b")] })],
    markdown: "a \\* b",
    words: "a * b",
  },
  {
    name: "external image",
    blocks: [
      block("image", {
        type: "external",
        external: { url: "https://example.com/cover.png" },
        caption: [text("Cover")],
      }),
    ],
    markdown: "![Cover](https://example.com/cover.png)",
    words: "Cover",
    external: "https://example.com/cover.png",
  },
];

describe("Notion block mapping", () => {
  it.each(rows)("$name", async (row) => {
    const rendered = await render(row.blocks, row.children);
    expect(rendered.markdown).toBe(row.markdown);
    expect(rendered.words).toBe(row.words);
    expect(textMatches(row.words, row.markdown)).toBe(true);
    if (row.attachment !== undefined) expect(rendered.bag.attachments.map((item) => item.name)).toEqual([row.attachment]);
    if (row.external !== undefined) expect(rendered.bag.externalFiles.map((item) => item.url)).toEqual([row.external]);
    if (row.skipped !== undefined) expect([...rendered.bag.skipped.keys()]).toEqual(row.skipped);
  });
});
