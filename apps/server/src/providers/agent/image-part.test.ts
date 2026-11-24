import { describe, expect, it } from "vitest";
import { IMAGE_LIMIT_BYTES, sizeText } from "../../tools/image-file.js";
import { fileLines, imageBlocks } from "./image-part.js";
import { promptBlocks } from "./prompt.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const STORED = "media/ab/shot";

describe("prompt images and files", () => {
  it("sends an image block after the user text when the adapter accepts images", () => {
    const blocks = promptBlocks(
      {
        model: "claude-sonnet",
        system: "be brief",
        messages: [
          {
            role: "user",
            text: "what is this",
            images: [{ mediaType: "image/png", data: PNG, name: "shot.png", path: STORED }],
            files: [{ name: "page.txt", type: "text/plain", size: 4, path: "media/ab/page" }],
          },
        ],
      },
      true,
    );
    expect(blocks).toEqual([
      { type: "text", text: "be brief" },
      { type: "text", text: "what is this" },
      { type: "image", mimeType: "image/png", data: PNG },
      { type: "text", text: "Attached file page.txt (text/plain, 4 bytes) at media/ab/page" },
    ]);
  });

  it("names an image the adapter cannot take, and still names other files", () => {
    const blocks = imageBlocks([{ mediaType: "image/png", data: PNG, name: "shot.png", path: STORED }], false);
    expect(blocks).toEqual([
      {
        type: "text",
        text: `Attached image shot.png (image/png) at ${STORED}. This engine cannot take images in a prompt, so open it with your tools.`,
      },
    ]);
    expect(fileLines([{ name: "page.txt", type: "text/plain", size: 2048, path: "media/ab/page" }])).toEqual([
      { type: "text", text: "Attached file page.txt (text/plain, 2 KB) at media/ab/page" },
    ]);
  });

  it("refuses an image over the limit with a line instead of failing", () => {
    const data = "A".repeat(Math.ceil(((IMAGE_LIMIT_BYTES + 1) * 4) / 3));
    const blocks = imageBlocks([{ mediaType: "image/png", data, name: "shot.png", path: STORED }], true);
    expect(blocks).toEqual([
      {
        type: "text",
        text: `Attached image shot.png (image/png) at ${STORED} is ${sizeText(IMAGE_LIMIT_BYTES + 1)}, over the ${sizeText(IMAGE_LIMIT_BYTES)} prompt limit, so it was not sent as a picture.`,
      },
    ]);
  });

  it("does not attach images or files to an assistant message", () => {
    const blocks = promptBlocks(
      {
        model: "claude-sonnet",
        messages: [{ role: "assistant", text: "done", toolCalls: [{ id: "c1", name: "read", arguments: "{}" }] }],
      },
      true,
    );
    expect(blocks).toEqual([{ type: "text", text: "done\nread {}" }]);
  });
});
