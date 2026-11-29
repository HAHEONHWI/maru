import { describe, expect, it } from "vitest";
import { BODY_LIMIT, htmlToText, readableMessage } from "../../../catalog/google/server/message.mjs";
import { invoke } from "../../../catalog/google/server/tools.mjs";

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function text(value: string): string {
  return b64url(new TextEncoder().encode(value));
}

const STYLED = [
  "<html><head><title>Notice</title><style>p { font-family: Batang; } .x { color: red; }</style>",
  '<script>alert("no")</script></head><body>',
  '<p class="HStyle0"><span style="font-family:\'Batang\';font-size:10pt;">Dear</span>',
  '<span style="font-family:\'Batang\';font-size:10pt;"> </span>',
  '<span style="font-family:\'Batang\';font-size:10pt;">members,</span></p>',
  '<p class="HStyle0"><span style="font-size:10pt;">The&nbsp;meeting&nbsp;moves&nbsp;to&nbsp;</span>',
  '<span style="font-size:10pt;font-weight:bold;">Room&#160;3</span><span>&amp; starts at 10:00 &lt;sharp&gt;.</span></p>',
  "<table><tr><td>Date</td><td>2026-12-01</td></tr><tr><td>Place</td><td>Hall&#x20;B</td></tr></table>",
  "<ul><li>Bring a pen</li><li>Bring &quot;the form&quot;</li></ul>",
  "<!-- tracking --><div>Thanks<br>Office</div></body></html>",
].join("\n");

function multipart(): unknown {
  return {
    id: "m-1",
    threadId: "t-1",
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "Subject", value: "Meeting moved" },
        { name: "From", value: "Test Person <person@example.com>" },
        { name: "To", value: "team@example.com" },
        { name: "Cc", value: "lead@example.com" },
        { name: "Date", value: "Mon, 30 Nov 2026 09:00:00 +0900" },
        { name: "Received", value: "from relay.example.com" },
        { name: "DKIM-Signature", value: "v=1; a=rsa-sha256" },
        { name: "Content-Type", value: 'multipart/mixed; boundary="b1"' },
      ],
      body: { size: 0 },
      parts: [
        {
          mimeType: "multipart/alternative",
          headers: [{ name: "Content-Type", value: 'multipart/alternative; boundary="b2"' }],
          body: { size: 0 },
          parts: [
            {
              mimeType: "text/html",
              filename: "",
              headers: [{ name: "Content-Type", value: 'text/html; charset="UTF-8"' }],
              body: { size: STYLED.length, data: text(STYLED) },
            },
          ],
        },
        {
          mimeType: "application/pdf",
          filename: "agenda.pdf",
          headers: [{ name: "Content-Type", value: 'application/pdf; name="agenda.pdf"' }],
          body: { size: 48213, attachmentId: "att-1" },
        },
      ],
    },
  };
}

describe("readable Gmail messages", () => {
  it("turns a styled HTML part into plain text and keeps only the named headers", () => {
    const message = readableMessage(multipart());
    expect(message).toMatchObject({
      id: "m-1",
      threadId: "t-1",
      subject: "Meeting moved",
      from: "Test Person <person@example.com>",
      to: "team@example.com",
      cc: "lead@example.com",
      date: "Mon, 30 Nov 2026 09:00:00 +0900",
      attachments: [{ name: "agenda.pdf", size: 48213, type: "application/pdf", attachmentId: "att-1" }],
    });
    expect(message.body).toBe(
      [
        "Dear members,",
        "",
        "The meeting moves to Room 3& starts at 10:00 <sharp>.",
        "",
        "Date 2026-12-01",
        "Place Hall B",
        "",
        "- Bring a pen",
        "- Bring \"the form\"",
        "",
        "Thanks",
        "Office",
      ].join("\n"),
    );
    expect(message.bodyCut).toBeUndefined();
    const json = JSON.stringify(message);
    for (const gone of ["Received", "DKIM", "font-family", "<span", "alert", "tracking", "HStyle0", "Notice"]) {
      expect(json).not.toContain(gone);
    }
  });

  it("prefers the text/plain part and decodes its declared charset", () => {
    const korean = Uint8Array.from(Buffer.from("bec8b3e7c7cfbcbcbfe420c8b8c0c7", "hex"));
    const message = readableMessage({
      id: "m-2",
      payload: {
        mimeType: "multipart/alternative",
        headers: [{ name: "Subject", value: "Hello" }],
        parts: [
          {
            mimeType: "text/plain",
            headers: [{ name: "Content-Type", value: "text/plain; charset=EUC-KR" }],
            body: { size: korean.length, data: b64url(korean) },
          },
          {
            mimeType: "text/html",
            headers: [{ name: "Content-Type", value: "text/html; charset=UTF-8" }],
            body: { size: 20, data: text("<p>html version</p>") },
          },
        ],
      },
    });
    expect(message.body).toBe("안녕하세요 회의");
    expect(message.attachments).toEqual([]);
  });

  it("cuts a long body, says how much remains, and reads on from an offset", () => {
    const long = Array.from({ length: 1200 }, (_, index) => `Line ${String(index)} of the report.`).join("\n");
    const message = {
      id: "m-3",
      payload: { mimeType: "text/plain", headers: [], body: { size: long.length, data: text(long) } },
    };
    const first = readableMessage(message);
    expect(first.body).toHaveLength(BODY_LIMIT);
    expect(first.bodyCut).toContain(`after ${String(BODY_LIMIT)} of ${String(long.length)} characters`);
    expect(first.bodyCut).toContain(`${String(long.length - BODY_LIMIT)} characters remain`);
    expect(first.bodyCut).toContain(`offset ${String(BODY_LIMIT)}`);
    const rest = readableMessage(message, { offset: BODY_LIMIT });
    expect(rest.bodyOffset).toBe(BODY_LIMIT);
    expect(rest.bodyCut).toBeUndefined();
    expect(first.body + rest.body).toBe(long);
  });

  it("serves the readable shape and the offset through gmail_get_message", async () => {
    const paths: string[] = [];
    const api = (path: string): Promise<unknown> => {
      paths.push(path);
      return Promise.resolve(multipart());
    };
    const result = (await invoke("gmail", "gmail_get_message", { message_id: "m-1", offset: 5 }, api)) as {
      body: string;
      bodyOffset: number;
      payload?: unknown;
    };
    expect(paths).toEqual(["/gmail/v1/users/me/messages/m-1?format=full"]);
    expect(result.body.startsWith("members,")).toBe(true);
    expect(result.bodyOffset).toBe(5);
    expect(result.payload).toBeUndefined();
    await expect(invoke("gmail", "gmail_get_message", { message_id: "m-1", offset: -1 }, api)).rejects.toThrow(/offset/);
  });

  it("drops head, style, and script even when they are malformed", () => {
    expect(htmlToText("<style>a{}</style><b>Bold</b> &amp;&#8203; text&unknown;")).toBe("Bold & text&unknown;");
  });
});
