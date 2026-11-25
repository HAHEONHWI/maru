export function catalogPluginsForSearch(input: {
  readonly entries: readonly {
    readonly id: string;
    readonly title: string;
    readonly summary: string;
    readonly installed: boolean;
    readonly description?: string;
    readonly skills?: readonly { readonly name: string; readonly description: string }[];
  }[];
  readonly query: string;
  readonly catalog: boolean;
  readonly installedToolCount: number;
}): { readonly id: string; readonly title: string; readonly summary: string; readonly installed: boolean }[] {
  if (!input.catalog && input.installedToolCount > 0) return [];
  const query = input.query.toLowerCase();
  const matched = input.entries.filter((entry) => {
    if (query.length === 0) return true;
    const skills = entry.skills ?? [];
    const haystack = [
      entry.id,
      entry.title,
      entry.summary,
      entry.description ?? "",
      ...skills.flatMap((skill) => [skill.name, skill.description]),
    ]
      .join("\n")
      .toLowerCase();
    return haystack.includes(query);
  });
  matched.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return matched.map((entry) => ({
    id: entry.id,
    title: entry.title,
    summary: entry.summary,
    installed: entry.installed,
  }));
}
