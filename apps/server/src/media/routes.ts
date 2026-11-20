import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import type { DatabaseSync } from "node:sqlite";
import {
  MEDIA_DEVICE_HEADER,
  MEDIA_EXPIRES_HEADER,
  MEDIA_NAME_HEADER,
  MEDIA_QUERY_DEVICE,
  MEDIA_QUERY_EXPIRES,
  MEDIA_QUERY_SIGNATURE,
  MEDIA_SIGNATURE_HEADER,
  decodeMediaName,
  type ErrorCode,
} from "@chaeyn/maru-protocol";
import { MethodError } from "../protocol/errors.js";
import { authorizeMedia } from "./auth.js";
import { isMediaId, mediaLabel, mediaPath, mediaTypeOf, MediaLimitError, readMedia, storeStream } from "./store.js";

export interface MediaRouteContext {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly now: () => Date;
  readonly limit?: number;
}

export async function putMedia(req: IncomingMessage, res: ServerResponse, ctx: MediaRouteContext): Promise<void> {
  const auth = authorizeMedia(ctx.db, {
    method: "PUT",
    pathname: "/media",
    ...credentials(req, false),
    now: ctx.now(),
  });
  if (!auth.ok) {
    sendError(res, 401, auth.code, auth.message);
    return;
  }
  let name: string;
  let type: string;
  try {
    name = mediaLabel(decodeMediaName(header(req, MEDIA_NAME_HEADER) ?? ""), "name");
    type = mediaTypeOf(header(req, "content-type"));
  } catch (error) {
    if (error instanceof MethodError) {
      sendError(res, 400, "invalid_params", error.message);
      return;
    }
    throw error;
  }
  try {
    const stored = await storeStream({
      db: ctx.db,
      dataDir: ctx.dataDir,
      body: req,
      name,
      type,
      now: ctx.now().toISOString(),
      ...(ctx.limit === undefined ? {} : { limit: ctx.limit }),
    });
    sendJson(res, stored.created ? 201 : 200, {
      id: stored.id,
      name: stored.name,
      type: stored.type,
      size: stored.size,
    });
  } catch (error) {
    if (error instanceof MediaLimitError) {
      sendError(res, 413, "bad_frame", error.message);
      req.destroy();
      return;
    }
    if (error instanceof MethodError) {
      sendError(res, 400, error.code, error.message);
      return;
    }
    throw error;
  }
}

export async function getMedia(req: IncomingMessage, res: ServerResponse, ctx: MediaRouteContext): Promise<void> {
  const pathname = pathnameOf(req.url);
  if (pathname === null) {
    sendError(res, 404, "not_found", "no media");
    return;
  }
  const auth = authorizeMedia(ctx.db, {
    method: "GET",
    pathname,
    ...credentials(req, true),
    now: ctx.now(),
  });
  if (!auth.ok) {
    sendError(res, 401, auth.code, auth.message);
    return;
  }
  const id = mediaIdOf(pathname);
  if (id === null) {
    sendError(res, 404, "not_found", "no media");
    return;
  }
  const row = readMedia(ctx.db, id);
  const path = mediaPath(ctx.dataDir, id);
  if (row === null || !(await sameFile(path, row.size))) {
    sendError(res, 404, "not_found", `no media ${id}`);
    return;
  }
  res.statusCode = 200;
  res.setHeader("content-type", row.type);
  res.setHeader("content-length", String(row.size));
  res.setHeader("content-disposition", `inline; filename="${filenameOf(row.name)}"`);
  res.setHeader("cache-control", "private, max-age=31536000, immutable");
  try {
    await pipeline(createReadStream(path), res);
  } catch (error) {
    if (res.headersSent) {
      res.destroy(error instanceof Error ? error : undefined);
      return;
    }
    throw error;
  }
}

function credentials(
  req: IncomingMessage,
  allowQuery: boolean,
): { device: string | undefined; expires: string | undefined; signature: string | undefined } {
  const device = header(req, MEDIA_DEVICE_HEADER);
  const expires = header(req, MEDIA_EXPIRES_HEADER);
  const signature = header(req, MEDIA_SIGNATURE_HEADER);
  if (device !== undefined || expires !== undefined || signature !== undefined || !allowQuery) {
    return { device, expires, signature };
  }
  return {
    device: queryValue(req.url, MEDIA_QUERY_DEVICE),
    expires: queryValue(req.url, MEDIA_QUERY_EXPIRES),
    signature: queryValue(req.url, MEDIA_QUERY_SIGNATURE),
  };
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function queryValue(url: string | undefined, name: string): string | undefined {
  if (url === undefined) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url, "http://127.0.0.1");
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return undefined;
  }
  const value = parsed.searchParams.get(name);
  if (value === null) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function pathnameOf(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    return new URL(url, "http://127.0.0.1").pathname;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
}

function mediaIdOf(pathname: string): string | null {
  const parts = pathname.split("/");
  const id = parts[2];
  if (parts.length !== 3 || parts[0] !== "" || parts[1] !== "media" || id === undefined || !isMediaId(id)) return null;
  return id;
}

async function sameFile(path: string, size: number): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile() && info.size === size;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return false;
  }
}

function filenameOf(name: string): string {
  return name.replaceAll('"', "_").replaceAll("\\", "_").replaceAll("\r", "_").replaceAll("\n", "_");
}

function sendError(res: ServerResponse, status: number, code: ErrorCode, message: string): void {
  sendJson(res, status, { ok: false, error: { code, message } });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-length", Buffer.byteLength(payload));
  res.end(payload);
}
