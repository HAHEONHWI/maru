import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SCOPES, definitions, invoke } from "../../../catalog/google/server/tools.mjs";

type Catalog = {
  readonly connectors: Readonly<Record<string, { readonly tools: Readonly<Record<string, { readonly effect: string }>> }>>;
};

const catalog = { connectors: {} as Catalog["connectors"] };
for (const id of ["gmail", "google-calendar", "google-drive"]) {
  const file = new URL(`../../../catalog/${id}/maru.json`, import.meta.url);
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Catalog;
  Object.assign(catalog.connectors, parsed.connectors);
}

describe("shared Google tools", () => {
  it("matches the catalog tool names", () => {
    for (const product of ["gmail", "calendar", "drive"] as const) {
      const declared = Object.keys(catalog.connectors[product]?.tools ?? {}).sort();
      const served = definitions(product).map((tool) => tool.name).sort();
      expect(served).toEqual(declared);
    }
    expect(catalog.connectors.calendar?.tools.calendar_list_calendars?.effect).toBe("read");
    expect(catalog.connectors.calendar?.tools.calendar_update_event?.effect).toBe("write");
    expect(catalog.connectors.calendar?.tools.calendar_delete_event?.effect).toBe("irreversible");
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
