import * as Y from "yjs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** JSON with object keys sorted, so a derived props column compares as text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(sorted(value));
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sorted(item));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) out[key] = sorted(value[key]);
  return out;
}

function toShared(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    const array = new Y.Array<unknown>();
    array.push(value.map((item) => toShared(item)));
    return array;
  }
  if (isRecord(value)) {
    const map = new Y.Map<unknown>();
    for (const [key, item] of Object.entries(value)) map.set(key, toShared(item));
    return map;
  }
  return null;
}

/** Walk a Yjs value back to JSON. Shared types become objects, arrays, or strings. */
export function yToJson(value: unknown): unknown {
  if (value instanceof Y.Map) {
    const out: Record<string, unknown> = {};
    value.forEach((item: unknown, key: string) => {
      out[key] = yToJson(item);
    });
    return out;
  }
  if (value instanceof Y.Array) {
    const out: unknown[] = [];
    value.forEach((item: unknown) => {
      out.push(yToJson(item));
    });
    return out;
  }
  if (value instanceof Y.Text) return value.toJSON();
  return value;
}

/** Replace every key of a props map. One top-level key is replaced as a whole. */
export function replaceProps(map: Y.Map<unknown>, props: Record<string, unknown>): void {
  for (const key of [...map.keys()]) map.delete(key);
  for (const [key, item] of Object.entries(props)) map.set(key, toShared(item));
}

/** Replace one property. The value is stored as JSON shared types. */
export function setProp(map: Y.Map<unknown>, key: string, value: unknown): void {
  map.set(key, toShared(value));
}

/** Replace a Y.Array with JSON values, in order. */
export function replaceJsonArray(array: Y.Array<unknown>, items: readonly unknown[]): void {
  if (array.length > 0) array.delete(0, array.length);
  if (items.length === 0) return;
  array.push(items.map((item) => toShared(item)));
}

/** The props column: stable JSON of the props map. */
export function deriveProps(map: Y.Map<unknown>): string {
  return stableJson(yToJson(map));
}
