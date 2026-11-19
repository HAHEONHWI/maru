import { describe, expect, it } from "vitest";
import { EVENT_NAMES, EVENTS } from "./events.js";
import { METHOD_NAMES, METHODS } from "./methods.js";
import { isPlainObject, parse, type Schema } from "./schema.js";
import { EVENT_SAMPLES, METHOD_SAMPLES } from "./test/samples.js";

type Path = readonly (string | number)[];

const NOT_ANY_SHAPE = { "not a field": true };

function objectPaths(value: unknown, path: Path = []): Path[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => objectPaths(entry, [...path, index]));
  if (!isPlainObject(value)) return [];
  return [path, ...Object.entries(value).flatMap(([key, entry]) => objectPaths(entry, [...path, key]))];
}

function fieldPaths(value: unknown): Path[] {
  return objectPaths(value).flatMap((path) => {
    const target = get(value, path);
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

    it.each(objectPaths(sample).map((path) => ({ path, at: format([...path, "zzUnknown"]) })))(
      "rejects an unknown field at $at",
      ({ path, at }) => {
        const result = parse(schema, withValue(sample, [...path, "zzUnknown"], 1));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues).toContainEqual({ path: at, message: "unknown field" });
      },
    );

    it.each(fieldPaths(sample).map((path) => ({ path, at: format(path) })))(
      "rejects an invalid value at $at",
      ({ path, at }) => {
        // inputSchema is any JSON value, so the closed-object stand-in is valid there.
        if (at === "inputSchema" || at.endsWith(".inputSchema")) {
          const result = parse(schema, withValue(sample, path, Number.NaN));
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.issues.some((issue) => isAtOrBelow(issue.path, at))).toBe(true);
          return;
        }
        const result = parse(schema, withValue(sample, path, NOT_ANY_SHAPE));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.issues.some((issue) => isAtOrBelow(issue.path, at))).toBe(true);
      },
    );
  });
});
