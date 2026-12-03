import { describe, expect, it } from "vitest";
import { ATTACHMENT_LIMIT, SCOPES, definitions, invoke } from "../../../catalog/google/server/tools.mjs";

const HWP = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("synthetic hwp body")]);

function mail(size = HWP.length): unknown {
  return {
    id: "m-1",
    payload: {
      mimeType: "multipart/mixed",
      parts: [
        { partId: "0", mimeType: "text/plain", filename: "", body: { size: 5, data: Buffer.from("hello").toString("base64url") } },
        { partId: "1", mimeType: "application/x-hwp", filename: "회의 안내.hwp", body: { size, attachmentId: "att-1" } },
        { partId: "2", mimeType: "text/csv", filename: "list.csv", body: { size: 4, data: Buffer.from("a,b\n").toString("base64url") } },
      ],
    },
  };
}

function gmailApi(message: unknown, calls: string[]): (path: string) => Promise<unknown> {
  return (path) => {
    calls.push(path);
    if (path.includes("/attachments/")) return Promise.resolve({ size: HWP.length, data: HWP.toString("base64url") });
    return Promise.resolve(message);
  };
}

describe("shared Google tools", () => {
  it("keeps the tool names that Maru releases before Google's servers call", () => {
    expect(definitions("gmail").map((tool) => tool.name).sort()).toEqual([
      "gmail_create_draft",
      "gmail_get_attachment",
      "gmail_get_message",
      "gmail_search_messages",
      "gmail_send_message",
    ]);
    expect(definitions("calendar").map((tool) => tool.name)).toContain("calendar_delete_event");
    expect(definitions("drive").map((tool) => tool.name)).toContain("drive_share_file");
  });

  it("downloads an attachment by id or by name as base64url", async () => {
    const calls: string[] = [];
    const byId = (await invoke("gmail", "gmail_get_attachment", { message_id: "m-1", attachment_id: "att-1" }, gmailApi(mail(), calls))) as Record<string, unknown>;
    expect(byId).toEqual({
      messageId: "m-1",
      attachmentId: "att-1",
      name: "회의 안내.hwp",
      type: "application/x-hwp",
      size: HWP.length,
      encoding: "base64url",
      data: HWP.toString("base64url"),
    });
    expect(calls).toEqual(["/gmail/v1/users/me/messages/m-1?format=full", "/gmail/v1/users/me/messages/m-1/attachments/att-1"]);
    const byName = (await invoke("gmail", "gmail_get_attachment", { message_id: "m-1", name: "회의 안내.HWP" }, gmailApi(mail(), []))) as Record<string, unknown>;
    expect(byName["attachmentId"]).toBe("att-1");
    const inline = (await invoke("gmail", "gmail_get_attachment", { message_id: "m-1", name: "list.csv" }, gmailApi(mail(), calls))) as Record<string, unknown>;
    expect(Buffer.from(String(inline["data"]), "base64url").toString()).toBe("a,b\n");
    expect(calls.filter((path) => path.includes("/attachments/"))).toHaveLength(1);
  });

  it("refuses an attachment over the limit, a missing name, and a call without id or name", async () => {
    const calls: string[] = [];
    await expect(invoke("gmail", "gmail_get_attachment", { message_id: "m-1", name: "회의 안내.hwp" }, gmailApi(mail(ATTACHMENT_LIMIT + 1), calls))).rejects.toThrow(/limit is 20\.0 MB/);
    expect(calls.some((path) => path.includes("/attachments/"))).toBe(false);
    await expect(invoke("gmail", "gmail_get_attachment", { message_id: "m-1", name: "other.pdf" }, gmailApi(mail(), []))).rejects.toThrow(/회의 안내\.hwp, list\.csv/);
    await expect(invoke("gmail", "gmail_get_attachment", { message_id: "m-1" }, gmailApi(mail(), []))).rejects.toThrow(/attachment_id or name/);
  });

  it("keeps each product on its narrowest scopes", () => {
    expect(SCOPES.gmail).not.toContain("https://mail.google.com/");
    expect(SCOPES.gmail).not.toContain("https://www.googleapis.com/auth/gmail.modify");
    expect(SCOPES.calendar).toContain("https://www.googleapis.com/auth/calendar.events");
    expect(SCOPES.calendar).toContain("https://www.googleapis.com/auth/calendar.readonly");
    expect(SCOPES.calendar).not.toContain("https://www.googleapis.com/auth/calendar");
    expect(SCOPES.drive).toContain("https://www.googleapis.com/auth/drive");
    expect(SCOPES.drive).not.toContain("https://www.googleapis.com/auth/drive.file");
  });

  it("lists calendars and patches an event without sending invitations", async () => {
    const calls: { path: string; method: string }[] = [];
    const api = (path: string, init?: { method?: string }): Promise<unknown> => {
      calls.push({ path, method: init?.method ?? "GET" });
      return Promise.resolve({ items: [] });
    };
    await invoke("calendar", "calendar_list_calendars", {}, api);
    await invoke("calendar", "calendar_update_event", { event_id: "evt", summary: "Standup" }, api);
    expect(calls[0]?.path).toContain("/calendar/v3/users/me/calendarList?maxResults=");
    expect(calls[1]?.path).toBe("/calendar/v3/calendars/primary/events/evt?sendUpdates=none");
    expect(calls[1]?.method).toBe("PATCH");
    await expect(invoke("calendar", "calendar_update_event", { event_id: "evt" }, api)).rejects.toThrow(/field to change/);
  });
});

