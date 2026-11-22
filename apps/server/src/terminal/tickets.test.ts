import { describe, expect, it } from "vitest";
import { createTicketStore, TICKET_TTL_MS, type TerminalGrant } from "./tickets.js";

const START = Date.parse("2026-01-01T00:00:00.000Z");

function clock(start: number): { readonly now: () => Date; advance(ms: number): void } {
  let time = start;
  return {
    now: () => new Date(time),
    advance(ms) {
      time += ms;
    },
  };
}

function grant(overrides: Partial<TerminalGrant> = {}): TerminalGrant {
  return {
    mode: "control",
    device: "test-box",
    tmuxTarget: "main:0.0",
    sshAlias: null,
    actor: "Test Person",
    joined: false,
    ...overrides,
  };
}

describe("createTicketStore", () => {
  it("redeems an issued ticket once", () => {
    const store = createTicketStore(clock(START).now);
    const { ticket, expiresAt } = store.issue(grant());
    expect(expiresAt).toBe(new Date(START + TICKET_TTL_MS).toISOString());
    expect(store.redeem(ticket)).toEqual(grant());
    expect(store.redeem(ticket)).toBeNull();
  });

  it("returns null for an unknown ticket", () => {
    const store = createTicketStore(clock(START).now);
    expect(store.redeem("not-a-ticket")).toBeNull();
  });

  it("returns null for a ticket redeemed after the ttl", () => {
    const time = clock(START);
    const store = createTicketStore(time.now);
    const { ticket } = store.issue(grant());
    time.advance(TICKET_TTL_MS);
    expect(store.redeem(ticket)).toBeNull();
  });

  it("drops an expired entry on the next issue", () => {
    const time = clock(START);
    const store = createTicketStore(time.now);
    const first = store.issue(grant());
    time.advance(TICKET_TTL_MS);
    store.issue(grant());
    expect(store.redeem(first.ticket)).toBeNull();
  });

  it("issues distinct 43 character tickets", () => {
    const store = createTicketStore(clock(START).now);
    const first = store.issue(grant());
    const second = store.issue(grant());
    expect(first.ticket).not.toBe(second.ticket);
    expect(first.ticket).toHaveLength(43);
    expect(second.ticket).toHaveLength(43);
  });
});
