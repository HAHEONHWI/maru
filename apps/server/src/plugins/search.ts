export function catalogPluginsForSearch(input: {
  readonly entries: readonly { readonly id: string; readonly title: string; readonly summary: string; readonly installed: boolean }[];
  readonly query: string;
  readonly catalog: boolean;
  readonly installedToolCount: number;
}): { readonly id: string; readonly title: string; readonly summary: string; readonly installed: boolean }[] {
  if (!input.catalog && input.installedToolCount > 0) return [];
  const query = input.query.toLowerCase();
  const matched = input.entries.filter((entry) => {
    if (query.length === 0) return true;
    return (
      entry.id.toLowerCase().includes(query) ||
      entry.title.toLowerCase().includes(query) ||
      entry.summary.toLowerCase().includes(query)
    );
  });
  matched.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return matched.map((entry) => ({
    id: entry.id,
    title: entry.title,
    summary: entry.summary,
    installed: entry.installed,
  }));
}
