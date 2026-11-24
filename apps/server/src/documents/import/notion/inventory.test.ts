import { describe, expect, it } from "vitest";
import { inventoryGaps, readInventory } from "./inventory.js";
import { storedZip } from "./inventory.test-util.js";

const GUIDE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TASKS = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function plain(id: string): string {
  return id.replaceAll("-", "");
}

function eocd(fields: { readonly entries?: number; readonly size?: number; readonly offset?: number }): Uint8Array {
  const bytes = Buffer.alloc(22);
  bytes.writeUInt32LE(0x06054b50, 0);
  bytes.writeUInt16LE(fields.entries ?? 0, 10);
  bytes.writeUInt32LE(fields.size ?? 0, 12);
  bytes.writeUInt32LE(fields.offset ?? 0, 16);
  return new Uint8Array(bytes);
}

describe("Notion export inventory", () => {
  it("reads page and collection ids from file names", () => {
    const entries = readInventory(
      storedZip([
        `Export/Guide ${plain(GUIDE)}.md`,
        `  ${plain(GUIDE)}.csv`,
        `Tasks ${plain(TASKS)}`,
        `__MACOSX/._Guide ${plain(GUIDE)}.md`,
        "Export/",
        "readme.txt",
      ]),
    );
    expect(entries).toEqual([
      { sourceId: GUIDE, title: "Untitled", role: "collection" },
      { sourceId: TASKS, title: "Tasks", role: "page" },
    ]);
    expect(inventoryGaps(entries, new Set([GUIDE]))).toEqual([
      { sourceId: TASKS, reason: "not shared with the integration", role: "page", title: "Tasks" },
    ]);
  });

  it("rejects a file that is not a zip and a ZIP64 archive", () => {
    expect(() => readInventory(Uint8Array.of(1, 2, 3))).toThrow("the inventory file is not a zip archive");
    expect(() => readInventory(eocd({ entries: 0xffff }))).toThrow("the inventory file uses ZIP64, which this importer does not read");
    expect(() => readInventory(eocd({ offset: 0xffffffff }))).toThrow("ZIP64");
    expect(() => readInventory(eocd({ size: 0xffffffff }))).toThrow("ZIP64");
  });
});
