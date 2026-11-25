import { describe, expect, it } from "vitest";
import type { DesktopRecord } from "./session.js";
import { parseDesktopView, viewAuthorized, viewPathFor } from "./view.js";

const session: DesktopRecord = {
  bot: "bot-1",
  device: null,
  state: "running",
  container: "maru-desktop-bot-1",
  takenOver: false,
  network: "open",
  idleMinutes: 30,
  startedAt: "2026-01-02T03:04:05.000Z",
  lastUsedAt: "2026-01-02T03:04:05.000Z",
  viewHost: "127.0.0.1",
  viewPort: 6080,
  viewToken: "abc",
  fallback: {},
  records: [],
};

describe("desktop view paths", () => {
  it("rejects a path that climbs out of the view prefix", () => {
    expect(parseDesktopView("/desktop/bot-1/view/../secret?token=abc")).toBeNull();
    const parsed = parseDesktopView("/desktop/bot-1/view/vnc.html?token=abc&path=websockify");
    expect(parsed).toEqual({ bot: "bot-1", token: "abc", rest: "/vnc.html?path=websockify" });
  });

  it("authorizes only the session token on loopback", () => {
    const path = viewPathFor(session);
    expect(path).toContain("token=abc");
    expect(viewAuthorized(session, "abc")).toBe(true);
    expect(viewAuthorized(session, "nope")).toBe(false);
    expect(viewAuthorized({ ...session, viewHost: "desktop.example" }, "abc")).toBe(false);
  });
});
