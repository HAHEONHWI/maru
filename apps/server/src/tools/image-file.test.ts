import { describe, expect, it } from "vitest";
import { base64Bytes, IMAGE_LIMIT_BYTES, imageContent, imageMediaType, imagePayload, sizeText, tooLargeText } from "./image-file.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

describe("image files", () => {
  it("recognises PNG, JPEG, GIF, and WebP by magic bytes", () => {
    expect(imageMediaType(PNG)).toBe("image/png");
    expect(imageMediaType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(imageMediaType(Buffer.from("GIF89a", "latin1"))).toBe("image/gif");
    expect(imageMediaType(Buffer.from("GIF87a", "latin1"))).toBe("image/gif");
    const webp = Buffer.alloc(12);
    webp.set(Buffer.from("RIFF", "latin1"), 0);
    webp.set(Buffer.from("WEBP", "latin1"), 8);
    expect(imageMediaType(webp)).toBe("image/webp");
    expect(imageMediaType(Buffer.from("hello"))).toBeNull();
    expect(imageMediaType(Buffer.from("RIFF", "latin1"))).toBeNull();
  });

  it("returns base64 under the limit and a refusal over it", () => {
    const small = imagePayload(PNG);
    expect(small).toEqual({ kind: "image", mediaType: "image/png", data: PNG.toString("base64"), bytes: PNG.length });
    expect(imageContent({ mediaType: "image/png", data: PNG.toString("base64") })).toEqual({
      type: "image",
      mimeType: "image/png",
      data: PNG.toString("base64"),
    });

    const big = Buffer.alloc(IMAGE_LIMIT_BYTES + 1);
    big.set(PNG.subarray(0, 8));
    const over = imagePayload(big);
    expect(over).toEqual({ kind: "too-large", mediaType: "image/png", bytes: IMAGE_LIMIT_BYTES + 1 });
    expect(tooLargeText(IMAGE_LIMIT_BYTES + 1)).toBe(
      `The image is ${sizeText(IMAGE_LIMIT_BYTES + 1)} and the limit is ${sizeText(IMAGE_LIMIT_BYTES)}, so it was not sent. Resize it and read it again.`,
    );
    expect(imagePayload(Buffer.from("plain text"))).toEqual({ kind: "not-an-image" });
  });

  it("counts base64 bytes", () => {
    expect(base64Bytes("YQ==")).toBe(1);
    expect(base64Bytes("YWI=")).toBe(2);
    expect(base64Bytes("YWJj")).toBe(3);
    expect(base64Bytes("")).toBe(0);
  });
});