describe("gmail_create_draft attachments", () => {
  const PDF = Buffer.from("%PDF-1.4 synthetic");

  function sent(calls: { path: string; body: string }[]): string {
    const body = JSON.parse(calls[0]?.body ?? "{}") as { message: { raw: string } };
    return Buffer.from(body.message.raw, "base64url").toString("utf8");
  }

  function recorder(calls: { path: string; body: string }[]): (path: string, init?: { body?: string }) => Promise<unknown> {
    return (path, init) => {
      calls.push({ path, body: init?.body ?? "" });
      return Promise.resolve({ id: "d-1" });
    };
  }

  it("builds multipart/mixed with a PDF and a Korean-named HWP", async () => {
    const calls: { path: string; body: string }[] = [];
    await invoke(
      "gmail",
      "gmail_create_draft",
      {
        to: "test@example.com",
        subject: "보고서",
        body: "첨부 확인",
        attachments: [
          { name: "report.pdf", type: "application/pdf", data: PDF.toString("base64") },
          { name: "회의 안내.hwp", type: "application/x-hwp", data: HWP.toString("base64") },
        ],
      },
      recorder(calls),
    );
    const mime = sent(calls);
    expect(mime).toContain("Content-Type: multipart/mixed; boundary=");
    expect(mime).toContain('Content-Type: application/pdf; name="report.pdf"');
    expect(mime).toContain('filename="report.pdf"');
    expect(mime).toContain("filename*=UTF-8''%ED%9A%8C%EC%9D%98%20%EC%95%88%EB%82%B4.hwp");
    expect(mime).toContain("Content-Type: application/x-hwp");
    expect(mime).toContain(PDF.toString("base64"));
    expect(mime).toContain(HWP.toString("base64"));
    expect(mime).toContain(Buffer.from("첨부 확인").toString("base64"));
  });

  it("refuses a message over 25 MB before calling the API", async () => {
    const calls: { path: string; body: string }[] = [];
    const big = Buffer.alloc(26 * 1024 * 1024).toString("base64");
    await expect(
      invoke("gmail", "gmail_create_draft", { to: "test@example.com", body: "x", attachments: [{ name: "big.bin", data: big }] }, recorder(calls)),
    ).rejects.toThrow(/limit is 25\.0 MB|Gmail's limit is 25\.0 MB/);
    expect(calls).toEqual([]);
  });

  it("stays a plain text message without attachments", async () => {
    const calls: { path: string; body: string }[] = [];
    await invoke("gmail", "gmail_create_draft", { to: "test@example.com", subject: "Hi", body: "hello" }, recorder(calls));
    const mime = sent(calls);
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(mime).not.toContain("multipart");
  });
});

type DriveCall = { method: string; path: string; body: unknown };

function fakeDrive(calls: DriveCall[], answer: (call: DriveCall) => unknown = () => ({ id: "perm-1" })) {
  return (path: string, init?: { method?: string; body?: string }): Promise<unknown> => {
    const call = { method: init?.method ?? "GET", path, body: init?.body === undefined ? undefined : (JSON.parse(init.body) as unknown) };
    calls.push(call);
    try {
      return Promise.resolve(answer(call));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
}

function refusal(status: number, reason: string, message: string): Error {
  return new Error(`the Google API answered ${String(status)}: ${JSON.stringify({ error: { code: status, message, errors: [{ reason, message }] } })}`);
}

describe("Drive permissions", () => {
  it("lists the permission tools", () => {
    expect(definitions("drive").map((tool) => tool.name)).toEqual([
      "drive_search_files",
      "drive_get_file",
      "drive_list_permissions",
      "drive_get_sharing_link",
      "drive_share_file",
      "drive_update_permission",
      "drive_remove_permission",
      "drive_transfer_ownership",
      "drive_delete_file",
    ]);
  });

  it("shares a folder with anyone who has the link", async () => {
    const calls: DriveCall[] = [];
    await invoke("drive", "drive_share_file", { file_id: "folder-1", type: "anyone", role: "reader" }, fakeDrive(calls));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.path).toMatch(/^\/drive\/v3\/files\/folder-1\/permissions\?supportsAllDrives=true&fields=/);
    expect(calls[0]?.body).toEqual({ type: "anyone", role: "reader", allowFileDiscovery: false });
  });

  it("shares with a domain and refuses a domain share without a domain", async () => {
    const calls: DriveCall[] = [];
    await invoke("drive", "drive_share_file", { file_id: "f", type: "domain", domain: "Example.com", role: "commenter", allow_discovery: true }, fakeDrive(calls));
    expect(calls[0]?.body).toEqual({ type: "domain", role: "commenter", domain: "example.com", allowFileDiscovery: true });
    await expect(invoke("drive", "drive_share_file", { file_id: "f", type: "domain" }, fakeDrive(calls))).rejects.toThrow("the argument domain is required");
    await expect(invoke("drive", "drive_share_file", { file_id: "f", type: "anyone", email: "test@example.com" }, fakeDrive(calls))).rejects.toThrow(
      "type anyone takes no email",
    );
    await expect(invoke("drive", "drive_share_file", { file_id: "f", type: "anyone", role: "owner" }, fakeDrive(calls))).rejects.toThrow(
      /drive_transfer_ownership/,
    );
    expect(calls).toHaveLength(1);
  });

  it("keeps an email share as it was, with notification options for people and groups", async () => {
    const calls: DriveCall[] = [];
    await invoke("drive", "drive_share_file", { file_id: "f", email: "test@example.com", role: "writer" }, fakeDrive(calls));
    expect(calls[0]?.body).toEqual({ type: "user", role: "writer", emailAddress: "test@example.com" });
    await invoke(
      "drive",
      "drive_share_file",
      { file_id: "f", type: "group", email: "team@example.com", expiration_time: "2026-12-31T23:59:00Z", message: "For review" },
      fakeDrive(calls),
    );
    expect(calls[1]?.body).toEqual({ type: "group", role: "reader", emailAddress: "team@example.com", expirationTime: "2026-12-31T23:59:00Z" });
    expect(new URL(`https://x${calls[1]?.path ?? ""}`).searchParams.get("emailMessage")).toBe("For review");
    await expect(invoke("drive", "drive_share_file", { file_id: "f", type: "anyone", message: "hi" }, fakeDrive(calls))).rejects.toThrow(
      "type anyone sends no notification",
    );
  });

  it("lists, updates, and removes permissions on shared drives too", async () => {
    const calls: DriveCall[] = [];
    await invoke("drive", "drive_list_permissions", { file_id: "f" }, fakeDrive(calls, () => ({ permissions: [] })));
    await invoke("drive", "drive_update_permission", { file_id: "f", permission_id: "p 1", role: "reader" }, fakeDrive(calls));
    const removed = await invoke("drive", "drive_remove_permission", { file_id: "f", permission_id: "p-2" }, fakeDrive(calls, () => null));
    expect(calls.map((call) => `${call.method} ${call.path.split("?")[0] ?? ""}`)).toEqual([
      "GET /drive/v3/files/f/permissions",
      "PATCH /drive/v3/files/f/permissions/p%201",
      "DELETE /drive/v3/files/f/permissions/p-2",
    ]);
    expect(calls.every((call) => call.path.includes("supportsAllDrives=true"))).toBe(true);
    expect(decodeURIComponent(calls[0]?.path ?? "")).toContain("permissionDetails(inherited");
    expect(calls[1]?.body).toEqual({ role: "reader" });
    expect(removed).toEqual({ removed: "p-2" });
    await expect(invoke("drive", "drive_update_permission", { file_id: "f", permission_id: "p" }, fakeDrive(calls))).rejects.toThrow(/a role or an expiration_time/);
  });

  it("reads the sharing link", async () => {
    const link = await invoke(
      "drive",
      "drive_get_sharing_link",
      { file_id: "f" },
      fakeDrive([], () => ({ id: "f", name: "Plan", mimeType: "application/pdf", webViewLink: "https://drive.example.com/f" })),
    );
    expect(link).toEqual({ id: "f", name: "Plan", mimeType: "application/pdf", link: "https://drive.example.com/f" });
  });

  it("transfers ownership, and asks a personal account's new owner to accept", async () => {
    const direct: DriveCall[] = [];
    expect(await invoke("drive", "drive_transfer_ownership", { file_id: "f", email: "new@example.com" }, fakeDrive(direct))).toMatchObject({ transfer: "done" });
    expect(direct[0]?.path).toContain("transferOwnership=true");
    expect(direct[0]?.body).toEqual({ type: "user", role: "owner", emailAddress: "new@example.com" });

    const pending: DriveCall[] = [];
    const result = await invoke(
      "drive",
      "drive_transfer_ownership",
      { file_id: "f", email: "new@example.com" },
      fakeDrive(pending, (call) => {
        if (call.path.includes("transferOwnership=true")) {
          throw refusal(403, "consentRequiredForOwnershipTransfer", "Consent is required to transfer ownership of a file to another user.");
        }
        if (call.method === "GET") return { permissions: [{ id: "perm-9", type: "user", role: "writer", emailAddress: "New@example.com" }] };
        return { id: "perm-9", pendingOwner: true };
      }),
    );
    expect(result).toMatchObject({ transfer: "pending" });
    expect(pending.map((call) => call.method)).toEqual(["POST", "GET", "PATCH"]);
    expect(pending[2]?.path.split("?")[0]).toBe("/drive/v3/files/f/permissions/perm-9");
    expect(pending[2]?.body).toEqual({ role: "writer", pendingOwner: true });
  });

  it("explains a policy refusal in a sentence instead of raw JSON", async () => {
    const refused = invoke(
      "drive",
      "drive_share_file",
      { file_id: "f", type: "anyone" },
      fakeDrive([], () => {
        throw refusal(403, "publishOutNotPermitted", "Sharing outside of the domain is not permitted by your administrator.");
      }),
    );
    await expect(refused).rejects.toThrow("Drive refused the change: the domain's sharing policy does not allow it.");
    const gateway = invoke(
      "drive",
      "drive_remove_permission",
      { file_id: "f", permission_id: "p" },
      fakeDrive([], () => {
        throw new Error("the Google API answered 404: File not found: f.");
      }),
    );
    await expect(gateway).rejects.toThrow("Drive refused the change: the file or permission was not found.");
    const token = new Error("the Google API answered 401");
    await expect(
      invoke("drive", "drive_list_permissions", { file_id: "f" }, fakeDrive([], () => {
        throw token;
      })),
    ).rejects.toBe(token);
  });
});
