import { titleOf, type Note } from "./note.js";

export interface SearchHit {
  readonly path: string;
  readonly title: string;
  readonly snippet: string;
  readonly updated: string;
}

const SNIPPET_RADIUS = 80;

export class NoteIndex {
  private readonly notes = new Map<string, Note>();
  private names: Map<string, string[]> | null = null;

  get size(): number {
    return this.notes.size;
  }

  get(path: string): Note | undefined {
    return this.notes.get(path);
  }

  all(): Note[] {
    return [...this.notes.values()].sort((left, right) => compare(left.path, right.path));
  }

  paths(): string[] {
    return [...this.notes.keys()];
  }

  set(note: Note): void {
    this.notes.set(note.path, note);
    this.names = null;
  }

  delete(path: string): void {
    this.notes.delete(path);
    this.names = null;
  }

  clear(): void {
    this.notes.clear();
    this.names = null;
  }

  resolve(target: string, from?: string): string | null {
    const clean = target.trim().replace(/^\/+/u, "");
    if (clean.length === 0) return null;
    const withExt = clean.toLowerCase().endsWith(".md") ? clean : `${clean}.md`;
    const found = this.resolvePath(clean, from);
    if (found !== null) return found;
    const name = (withExt.split("/").at(-1) ?? withExt).slice(0, -3).toLowerCase();
    const names = this.nameMap();
    return names.get(name)?.[0] ?? names.get(clean.toLowerCase())?.[0] ?? null;
  }

  resolvePath(target: string, from?: string): string | null {
    const clean = target.trim().replace(/^\/+/u, "");
    if (!clean.includes("/")) return null;
    const withExt = clean.toLowerCase().endsWith(".md") ? clean : `${clean}.md`;
    const folder = from === undefined ? "" : from.split("/").slice(0, -1).join("/");
    for (const candidate of [withExt, folder.length === 0 ? withExt : normalize(`${folder}/${withExt}`)]) {
      const found = this.findPath(candidate);
      if (found !== null) return found;
    }
    return null;
  }

  candidates(target: string): readonly string[] {
    const clean = target.trim().replace(/\.md$/iu, "").toLowerCase();
    if (clean.length === 0 || clean.includes("/")) return [];
    return this.nameMap().get(clean) ?? [];
  }

  withMove(from: string, to: string): NoteIndex {
    const next = new NoteIndex();
    for (const note of this.notes.values()) next.set(note.path === from ? { ...note, path: to, title: titleOf(to) } : note);
    return next;
  }

  backlinks(path: string): string[] {
    const out: string[] = [];
    for (const note of this.all()) {
      if (note.path === path) continue;
      if (note.links.some((link) => this.resolve(link.target, note.path) === path)) out.push(note.path);
    }
    return out;
  }

  search(query: string, limit: number, folder?: string): SearchHit[] {
    const words = query.toLowerCase().split(/\s+/u).filter((word) => word.length > 0);
    const tags = words.filter((word) => word.startsWith("#") && word.length > 1).map((word) => word.slice(1));
    const terms = words.filter((word) => !word.startsWith("#") || word.length === 1);
    const prefix = folder === undefined ? null : `${folder.replace(/^\/+|\/+$/gu, "")}/`;
    const scored: { readonly note: Note; readonly score: number }[] = [];
    for (const note of this.notes.values()) {
      if (prefix !== null && prefix !== "/" && !note.path.startsWith(prefix)) continue;
      const noteTags = note.tags.map((tag) => tag.toLowerCase());
      if (!tags.every((tag) => noteTags.some((have) => have === tag || have.startsWith(`${tag}/`)))) continue;
      const title = note.title.toLowerCase();
      const body = note.body.toLowerCase();
      const tagText = noteTags.join(" ");
      let score = tags.length;
      let matched = true;
      for (const term of terms) {
        const inTitle = title.includes(term);
        const count = occurrences(body, term);
        if (!inTitle && count === 0 && !tagText.includes(term)) {
          matched = false;
          break;
        }
        score += (inTitle ? 100 : 0) + count;
      }
      if (matched && (terms.length > 0 || tags.length > 0)) scored.push({ note, score });
    }
    scored.sort((left, right) => right.score - left.score || compare(left.note.path, right.note.path));
    return scored.slice(0, limit).map(({ note }) => ({
      path: note.path,
      title: note.title,
      snippet: snippetOf(note.body, terms),
      updated: note.updated,
    }));
  }

  private nameMap(): Map<string, string[]> {
    if (this.names !== null) return this.names;
    const names = new Map<string, string[]>();
    const add = (key: string, path: string): void => {
      const list = names.get(key);
      if (list === undefined) names.set(key, [path]);
      else if (!list.includes(path)) list.push(path);
    };
    for (const note of this.notes.values()) {
      add(note.title.toLowerCase(), note.path);
      for (const alias of note.aliases) add(alias.toLowerCase(), note.path);
    }
    for (const list of names.values()) list.sort((left, right) => left.length - right.length || compare(left, right));
    this.names = names;
    return names;
  }

  private findPath(candidate: string): string | null {
    if (this.notes.has(candidate)) return candidate;
    const lower = candidate.toLowerCase();
    for (const path of this.notes.keys()) if (path.toLowerCase() === lower) return path;
    return null;
  }
}

function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function occurrences(haystack: string, needle: string): number {
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

function snippetOf(body: string, terms: readonly string[]): string {
  const lower = body.toLowerCase();
  const hits = terms.map((term) => lower.indexOf(term)).filter((at) => at >= 0);
  const at = hits.length === 0 ? 0 : Math.min(...hits);
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(body.length, at + SNIPPET_RADIUS);
  const text = body.slice(start, end).replace(/\s+/gu, " ").trim();
  return `${start > 0 ? "…" : ""}${text}${end < body.length ? "…" : ""}`;
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
