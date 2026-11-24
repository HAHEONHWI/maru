import { describe, expect, it } from "vitest";
import { mapSources, readProperty, type PropertyValue, type SourceSchema } from "./properties.js";

const DB = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOOK = "00000000-0000-4000-8000-000000000001";
const AUTHOR_DB = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const TABLE = { id: "table", name: "Table", type: "table" };
const NONE: PropertyValue = { include: false, value: undefined, title: null, hosted: [], external: [] };

interface Case {
  readonly name: string;
  readonly sources: readonly SourceSchema[];
  readonly fieldId: string;
  readonly key: string;
  readonly payload: Record<string, unknown> | null;
  readonly paged: readonly unknown[] | null;
  readonly schema: Record<string, unknown> | null;
  readonly skip: string | null;
  readonly read: PropertyValue;
  readonly views?: readonly unknown[];
}

function kept(value: unknown): PropertyValue {
  return { include: true, value, title: null, hosted: [], external: [] };
}

function only(properties: Record<string, unknown>): SourceSchema[] {
  return [{ id: DB, properties }];
}

function dual(id: string, databaseId: string, pairedId: string, pairedName: string): Record<string, unknown> {
  return {
    id,
    type: "relation",
    relation: {
      database_id: databaseId,
      type: "dual_property",
      dual_property: { synced_property_id: pairedId, synced_property_name: pairedName },
    },
  };
}

const bookProperties = {
  Name: { id: "title", type: "title", title: {} },
  Authors: dual("authors", AUTHOR_DB, "books", "Books"),
};
const authorProperties = {
  Name: { id: "title", type: "title", title: {} },
  Books: dual("books", BOOK, "authors", "Authors"),
};

