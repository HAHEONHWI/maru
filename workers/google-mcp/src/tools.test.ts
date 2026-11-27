import { describe, expect, it } from "vitest";
import { SCOPES, definitions, invoke } from "../../../catalog/google/server/tools.mjs";

describe("shared Google tools", () => {
  it("keeps the tool names that Maru releases before Google's servers call", () => {
    expect(definitions("gmail").map((tool) => tool.name).sort()).toEqual([
      "gmail_create_draft",
      "gmail_get_message",
      "gmail_search_messages",
      "gmail_send_message",
    ]);
    expect(definitions("calendar").map((tool) => tool.name)).toContain("calendar_delete_event");
    expect(definitions("drive").map((tool) => tool.name)).toContain("drive_share_file");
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
