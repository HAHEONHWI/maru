import { describe, expect, it } from "vitest";
import { EVENT_NAMES, EVENTS } from "./events.js";
import { METHOD_NAMES, METHODS } from "./methods.js";
import { isPlainObject, parse, type Schema } from "./schema.js";
import { EVENT_SAMPLES, METHOD_SAMPLES } from "./test/samples.js";

type Path = readonly (string | number)[];

const NOT_ANY_SHAPE = Number.NaN;

function objectPaths(value: unknown, path: Path = []): Path[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => objectPaths(entry, [...path, index]));
  if (!isPlainObject(value)) return [];
  return [path, ...Object.entries(value).flatMap(([key, entry]) => objectPaths(entry, [...path, key]))];
}

function isSchema(value: unknown): value is Schema<unknown> {
  if (typeof value !== "object" || value === null || !("check" in value)) return false;
  return typeof value.check === "function";
}

function isSchemaRecord(value: unknown): value is Readonly<Record<string, Schema<unknown>>> {
  return isPlainObject(value) && Object.values(value).every((entry) => isSchema(entry));
}

type ObjectFields = {
  readonly required: Readonly<Record<string, Schema<unknown>>>;
  readonly optional: Readonly<Record<string, Schema<unknown>>>;
};

function objectFields(schema: Schema<unknown>): ObjectFields | undefined {
  if (!("required" in schema) || !("optional" in schema)) return undefined;
  if (!isSchemaRecord(schema.required) || !isSchemaRecord(schema.optional)) return undefined;
  return { required: schema.required, optional: schema.optional };
}

function unwrap(schema: Schema<unknown>): Schema<unknown> {
  if (!("inner" in schema) || !isSchema(schema.inner)) return schema;
  return unwrap(schema.inner);
}

/** Object paths that sit inside an open JSON value. Unknown keys there are valid. */
function jsonRoots(schema: Schema<unknown>, sample: unknown, path: Path = []): Path[] {
  const current = unwrap(schema);
  if ("json" in current && current.json === true) return [path];
  const fields = objectFields(current);
  if (fields !== undefined && isPlainObject(sample)) {
    return Object.keys(sample).flatMap((key) => {
      const child = Object.hasOwn(fields.required, key) ? fields.required[key] : fields.optional[key];
      return child === undefined ? [] : jsonRoots(child, sample[key], [...path, key]);
    });
  }
  if ("item" in current && isSchema(current.item) && Array.isArray(sample)) {
    const item = current.item;
    return sample.flatMap((entry, index) => jsonRoots(item, entry, [...path, index]));
  }
  if (!("tag" in current) || typeof current.tag !== "string" || !("variants" in current) || !isPlainObject(current.variants)) {
    return [];
  }
  if (!isPlainObject(sample)) return [];
  const selected = sample[current.tag];
  if (typeof selected !== "string" || !Object.hasOwn(current.variants, selected)) return [];
  const variant = current.variants[selected];
  const variantFields = isSchema(variant) ? objectFields(variant) : undefined;
  if (variantFields === undefined) return [];
  return Object.keys(sample).flatMap((key) => {
    if (key === current.tag) return [];
    const child = Object.hasOwn(variantFields.required, key) ? variantFields.required[key] : variantFields.optional[key];
    return child === undefined ? [] : jsonRoots(child, sample[key], [...path, key]);
  });
}

function isInside(path: Path, root: Path): boolean {
  if (path.length < root.length) return false;
  return root.every((key, index) => path[index] === key);
}

function closedObjectPaths(schema: Schema<unknown>, sample: unknown): Path[] {
  const roots = jsonRoots(schema, sample);
  return objectPaths(sample).filter((path) => !roots.some((root) => isInside(path, root)));
}

function fieldPaths(schema: Schema<unknown>, sample: unknown): Path[] {
  return closedObjectPaths(schema, sample).flatMap((path) => {
    const target = get(sample, path);
    return isPlainObject(target) ? Object.keys(target).map((key) => [...path, key]) : [];
  });
}

function get(value: unknown, path: Path): unknown {
  return path.reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], value);
}

function withValue(value: unknown, path: Path, replacement: unknown): unknown {
  const copy = structuredClone(value);
  const parent = get(copy, path.slice(0, -1)) as Record<string | number, unknown>;
  parent[path.at(-1) as string | number] = replacement;
  return copy;
}

function format(path: Path): string {
  return path.reduce<string>(
    (out, key) => (typeof key === "number" ? `${out}[${String(key)}]` : out === "" ? key : `${out}.${key}`),
    "",
  );
}

function isAtOrBelow(path: string, field: string): boolean {
  return path === field || path.startsWith(`${field}.`) || path.startsWith(`${field}[`);
}

type Case = { readonly name: string; readonly schema: Schema<unknown>; readonly sample: unknown };

const cases: Case[] = [
  ...METHOD_NAMES.flatMap((method) => [
    ...METHOD_SAMPLES[method].params.map((sample, index) => ({
      name: `${method} params #${String(index)}`,
      schema: METHODS[method].params,
      sample,
    })),
    ...METHOD_SAMPLES[method].result.map((sample, index) => ({
      name: `${method} result #${String(index)}`,
      schema: METHODS[method].result,
      sample,
    })),
  ]),
  ...EVENT_NAMES.flatMap((event) =>
    EVENT_SAMPLES[event].map((sample, index) => ({
      name: `${event} event #${String(index)}`,
      schema: EVENTS[event],
      sample,
    })),
  ),
];

describe("method and event registry", () => {
  it("has a sample for every method and event", () => {
    expect(Object.keys(METHOD_SAMPLES).sort()).toEqual([...METHOD_NAMES].sort());
    expect(Object.keys(EVENT_SAMPLES).sort()).toEqual([...EVENT_NAMES].sort());
  });

  describe.each(cases)("$name", ({ schema, sample }) => {
    it("accepts the valid sample", () => {
      expect(parse(schema, sample)).toEqual({ ok: true, value: sample });
    });

    it("accepts the sample after a JSON round trip", () => {
      expect(parse(schema, JSON.parse(JSON.stringify(sample))).ok).toBe(true);
    });

    it("rejects a value that is not an object", () => {
      for (const value of [null, [], "x", 1]) expect(parse(schema, value).ok).toBe(false);
    });

    it.each(closedObjectPaths(schema, sample).map((path) => ({ path, at: format([...path, "zzUnknown"]) })))(
      "rejects an unknown field at $at",
      ({ path, at }) => {
        const result = parse(schema, withValue(sample, [...path, "zzUnknown"], 1));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues).toContainEqual({ path: at, message: "unknown field" });
      },
    );

    it.each(fieldPaths(schema, sample).map((path) => ({ path, at: format(path) })))(
      "rejects an invalid value at $at",
      ({ path, at }) => {
        const result = parse(schema, withValue(sample, path, NOT_ANY_SHAPE));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.some((issue) => isAtOrBelow(issue.path, at))).toBe(true);
      },
    );
  });
});
