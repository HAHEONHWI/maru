import { describe, expect, it } from "vitest";
import { ARTIFACT_FILE_LIMIT, artifactFile, artifactPath, attachment, message } from "./model.js";
import { parse } from "./schema.js";

const MEDIA = "a".repeat(64);
const OTHER = "b".repeat(64);

const file = {
  path: "app.js",
  mediaId: OTHER,
  mimeType: "text/javascript",
  size: 4,
};

describe("artifact file paths", () => {
  it("accepts a relative path and a name that only starts with dots", () => {
    for (const path of ["index.html", "js/app.js", "..hidden", ".hidden", "dir/..hidden"]) {
      expect(parse(artifactPath, path).ok).toBe(true);
    }
  });

  it("refuses a path that leaves the folder", () => {
    for (const path of ["", "/index.html", "../secret", "js/../../secret", "js/./app.js", ".", "..", "a\\b", "a//b"]) {
      expect(parse(artifactPath, path).ok).toBe(false);
    }
    expect(parse(artifactPath, `${"a/".repeat(600)}b`).ok).toBe(false);
  });
});

describe("attachment files", () => {
  it("accepts a single file with no files field", () => {
    const parsed = parse(attachment, { media: MEDIA, name: "note.txt", type: "text/plain", size: 4 });
    expect(parsed).toEqual({ ok: true, value: { media: MEDIA, name: "note.txt", type: "text/plain", size: 4 } });
  });

  it("accepts a folder list and refuses an empty one, an extra field, and too many files", () => {
    expect(parse(attachment, { media: MEDIA, name: "board", type: "text/html", size: 4, files: [file] }).ok).toBe(true);
    expect(parse(artifactFile, file).ok).toBe(true);
    expect(parse(artifactFile, { ...file, extra: 1 }).ok).toBe(false);
    expect(
      parse(attachment, { media: MEDIA, name: "board", type: "text/html", size: 0, files: [] }).ok,
    ).toBe(false);
    const tooMany = Array.from({ length: ARTIFACT_FILE_LIMIT + 1 }, () => file);
    expect(parse(attachment, { media: MEDIA, name: "board", type: "text/html", size: 1, files: tooMany }).ok).toBe(
      false,
    );
  });

  it("keeps a folder message valid and a single-file message free of the new field", () => {
    const common = {
      id: "m1",
      conversation: "c1",
      seq: 1,
      turn: null,
      createdAt: "2026-01-02T03:04:05Z",
      replaced: false,
      text: "board",
      post: "file" as const,
      model: null,
    };
    const folder = parse(message, {
      ...common,
      kind: "assistant",
      attachments: [{ media: MEDIA, name: "board", type: "text/html", size: 4, files: [file] }],
    });
    expect(folder.ok).toBe(true);
    const single = parse(message, {
      ...common,
      kind: "assistant",
      attachments: [{ media: MEDIA, name: "note.txt", type: "text/plain", size: 4 }],
    });
    expect(single.ok).toBe(true);
    if (single.ok && single.value.kind === "assistant") {
      expect(single.value.attachments[0]).not.toHaveProperty("files");
    }
  });
});
