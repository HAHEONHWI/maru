/** A note the path resolver can see. Trashed notes are not path candidates. */
export interface PathNote {
  readonly id: string;
  readonly title: string;
  readonly parent: string | null;
  readonly trashedAt: string | null;
}

export type ResolvedNote =
  | { readonly status: "one"; readonly note: PathNote }
  | { readonly status: "many"; readonly notes: readonly PathNote[] }
  | { readonly status: "none" };

/** Titles of the ancestors and the note, joined with `/`. */
export function pathOf(notes: readonly PathNote[], id: string): string {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const titles: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(id);
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    titles.unshift(current.title);
    current = current.parent === null ? undefined : byId.get(current.parent);
  }
  return titles.join("/");
}

/**
 * An id wins over a path. A path walks titles from the root: exact, then
 * case-insensitive. Several notes with the same path stay ambiguous.
 */
export function resolveRef(notes: readonly PathNote[], ref: string): ResolvedNote {
  const live = notes.filter((note) => note.trashedAt === null);
  const byId = live.find((note) => note.id === ref);
  if (byId !== undefined) return { status: "one", note: byId };
  const segments = ref.split("/");
  if (segments.length === 0 || segments.some((segment) => segment.length === 0)) return { status: "none" };
  let parents: (string | null)[] = [null];
  let current: PathNote[] = [];
  for (const segment of segments) {
    const matches: PathNote[] = [];
    for (const parent of parents) {
      const children = live.filter((note) => note.parent === parent);
      const exact = children.filter((note) => note.title === segment);
      const chosen = exact.length > 0 ? exact : children.filter((note) => note.title.toLowerCase() === segment.toLowerCase());
      for (const note of chosen) matches.push(note);
    }
    if (matches.length === 0) return { status: "none" };
    current = matches;
    parents = matches.map((note) => note.id);
  }
  const only = current[0];
  if (current.length === 1 && only !== undefined) return { status: "one", note: only };
  return { status: "many", notes: current };
}
