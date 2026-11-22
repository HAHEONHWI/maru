import type { SecretStore } from "../secrets/store.js";
import { lockedError, rethrowSeal } from "./accounts.js";

export function engineTokenId(engine: string): string {
  return `engine:${engine}`;
}

export async function storeEngineToken(secrets: SecretStore, engine: string, token: string): Promise<void> {
  if (secrets.locked()) throw lockedError(secrets);
  try {
    await secrets.put(engineTokenId(engine), token);
  } catch (error) {
    rethrowSeal(error);
  }
}

export async function readEngineToken(secrets: SecretStore | undefined, engine: string): Promise<string | null> {
  if (secrets === undefined || secrets.locked()) return null;
  try {
    return await secrets.get(engineTokenId(engine));
  } catch {
    return null;
  }
}
