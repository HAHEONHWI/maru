import type { SQLOutputValue } from "node:sqlite";

export type Row = Record<string, SQLOutputValue>;

export function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`expected ${key} to be text`);
  return value;
}

export function textOrNull(row: Row, key: string): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`expected ${key} to be text or null`);
  return value;
}

export function int(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error(`expected ${key} to be an integer`);
  return value;
}

export function json(row: Row, key: string): unknown {
  return JSON.parse(text(row, key)) as unknown;
}

export function jsonOrNull(row: Row, key: string): unknown {
  const value = textOrNull(row, key);
  return value === null ? null : (JSON.parse(value) as unknown);
}
