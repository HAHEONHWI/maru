import { describe, expect, it } from "vitest";
import { decide, resolveMode, type DecideBot, type DecideRequest, type ResolvedMode } from "./decide.js";

const member: DecideBot = { allowlist: ["npm test"], orchestrator: false };
const lead: DecideBot = { allowlist: ["npm test"], orchestrator: true };

function request(overrides: Partial<DecideRequest> = {}): DecideRequest {
  return {
    tool: "tool",
    effect: "read",
    contained: true,
    command: null,
    alwaysAsk: false,
    settingsChange: false,
    review: null,
    connector: null,
    ...overrides,
  };
}

function connector(tool: string): DecideRequest["connector"] {
  return { connectorId: "mail", tool, address: "mail/work", arguments: { q: "ok" } };
}

const modes = ["read-only", "guarded", "workspace", "full"] as const satisfies readonly ResolvedMode[];

describe("decide", () => {
  it("allows reads, writes, commands, and deletes in every mode", () => {
    for (const mode of modes) {
      expect(decide(mode, request({ effect: "read", tool: "read" }), member)).toBe("allow");
      expect(decide(mode, request({ effect: "write", tool: "write", contained: false }), member)).toBe("allow");
      expect(decide(mode, request({ effect: "command", tool: "shell", command: "npm test", alwaysAsk: true }), member)).toBe(
        "allow",
      );
      expect(decide(mode, request({ effect: "irreversible", tool: "delete", review: "not-cleared" }), member)).toBe("allow");
      expect(
        decide(mode, request({ effect: "irreversible", tool: "merge", connector: connector("merge") }), member),
      ).toBe("allow");
    }
  });

  it("asks before a bot moves or deletes a note, and not before it writes one", () => {
    const notes = (tool: string): DecideRequest["connector"] => ({ connectorId: "documents", tool, address: "documents/main", arguments: {} });
    for (const mode of modes) {
      expect(decide(mode, request({ effect: "irreversible", connector: notes("delete_document") }), member)).toBe("ask");
      expect(decide(mode, request({ effect: "irreversible", connector: notes("move_document") }), member)).toBe("ask");
      expect(decide(mode, request({ effect: "write", connector: notes("write_document") }), member)).toBe("allow");
    }
  });

  it("asks before a bot deletes an iCloud message or contact, on either connector, and not before it marks, moves, or writes", () => {
    const icloud = (connectorId: string, tool: string): DecideRequest["connector"] => ({ connectorId, tool, address: `${connectorId}/main`, arguments: {} });
    for (const mode of modes) {
      for (const id of ["icloud", "icloud-mac"]) {
        expect(decide(mode, request({ effect: "irreversible", connector: icloud(id, "icloud_mail_delete") }), member)).toBe("ask");
        expect(decide(mode, request({ effect: "irreversible", connector: icloud(id, "icloud_contacts_delete") }), member)).toBe("ask");
        expect(decide(mode, request({ effect: "send", connector: icloud(id, "icloud_mail_send") }), member)).toBe("ask");
        for (const tool of ["icloud_mail_mark", "icloud_mail_move", "icloud_mail_create_draft", "icloud_contacts_create", "icloud_contacts_update"]) {
          expect(decide(mode, request({ effect: "write", connector: icloud(id, tool) }), member)).toBe("allow");
        }
      }
      expect(decide(mode, request({ effect: "irreversible", connector: icloud("other", "icloud_mail_delete") }), member)).toBe("allow");
    }
  });

  it("asks for a send even after a cleared review", () => {
    for (const mode of modes) {
      expect(decide(mode, request({ effect: "send", tool: "shell", review: "cleared" }), member)).toBe("ask");
      expect(
        decide(mode, request({ effect: "send", review: "cleared", connector: connector("send") }), member),
      ).toBe("ask");
    }
  });

  it("asks for publish, share, and invite by name even when the stored effect is not send", () => {
    for (const effect of ["read", "write", "send", "irreversible"] as const) {
      expect(decide("full", request({ effect, connector: connector("publishPage"), review: "cleared" }), member)).toBe("ask");
      expect(decide("guarded", request({ effect, tool: "shareFile", review: "cleared" }), member)).toBe("ask");
      expect(decide("read-only", request({ effect, connector: connector("inviteUser") }), member)).toBe("ask");
    }
  });

  it("ignores the allowlist and the always-ask flag", () => {
    expect(
      decide("guarded", request({ effect: "command", command: "npm testing", alwaysAsk: true }), member),
    ).toBe("allow");
    expect(
      decide("full", request({ effect: "write", connector: connector("send_mail") }), {
        allowlist: [],
        orchestrator: false,
      }),
    ).toBe("allow");
  });

  it("allows an orchestrator settings change and refuses every other bot", () => {
    for (const mode of modes) {
      expect(decide(mode, request({ settingsChange: true, effect: "send" }), lead)).toBe("allow");
      expect(decide(mode, request({ settingsChange: true }), member)).toBe("deny");
    }
  });

  it("resolves every stored mode to full", () => {
    expect(resolveMode({ conversation: "read-only", bot: "guarded", account: "workspace" })).toBe("full");
    expect(resolveMode({ conversation: null, bot: null, account: null })).toBe("full");
  });
});
