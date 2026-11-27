export interface PathDocument {
  readonly id: string;
  readonly title: string;
  readonly parent: string | null;
  readonly trashedAt: string | null;
}

export type ResolvedDocument =
  | { readonly status: "one"; readonly document: PathDocument }
  | { readonly status: "many"; readonly documents: readonly PathDocument[] }
  | { readonly status: "none" };

export function pathOf(documents: readonly PathDocument[], id: string): string {
  const byId = new Map(documents.map((document) => [document.id, document]));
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

export function resolveRef(documents: readonly PathDocument[], ref: string): ResolvedDocument {
  const live = documents.filter((document) => document.trashedAt === null);
  const byId = live.find((document) => document.id === ref);
  if (byId !== undefined) return { status: "one", document: byId };
  const segments = ref.split("/");
  if (segments.length === 0 || segments.some((segment) => segment.length === 0)) return { status: "none" };
  let parents: (string | null)[] = [null];
  let current: PathDocument[] = [];
  for (const segment of segments) {
    const matches: PathDocument[] = [];
    for (const parent of parents) {
      const children = live.filter((document) => document.parent === parent);
      const exact = children.filter((document) => document.title === segment);
      const chosen = exact.length > 0 ? exact : children.filter((document) => document.title.toLowerCase() === segment.toLowerCase());
      for (const document of chosen) matches.push(document);
    }
    if (matches.length === 0) return { status: "none" };
    current = matches;
    parents = matches.map((document) => document.id);
  }
  const only = current[0];
  if (current.length === 1 && only !== undefined) return { status: "one", document: only };
  return { status: "many", documents: current };
}
