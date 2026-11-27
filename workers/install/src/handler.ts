/** The part of an R2 object this Worker reads. */
export type R2Object = {
  readonly httpEtag: string;
  readonly size: number;
};

export type R2ObjectBody = R2Object & {
  readonly body: ReadableStream<Uint8Array>;
};

/** The part of the R2 binding this Worker calls. */
export type R2Bucket = {
  get(key: string): Promise<R2ObjectBody | null>;
  head(key: string): Promise<R2Object | null>;
};

export type Bindings = {
  readonly BUCKET: R2Bucket;
};

/** Paths served, each mapped to its object key at the bucket root. */
export const FILES: Readonly<Record<string, string>> = {
  "/install.sh": "install.sh",
  "/llms.txt": "llms.txt",
};

export const CONTENT_TYPE = "text/plain; charset=utf-8";
export const CACHE_CONTROL = "public, max-age=300";

function plain(status: number, text: string, extra: Record<string, string> = {}): Response {
  return new Response(text, {
    status,
    headers: { "content-type": CONTENT_TYPE, "cache-control": "no-store", ...extra },
  });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  const bare = (tag: string) => tag.trim().replace(/^W\//, "");
  return header.split(",").some((tag) => tag.trim() === "*" || bare(tag) === bare(etag));
}

function served(object: R2Object): Record<string, string> {
  return { "content-type": CONTENT_TYPE, "cache-control": CACHE_CONTROL, etag: object.httpEtag };
}

export async function handle(request: Request, bucket: R2Bucket): Promise<Response> {
  const path = new URL(request.url).pathname;
  const key = Object.hasOwn(FILES, path) ? FILES[path] : undefined;
  if (key === undefined) return plain(404, "not found\n");
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(405, "method not allowed\n", { allow: "GET, HEAD" });
  }
  const ifNoneMatch = request.headers.get("if-none-match");
  if (request.method === "HEAD") {
    const object = await bucket.head(key);
    if (object === null) return plain(404, "not found\n");
    const status = etagMatches(ifNoneMatch, object.httpEtag) ? 304 : 200;
    return new Response(null, {
      status,
      headers: { ...served(object), "content-length": String(object.size) },
    });
  }
  const object = await bucket.get(key);
  if (object === null) return plain(404, "not found\n");
  if (etagMatches(ifNoneMatch, object.httpEtag)) {
    await object.body.cancel();
    return new Response(null, { status: 304, headers: served(object) });
  }
  return new Response(object.body, { status: 200, headers: served(object) });
}
