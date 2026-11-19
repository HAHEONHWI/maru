import { randomInt } from "node:crypto";

export const PAIRING_CODE_TTL_MS = 10 * 60_000;

/** No 0, 1, I, L, or O: a code is read off one screen and typed on another. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 10;

export type PairingKind = "client" | "joined";

export interface PendingPairing {
  readonly name: string;
  readonly kind: PairingKind;
  readonly key: string;
  readonly code: string;
  readonly expiresAt: number;
}

/**
 * One-time pairing codes. They live in the daemon's memory only: a code is
 * worth ten minutes, so a restart that forgets it costs one new code.
 */
export class PairingCodes {
  readonly #byCode = new Map<string, PendingPairing>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The same `key` within the ten minutes returns the same code. */
  issue(name: string, kind: PairingKind, key: string): PendingPairing {
    this.#dropExpired();
    for (const pending of this.#byCode.values()) {
      if (pending.key === key) return pending;
    }
    let code = newCode();
    while (this.#byCode.has(code)) code = newCode();
    const pending: PendingPairing = { name, kind, key, code, expiresAt: this.#now() + PAIRING_CODE_TTL_MS };
    this.#byCode.set(code, pending);
    return pending;
  }

  find(code: string): PendingPairing | null {
    this.#dropExpired();
    return this.#byCode.get(normalizeCode(code)) ?? null;
  }

  /** The pending pairing for `code`, consumed. Null when unknown, used, or expired. */
  redeem(code: string): PendingPairing | null {
    this.#dropExpired();
    const normalized = normalizeCode(code);
    const pending = this.#byCode.get(normalized);
    if (pending === undefined) return null;
    this.#byCode.delete(normalized);
    return pending;
  }

  #dropExpired(): void {
    const now = this.#now();
    for (const [code, pending] of this.#byCode) {
      if (pending.expiresAt <= now) this.#byCode.delete(code);
    }
  }
}

function newCode(): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) code += ALPHABET.charAt(randomInt(ALPHABET.length));
  return code;
}

/** `abcde-fghij` and `ABCDEFGHIJ` are the same code. */
export function normalizeCode(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

export function displayCode(code: string): string {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}
