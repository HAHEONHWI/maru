/**
 * Default chat model and effort levels shipped in catalog/models.json.
 * The manifest parser ignores these fields, so this module reads them itself.
 */
import { readFileSync } from "node:fs";
import {
  bundledManifest,
  currentManifest,
  type CatalogModel,
  type ModelManifest,
} from "./manifest.js";

export type ChatDefault = {
  readonly slug: string;
  readonly name: string;
  readonly efforts: readonly string[];
};

export const DEFAULT_CHAT_EFFORT = "medium";

type BundleDefaults = {
  readonly slug: string | null;
  readonly efforts: Readonly<Record<string, readonly string[]>>;
};

let bundle: BundleDefaults | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEffortList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "string" && item.length > 0 && item.length <= 32,
    )
  );
}

function readBundle(): BundleDefaults {
  if (bundle) return bundle;
  const file = new URL("../../../../catalog/models.json", import.meta.url);
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  const record = isRecord(raw) ? raw : {};
  const slug =
    typeof record["defaultChat"] === "string" ? record["defaultChat"] : null;
  const efforts: Record<string, readonly string[]> = {};
  const table = record["efforts"];
  if (isRecord(table)) {
    for (const [key, value] of Object.entries(table)) {
      if (isEffortList(value)) efforts[key] = value.slice(0, 16);
    }
  }
  bundle = { slug, efforts };
  return bundle;
}

function modelBySlug(
  manifest: ModelManifest,
  slug: string,
): CatalogModel | null {
  for (const models of Object.values(manifest.providers)) {
    const found = models.find((model) => model.slug === slug);
    if (found) return found;
  }
  return null;
}

function firstCurrent(manifest: ModelManifest): CatalogModel | null {
  for (const slugs of Object.values(manifest.currentModels)) {
    for (const slug of slugs) {
      const found = modelBySlug(manifest, slug);
      if (found) return found;
    }
  }
  return null;
}

/** Effort levels the catalog lists for a model id. Empty when the catalog is silent. */
export function manifestEfforts(id: string): readonly string[] {
  return readBundle().efforts[id] ?? [];
}

/**
 * The catalog's default chat model, when that slug is in the active manifest.
 * Otherwise the first current model. Null when the manifest has none.
 */
export function manifestChatDefault(): ChatDefault | null {
  const manifest = currentManifest();
  const wanted = readBundle().slug;
  const found =
    (wanted !== null && modelBySlug(manifest, wanted)) ||
    firstCurrent(manifest);
  if (!found) return null;
  return {
    slug: found.slug,
    name: found.name,
    efforts: manifestEfforts(found.slug),
  };
}

/** The shipped catalog, ignoring a manifest installed only for a test. */
export function bundledChatDefault(): ChatDefault | null {
  const manifest = bundledManifest();
  const wanted = readBundle().slug;
  const found =
    (wanted !== null && modelBySlug(manifest, wanted)) ||
    firstCurrent(manifest);
  if (!found) return null;
  return {
    slug: found.slug,
    name: found.name,
    efforts: manifestEfforts(found.slug),
  };
}