const CASES: readonly Case[] = [
  {
    name: "title",
    sources: only({ Name: { id: "title", type: "title", title: {} } }),
    fieldId: "title",
    key: "title",
    payload: { id: "title", type: "title", title: [{ type: "text", plain_text: "Hello" }] },
    paged: null,
    schema: null,
    skip: null,
    read: { ...NONE, title: "Hello" },
  },
  {
    name: "rich text",
    sources: only({ About: { id: "about", type: "rich_text", rich_text: {} } }),
    fieldId: "about",
    key: "about",
    payload: {
      id: "about",
      type: "rich_text",
      rich_text: [{ type: "text", plain_text: "Hello", annotations: { bold: true } }],
    },
    paged: null,
    schema: { type: "text", name: "About" },
    skip: null,
    read: kept("**Hello**"),
  },
  {
    name: "number",
    sources: only({ Score: { id: "score", type: "number", number: { format: "percent" } } }),
    fieldId: "score",
    key: "score",
    payload: { id: "score", type: "number", number: 0 },
    paged: null,
    schema: { type: "number", name: "Score", format: "percent" },
    skip: null,
    read: kept(0),
  },
  {
    name: "select",
    sources: only({
      Tag: { id: "tag", type: "select", select: { options: [{ id: "red", name: "Red", color: "red" }] } },
    }),
    fieldId: "tag",
    key: "tag",
    payload: { id: "tag", type: "select", select: { id: "red", name: "Red", color: "red" } },
    paged: null,
    schema: { type: "select", name: "Tag", options: [{ id: "red", name: "Red", color: "red" }] },
    skip: null,
    read: kept("red"),
  },
  {
    name: "multi_select",
    sources: only({
      Tags: { id: "tags", type: "multi_select", multi_select: { options: [{ id: "a", name: "A" }, { id: "b", name: "B" }] } },
    }),
    fieldId: "tags",
    key: "tags",
    payload: { id: "tags", type: "multi_select", multi_select: [{ id: "a" }, { id: "b" }] },
    paged: null,
    schema: { type: "multi_select", name: "Tags", options: [{ id: "a", name: "A" }, { id: "b", name: "B" }] },
    skip: null,
    read: kept(["a", "b"]),
  },
  {
    name: "status",
    sources: only({
      Stage: {
        id: "state",
        type: "status",
        status: {
          options: [{ id: "doing", name: "Doing", color: "blue" }],
          groups: [{ name: "In progress", option_ids: ["doing"] }],
        },
      },
    }),
    fieldId: "state",
    key: "state",
    payload: { id: "state", type: "status", status: { id: "doing", name: "Doing" } },
    paged: null,
    schema: {
      type: "select",
      name: "Stage",
      options: [{ id: "doing", name: "Doing", color: "blue", group: "In progress" }],
    },
    skip: null,
    read: kept("doing"),
    views: [TABLE, { id: "board", name: "Board", type: "board", group: "state" }],
  },
  {
    name: "date",
    sources: only({ When: { id: "when", type: "date", date: {} } }),
    fieldId: "when",
    key: "when",
    payload: { id: "when", type: "date", date: { start: "2026-01-02", end: "2026-01-03", time_zone: "UTC" } },
    paged: null,
    schema: { type: "date", name: "When" },
    skip: null,
    read: kept({ start: "2026-01-02", end: "2026-01-03", timeZone: "UTC" }),
  },
  {
    name: "checkbox",
    sources: only({ Done: { id: "done", type: "checkbox", checkbox: {} } }),
    fieldId: "done",
    key: "done",
    payload: { id: "done", type: "checkbox", checkbox: false },
    paged: null,
    schema: { type: "checkbox", name: "Done" },
    skip: null,
    read: kept(false),
  },
  {
    name: "url",
    sources: only({ Site: { id: "site", type: "url", url: {} } }),
    fieldId: "site",
    key: "site",
    payload: { id: "site", type: "url", url: "https://example.com" },
    paged: null,
    schema: { type: "url", name: "Site" },
    skip: null,
    read: kept("https://example.com"),
  },
  {
    name: "email",
    sources: only({ Mail: { id: "mail", type: "email", email: {} } }),
    fieldId: "mail",
    key: "mail",
    payload: { id: "mail", type: "email", email: "person@example.com" },
    paged: null,
    schema: { type: "email", name: "Mail" },
    skip: null,
    read: kept("person@example.com"),
  },
  {
    name: "phone",
    sources: only({ Phone: { id: "phone", type: "phone", phone: {} } }),
    fieldId: "phone",
    key: "phone",
    payload: { id: "phone", type: "phone", phone: "555-0100" },
    paged: null,
    schema: { type: "phone", name: "Phone" },
    skip: null,
    read: kept("555-0100"),
  },
  {
    name: "files",
    sources: only({ Cover: { id: "cover", type: "files", files: {} } }),
    fieldId: "cover",
    key: "cover",
    payload: {
      id: "cover",
      type: "files",
      files: [
        { name: "pic.png", type: "file", file: { url: "https://files.example/pic.png", expiry_time: "2099-01-01T00:00:00.000Z" } },
        { name: "site", type: "external", external: { url: "https://example.com/a" } },
      ],
    },
    paged: null,
    schema: { type: "files", name: "Cover" },
    skip: null,
    read: {
      include: false,
      value: undefined,
      title: null,
      hosted: [{ name: "pic.png", url: "https://files.example/pic.png", expiry: "2099-01-01T00:00:00.000Z" }],
      external: ["https://example.com/a"],
    },
  },
  {
    name: "relation",
    sources: [
      { id: BOOK, properties: bookProperties },
      { id: AUTHOR_DB, properties: authorProperties },
    ],
    fieldId: "authors",
    key: "authors",
    payload: { id: "authors", type: "relation", has_more: true, relation: [{ id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }] },
    paged: [
      { type: "relation", relation: { id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }, id: "item-1" },
      { type: "relation", relation: { id: "cccccccccccccccccccccccccccccccc" }, id: "item-2" },
    ],
    schema: { type: "relation", name: "Authors", owner: true, collection: AUTHOR_DB, paired: "books" },
    skip: null,
    read: kept(["bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "cccccccc-cccc-cccc-cccc-cccccccccccc"]),
  },
  {
    name: "paired relation",
    sources: [
      { id: AUTHOR_DB, properties: authorProperties },
      { id: BOOK, properties: bookProperties },
    ],
    fieldId: "books",
    key: "books",
    payload: { id: "books", type: "relation", relation: [{ id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }] },
    paged: null,
    schema: { type: "relation", name: "Books", owner: false, collection: BOOK, paired: "authors" },
    skip: null,
    read: NONE,
  },
  {
    name: "created_time",
    sources: only({ Created: { id: "made", type: "created_time", created_time: {} } }),
    fieldId: "made",
    key: "made",
    payload: { id: "made", type: "created_time", created_time: "2026-01-02T03:04:05.000Z" },
    paged: null,
    schema: { type: "created", name: "Created" },
    skip: null,
    read: NONE,
  },
  {
    name: "last_edited_time",
    sources: only({ Edited: { id: "edited", type: "last_edited_time", last_edited_time: {} } }),
    fieldId: "edited",
    key: "edited",
    payload: { id: "edited", type: "last_edited_time", last_edited_time: "2026-01-03T03:04:05.000Z" },
    paged: null,
    schema: { type: "updated", name: "Edited" },
    skip: null,
    read: NONE,
  },
  {
    name: "formula",
    sources: only({ Calc: { id: "calc", type: "formula", formula: {} } }),
    fieldId: "calc",
    key: "calc",
    payload: { id: "calc", type: "formula", formula: { type: "string", string: "Hello" } },
    paged: null,
    schema: { type: "snapshot", name: "Calc", origin: "formula" },
    skip: null,
    read: kept("Hello"),
  },
  {
    name: "rollup",
    sources: only({ Total: { id: "total", type: "rollup", rollup: {} } }),
    fieldId: "total",
    key: "total",
    payload: { id: "total", type: "rollup", rollup: { type: "number", number: 3 } },
    paged: null,
    schema: { type: "snapshot", name: "Total", origin: "rollup" },
    skip: null,
    read: kept(3),
  },
  {
    name: "people",
    sources: only({ Who: { id: "who", type: "people", people: {} } }),
    fieldId: "who",
    key: "who",
    payload: { id: "who", type: "people", people: [{ id: "p1", name: "Test Person" }] },
    paged: null,
    schema: { type: "snapshot", name: "Who", origin: "person" },
    skip: null,
    read: kept(["Test Person"]),
  },
  {
    name: "created_by",
    sources: only({ Maker: { id: "maker", type: "created_by", created_by: {} } }),
    fieldId: "maker",
    key: "maker",
    payload: { id: "maker", type: "created_by", created_by: { id: "p1", name: "Test Person" } },
    paged: null,
    schema: { type: "snapshot", name: "Maker", origin: "created_by" },
    skip: null,
    read: kept("Test Person"),
  },
  {
    name: "last_edited_by",
    sources: only({ Editor: { id: "editor", type: "last_edited_by", last_edited_by: {} } }),
    fieldId: "editor",
    key: "editor",
    payload: { id: "editor", type: "last_edited_by", last_edited_by: { id: "p1", name: "Test Person" } },
    paged: null,
    schema: { type: "snapshot", name: "Editor", origin: "last_edited_by" },
    skip: null,
    read: kept("Test Person"),
  },
  {
    name: "unique_id",
    sources: only({ Key: { id: "key", type: "unique_id", unique_id: {} } }),
    fieldId: "key",
    key: "key",
    payload: { id: "key", type: "unique_id", unique_id: { prefix: "TASK", number: 4 } },
    paged: null,
    schema: { type: "snapshot", name: "Key", origin: "unique_id" },
    skip: null,
    read: kept("TASK-4"),
  },
  {
    name: "button",
    sources: only({ Go: { id: "go", type: "button", button: {} } }),
    fieldId: "go",
    key: "go",
    payload: { id: "go", type: "button", button: {} },
    paged: null,
    schema: null,
    skip: "button",
    read: NONE,
  },
  {
    name: "verification",
    sources: only({ Check: { id: "check", type: "verification", verification: {} } }),
    fieldId: "check",
    key: "check",
    payload: { id: "check", type: "verification", verification: {} },
    paged: null,
    schema: null,
    skip: "verification",
    read: NONE,
  },
  {
    name: "unsupported property",
    sources: only({ Where: { id: "where", type: "place", place: {} } }),
    fieldId: "where",
    key: "where",
    payload: { id: "where", type: "place", place: {} },
    paged: null,
    schema: null,
    skip: "unsupported property: place",
    read: NONE,
  },
];

describe("Notion property mapping", () => {
  it.each(CASES)("$name", (row) => {
    const mapped = mapSources(row.sources);
    const field = mapped.flatMap((source) => source.fields).find((item) => item.notionId === row.fieldId);
    if (field === undefined) throw new Error(`missing ${row.fieldId}`);
    expect(field.key).toBe(row.key);
    expect(field.schema).toEqual(row.schema);
    expect(field.skip).toBe(row.skip);
    expect(readProperty(field, row.payload, row.paged, new Map())).toEqual(row.read);
    if (row.views !== undefined) {
      const source = mapped.find((item) => item.fields.some((itemField) => itemField.notionId === row.fieldId));
      expect(source?.views).toEqual(row.views);
    }
  });
});
