export const TURN_TOKEN_ENV = "MARU_TURN_TOKEN";

/** Node lowercases header names. */
export const TURN_TOKEN_HEADER = "x-maru-turn-token";

export const APPROVAL_TTL_MS = 10 * 60 * 1000;

const APPROVAL_CLIENT_GRACE_MS = 15_000;

export const APPROVAL_WAIT_MS = APPROVAL_TTL_MS + APPROVAL_CLIENT_GRACE_MS;
